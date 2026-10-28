# Tasks : Feature 003 — Intégration cockpit ↔ noyau orchestré (Operator Core)

**Organisation** : Foundational → US2 (types) → US1 (vue + action) → e2e/UI.
Tests écrits **avant** implémentation (principe V).

## Phase 1 — Foundational / types

- [x] T001 Aligner `src/lib/cockpitClient.ts` : `StepJournalState` += `uncertain` (verdict LOT 17). Vérifier `OrchMissionState` complet (`cancel_requested`/`blocked`/`timed_out`). Aucune autre modification.
- [x] T002 [P] Créer `src/lib/orchestratedView.ts` : fonctions **pures** client-safe —
  `isTerminalMission(state)`, `isSuccessStep(state)`, `renderOrchestratedReport(mission, journal): string`
  produisant un rendu Markdown **honnête** (title `Noyau gouverné réel`, liste d'étapes avec état,
  durée, codes d'erreur ; `uncertain`/`timed_out`/`cancelled` ≠ succès ; aucun texte inventé).

## Phase 2 — Tests d'abord (US2 + US1 couche pure)

- [x] T003 Écrire `src/lib/orchestratedView.test.ts` (vitest, purs) :
  - mission `succeeded` + 2 étapes `succeeded` → mentionne succès + 2 lignes ;
  - étape `uncertain` → rendue **incertaine**, jamais comme succès ;
  - mission `timed_out`/`cancelled` avec `error` → code + message affichés, pas de faux succès ;
  - `isSuccessStep("uncertain") === false`.
  Faire passer vert avec T002.

## Phase 3 — Action de store pilotant le noyau réel (US1)

- [x] T004 Ajouter `runGovernedOrchestrated(prompt)` à `useKelyos` (additif ; `runMission` intact) :
  `ensureDemoSession` → `submitOrchestratedMission` d'un **plan déterministe read-only** (2×
  `system.info`, s2 dependsOn s1) → **polling borné** (`getOrchestratedMission` jusqu'à terminal ou
  plafond) → `getMissionStepJournal` → rendu via `renderOrchestratedReport`. `GovernedError` →
  échec réel affiché, **jamais** de simulation. Exposer `cancelGovernedOrchestrated(id)`.
- [x] T005 Écrire le test de l'action dans `src/store/useKelyos.test.ts` : `vi.mock` de
  `@/lib/cockpitClient` (submit/get/journal/cancel), prouver (a) appels réels dans l'ordre,
  (b) rendu issu du **journal réel**, (c) `uncertain` non présenté comme succès, (d) échec → statut
  `failed` sans texte simulé. Faire passer vert.

## Phase 4 — Boucle UI + preuve réelle (LIVRÉE LOT 19)

- [x] T006 Brancher une commande de pilotage gouverné + annulation dans `src/components/apps/Agents.tsx`
  (additif ; garde ARIA ; garde de l'étiquette « réel / simulé »).
- [x] T007 `e2e/lot18-operator-core.spec.ts` (pattern `journal-steps.spec.ts`, serveur loopback réel +
  Neon) : créer une mission orchestrée **depuis le cockpit**, lire le journal, observer un verdict
  LOT 17 non simulé. **Sans cet e2e exécuté, Operator Core cockpit = `CONTRACT-PROVEN`/`UNIT-PASSED`,
  jamais `PROVEN`.**

## Dépendances

T001 → T002 → T003 → T004 → T005 (sont séquentiels sur types/vue/store ; T001 ∥ possible). T006/T007 après T005.

## Notes

- Aucun commit/push ; aucune DDL ; aucune dépendance nouvelle ; `runMission`/simEngine intacts (ADR-0001).
- Statuts : couche livrée = `UNIT-PASSED` ; intégration pilotée = `CONTRACT-PROVEN` tant que T007 non exécuté. **LOT 19 : T007 exécuté sur serveur réel + Neon (5/5 scénarios) → intégration cockpit `PROVEN`, voir trace LOT 19 ci-dessous.**

## Trace & écarts (exécuté — LOT 18)

- **T001–T005 livrés** : `cockpitClient` `StepJournalState` += `uncertain` ; `orchestratedView.ts`
  (vue pure, 116 l.) ; `orchestratedView.test.ts` (7 tests) ; action store
  `runGovernedOrchestrated` + `cancelGovernedOrchestrated` (additif, `runMission` intact) ;
  test d'action.
- **Écart T005** : le test d'action est placé dans un **nouveau fichier**
  `src/store/useKelyos.orchestrated.test.ts` (avec `vi.mock` de `@/lib/cockpitClient`) plutôt que
  dans `useKelyos.test.ts`, pour **ne pas** module-wisper le mock sur la suite `runMission`
  existante. Préserve la non-régression.
- **Portes (exécutées)** : tsc=0 ; vitest=0 (406 tests / 26 fichiers, dont +11 nouveaux) ;
  reconcile-réel §1 = 11/11 contre Neon. **Playwright/build NON relancés** — aucune route ni DDL
  touchée, modifications limitées à du TS client pur validé par tsc+vitest.
- **Statut de la feature** : `EN COURS`. Le moteur Operator Core **côté cockpit** reste
  `CONTRACT-PROVEN` (backend PROVEN par LOT 7–17) ; la couche pilotée livrée est `UNIT-PASSED`.
  **Pas** `PROVEN` : il manque T006 (UI Agents) + T007 (e2e serveur réel + Neon).

## Trace & écarts (exécuté — LOT 19, clôture de la feature)

- **T006 livré** (additif, `runMission`/simEngine intacts) :
  - `Agents.tsx` : bouton « Orchestré » (`data-testid="orchestrated-launch"`) pilotant
    `runGovernedOrchestrated` ; bouton « Annuler » (`data-testid="orchestrated-cancel"`) visible
    **uniquement** pendant `status === "running"` avec `remoteId` kernel (garde anti-annulation
    d'une mission terminale) ; banner `role="status" aria-live="polite"`
    (`data-testid="cancel-outcome"`) rendant l'issue **réelle** du kernel (acceptée état X /
    refusée code Y) ; étiquette « Operator Core · orchestré réel (non simulé) ».
  - `useKelyos.ts` : garde anti double-soumission au store (`activeMissionId != null → refus`) ;
    `cancelGovernedOrchestrated` retourne `GovernedCancelOutcome` (`accepted`/`rejected` avec code
    réel du kernel, refuse localement `already_terminal` sans appel) au lieu d'un best-effort
    silencieux ; mission marquée `orchestrated: true` (champ additif `Mission`).
  - +5 tests unitaires (`useKelyos.orchestrated.test.ts`) : cancel accepté, cancel refusé 409,
    garde terminale locale sans appel réseau, double soumission → 1 submit, flag `orchestrated`.
- **T007 livré et EXÉCUTÉ** : `e2e/lot18-operator-core.spec.ts` — 5 scénarios sur serveur réel
  (`next dev` loopback:3777, `KELYOS_DEMO_ENABLED=1` en environnement process uniquement) + Neon
  réel, depuis le navigateur (cockpit) :
  - **A** pilotage bout-en-bout : mission créée par l'UI → id kernel affiché → `state=succeeded`
    relu par l'API avec le goal exact de l'UI → journal `/steps` = 2× `system.info` `succeeded` →
    UI render « Journal d'étapes (2) » + « Étapes réussies : 2/2 » == état persisté ; exactement
    1 mission pour le goal (anti double-soumission prouvé côté backend). **Pas de bascule
    simEngine : la persistance relue par HTTP le prouve.**
  - **B** annulation depuis le cockpit : issue réelle reflétée (bannière acceptée/refusée selon la
    réponse du kernel), libellé final == état persisté ; si non `succeeded`, jamais « 2/2 » ni
    « Mission complete ». **Courses LOT 17 respectées : le test n'impose pas un verdict, il impose
    l'honnêteté du verdict affiché.**
  - **C** échec de transport (route abortée) : « Mission orchestrée : échec réel » +
    « Aucune sortie simulée n'est substituée à l'échec réel » ; aucun rapport de succès.
  - **D** sans session → 401 sur la mission créée par l'UI ; UUID valide inconnu → 404 (pas de
    fuite d'existence). (Isolation cross-tenant complète : PROVEN LOT 7–17 côté kernel.)
  - **E** mission terminale : bouton Annuler absent de l'UI + `POST …/cancel` → 409 `conflict`
    ("terminal") côté backend.
  - Nettoyage : suppression bornée aux missions du run (UUID collectés, steps + missions ; FK
    cascade) ; 3 résiduelles d'un run antérieur au fix de cleanup supprimées
    séparément. Aucune donnée de production touchée.
- **Portes (exécutées LOT 19)** : tsc=0 ; vitest=**411/411** (26 fichiers ; **SIMULÉ** — client
  `vi.mock`) ; **playwright=29/29** (suite complète dont +5 nouveaux ; **SERVEUR RÉEL + Neon**) ;
  next build=EXIT 0.
- **Écart assumé** : l'e2e n'impose pas la branche « annulation démontrée `cancelled` » déclenchée
  depuis le cockpit (le plan démo read-only ~1 s entre dans une course LOT 17 vers le terminal) ;
  l'acceptation d'annulation en cours d'exécution reste PROVEN au niveau kernel/Dashboard
  (LOT 12 E16/E17, LOT 17). Le spec LOT 19 prouve l'invariant : **le résultat réel du backend,
  quel qu'il soit, est reflété sans maquillage**.
- **Statut final de la feature** : la voie gouvernée multi-étapes pilotée **depuis le cockpit**
  est **PROVEN** (critère de sortie de `spec.md` atteint : e2e réel serveur+Neon exécuté, mission
  créée par l'UI, journal rendu, verdicts non simulés observés). Feature 003 **clôturée**.
  `runMission`/simEngine intacts (ADR-0001). AUCUN commit (principe VII).

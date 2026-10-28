# Tasks: LOT 17 — Fiabilité opérationnelle du moteur de missions

**Input**: Design documents from `/specs/002-lot-17-fiabilite/`

**Prerequisites**: plan.md, spec.md (US1–US4), research.md (D1–D7), data-model.md, contracts/state-machine.md, quickstart.md

**Tests**: OBLIGATOIRES (FR-012) — écrits avant chaque implémentation de garde (principe V).

**Organization**: phases Setup → Foundational → US1 (cohérence états) → US2 (annulations/timeouts) → US3 (fiabilité outils) → US4/polish (portes).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallélisable (fichiers distincts, sans dépendance)
- **[Story]**: US1/US2/US3/US4

---

## Phase 1: Foundational — autorité de transition unique

- [x] T001 Créer `src/lib/kernel/state-machine.ts` conforme contracts/state-machine.md : types `OrchMissionState`/`StepJournalState` (avec `uncertain`)/`EngineStepState` (avec `CANCELLED`/`UNCERTAIN`), tables mission (déplacées depuis orchestrated-store:124-176) et étapes (déplacées depuis step-journal:24-37, étendues), fonctions `verdictToJournalState`/`isMissionTerminal`/`isStepTerminal`/`canTransitionMission`/`canTransitionStep`/`reportCoversAllDeclaredSteps`/type `DispatchOutcome` (data-model §5)
- [x] T002 Écrire `src/lib/kernel/state-machine.test.ts` (purs) : tables mission identiques aux anciennes (non-régression), étapes `running→uncertain` et `pending→cancelled` admises, terminaux sans sortie, `verdictToJournalState(TIMED_OUT)=uncertain`, `reportCoversAllDeclaredSteps` cas positif/négatif — puis le faire passer vert avec T001
- [x] T003 Réâficeler `src/lib/kernel/orchestrated-store.ts` : supprimer les définitions locales (OrchMissionState/TERMINAL_STATES/VALID_TRANSITIONS/VALID_SOURCES), importer depuis state-machine, ré-exporter les noms pour imports existants ; aucune autre modification de comportement

**Checkpoint**: une seule autorité de tables ; les 355 tests existants restent verts (le mapping existant TIMED_OUT→blocked est encore en place, sera changé à T008).

---

## Phase 2: User Story 1 - Cohérence des états (P1) 🎯

- [x] T004 [US1] Dans `src/lib/kernel/step-journal.ts` : ajouter l'état `uncertain` au type et aux terminaux ; écrire d'ABORD les tests dans `src/lib/kernel/lot17-reliability.test.ts` (cas « late ») : `blockPendingSteps` refuse d'écraser une étape terminale (corrige la brèche D6a en ajoutant `WHERE state='pending'` côté DB), `completeStep` tardif → `already_terminal:uncertain` aussi ; puis implémenter
- [x] T005 [US1] Dans `src/lib/kernel/step-journal.ts` : ajouter `detectMissionJournalInconsistencies(missionState, journalRows, declaredStepIds)` pur (data-model §6) + passe de réconciliation memory+DB (`reconcileIncoherentMissions`) : terminal+étapes ouvertes → steps→cancelled/blocked selon mission ; running+terminal-step-complete → mission `blocked` erreur `journal_mismatch` ; tests nommés « inconsist » dans lot17-reliability.test.ts ; câbler dans `src/instrumentation.ts` après les deux appels existants
- [x] T006 [US1] Dans `src/lib/kernel/orchestrated-store.ts` : compteur module `lateWritesRejected` incrémenté à chaque refus `already_terminal:*` de `updateMissionState` + getter exporté `getLateWritesRejected()` ; garde SM6 `incomplete_report` dans updateMissionState quand la déclaration est lisible (mémoire) ou fournie en argument optionnel (DB) ; tests dans lot17-reliability.test.ts

**Checkpoint US1**: dépendances en cascade préservent les résultats (déjà garanti par l'orchestrateur — vérifier par test), terminal mission exige report complet, incohérences traitées ; vitest vert.

---

## Phase 3: User Story 2 - Annulations et timeouts à issue démontrée (P2)

- [x] T007 [US2] Écrire les tests d'ABORD dans `src/lib/kernel/lot17-reliability.test.ts` : (a) coopératif+abort → `cancelled-confirmed` ; (b) non-coopératif (ignore le signal, se résout après abort) → `uncertain` et le lateResult n'est JAMAIS persisté comme succeeded ; (c) timeout coopératif → `timeout-confirmed` ; (d) timeout non coopératif → `uncertain` ; puis étendre `src/lib/kernel/asyncutil.ts` avec `withTimeoutTracked(fn, opts): Promise<DispatchOutcome>` (D3 — observe la settling après abort ; `withTimeout` existant conservé intact, SM8)
- [x] T008 [US2] Dans `src/lib/kernel/orchestrator.ts` : `executeStep` utilise `withTimeoutTracked` ; `StepState` importé de state-machine (avec CANCELLED/UNCERTAIN) ; verdict UNCERTAIN/CANCELLED propagé dans le StepResult ; mapping journal via `verdictToJournalState` (TIMED_OUT↦uncertain — changer `mapStepState` dans orchestrated-store en consommant le mapping central) ; dépendances d'une étape UNCERTAIN ou CANCELLED partent en BLOCKED (cascade) ; ADAPTER les tests existants dont l'attente TIMED_OUT→blocked change (step-journal.test.ts, orchestrated-integration.test.ts, reliability.test.ts — adaptés, jamais supprimés)
- [x] T009 [US2] Vérifier et compléter la démonstration d'annulation : dans `runOrchestratedMission`/`executeOrchestratedMission`, le verdict final `cancelled` n'est écrit « cancelled » que si le signal in-process a été honoré (coopératif) ; sinon mission `timed_out`/`blocked` avec nuance incertaine dans le report ; consigner la distinction dans le report JSON (stats `uncertainSteps: n`)

**Checkpoint US2**: les trois issues distinguées end-to-end en memory-mode ; absence de relance prouvée (SM4 : `reconcileStale*` inchangés de ce côté + test dédié).

---

## Phase 4: User Story 3 - Fiabilité des outils (P2)

- [x] T010 [US3] Dans `orchestrator.ts` : le dispatch applique `min(budget étape restant, tool.timeoutMs ?? ∞)` (D4/SM7) ; test nommé « tool timeout » : outil fictif `timeoutMs:200` dormant 5 s → verdict en < 1,5 s
- [x] T011 [US3] Non-régression isolation/autorisations : exécuter les suites existantes (auth.test.ts, orchestrated-store.test.ts, e2e journal) ; tout échec dû à la centralisation est corrigé dans le kernel, pas dans le test

**Checkpoint US3**: timeout déclaratif devenu effectif ; persistance et tenant intacts.

---

## Phase 5: User Story 4 - E2E et six portes (P3)

- [x] T012 [P] [US4] Écrire `e2e/lot17-cancel-timeout.spec.ts` (pattern e2e/journal-steps.spec.ts, serveur loopback réel) : annulation avant/pendant/après étape ; timeout coopératif ; issue incertaine visible dans l'API steps ; mode `?sync=1` non régressé
- [x] T013 [Polish] Étendre `scripts/journal-crash-recovery.mjs` d'un cas « étape uncertain non relancée après crash » et `scripts/race-atomicity.mjs` d'un cas « écriture tardive après terminal » (si leur structure le permet sans refactor ; sinon consigner la couverture en unit/memory)
- [x] T014 [Polish] Exécuter les 7 scénarios quickstart V1→V7 ; corriger les écarts
- [x] T015 [Polish] Mettre à jour `specs/REGISTRE.md` : P033 Statut (échelle VII) avec Portes documentées si PROVEN ; mettre à jour la note de traçabilité dans `specs/002-lot-17-fiabilite/plan.md` ; rapport final区分 tests simulés (memory/vitest) vs réellement exécutés (e2e, scripts, DB isolée) — AUCUN commit (contrainte LOT 17 + principe VII)

---

## Dependencies & Execution Order

- T001→T002→T003 séquentiel (même module/fichiers).
- US1 (T004–T006) après Foundational. T005 dépend de T004 (mêmes fichiers). 
- US2 (T007–T009) après US1 (T008 consomme uncertain du journal). T007 avant T008 (TDD).
- US3 (T010) après T008 (même fichier orchestrator.ts). T011 après T010.
- US4 (T012–T015) après tout ; T012 parallèle à T013.
- Conflit fichier : orchestrator.ts touché par T008 puis T010 → séquentiel.

## Parallel Opportunities

- T012 (e2e) ∥ T013 (scripts) [P].
- Tout le reste séquentiel (chevauchements de fichiers : step-journal.ts T004/T005, orchestrator.ts T008/T010).

## MVP Strategy

MVP = Phase 1 + Phase 2 (US1) : la cohérence des états seule déjà livrable et
vérifiable (quickstart V1, V4 partiel). Puis US2 (sécurité d'annulation),
US3, US4.

## Notes

- Aucun commit/push (contrainte utilisateur + principe VII).
- Aucune migration DDL appliquée (la colonne varchar accueille `uncertain`).
- Aucune dépendance npm nouvelle.
- Statuts du rapport final : échelle VII uniquement.

## Trace & écarts (exécuté)

- **T002** : le test de module pur a été nommé `state-machine.rules.test.ts` (et non
  `state-machine.test.ts`) — ce dernier existe déjà comme suite de campagne LOT 10
  (transitions de mission via `updateMissionState`) ; collision évitée sans écraser l'existant.
- **T004** : la garde `WHERE state='pending'` de `blockPendingSteps` était déjà en place
  (aucune brèche D6a à corriger côté DB) ; vérifiée par le test « late-2 ».
- **T008** : adaptation des tests existants rendus caducs par `TIMED_OUT↦uncertain` et
  l'état `CANCELLED` — `state-machine.test.ts` (A8, rapport doit couvrir l'étape déclarée,
  garde SM6/FR-004) et `cancellation.test.ts` (A1/A6/B4 acceptent `CANCELLED` comme annulation
  démontrée). `step-journal.test.ts`, `orchestrated-integration.test.ts`, `reliability.test.ts`
  passent sans modification.
- **T013** : les deux cas LOT 17 ONT pu être ajoutés aux scripts sans refactor —
  `race-atomicity.mjs` T8 (`uncertain` accepté par varchar) / T9 (écriture tardive
  `succeeded` refusée après terminal `uncertain`) ; `journal-crash-recovery.mjs`
  (`s_unc` : `uncertain` survit au reconcile et n'est jamais re-réclamé).
- **Portes (T014)** : tsc=0 ; vitest=0 (395 tests, memory/SIMULÉ) ; playwright=0 (24 specs,
  serveur réel + Neon) ; race-atomicity=0 (9 PASS, Neon RÉEL) ; journal-crash-recovery=0
  (12 PASS, Neon RÉEL) ; next build=0. 2 avertissements Turbopack NFT préexistants
  (tools-specialized.ts), sans rapport avec LOT 17.

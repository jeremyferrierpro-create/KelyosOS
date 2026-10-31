# Tasks : Feature 017 — invariant de vérité des preuves du catalogue

**Feature**: `specs/017-preuves-catalogue-invariant` · **Registre**: P052 · **Migration**: aucune
**Prérequis**: mesure d'inventaire du 29/10 (`scripts/audit-catalogue-evidence.ts`,
`docs/kelyos-transformation/REGISTRE-MOTEURS-MESURE.md`)

## Phase A — instrument PUR

- [X] T001 `src/lib/catalogue/evidence-index.ts` : module PUR (ni `fs`, ni `process`, ni réseau),
  index injecté `{ files, dirs, sql }`, six états d'entrée (`exact`/`table`/`external`/`prose`/
  `imprecise`/`absent`), extraction et normalisation des jetons de chemin, expansion d'accolades,
  globs, App Router (`/api/x` → `src/app/api/x`), suffixe qualifié, marqueur `hors dépôt`,
  `isLiveProofPath`, `reportEvidence`, `checkEvidenceInvariants` (I1/I3a/I3b), `computeDenominators`.
- [X] T002 `src/lib/catalogue/repo-index.ts` : couche fidèle I/O seule (`buildRepoIndex`), importée
  uniquement par le garde et l'audit — jamais par le code applicatif.
- [X] T003 `src/lib/catalogue/evidence-index.test.ts` : 25 tests sur index synthétique (résolution,
  rebut des compteurs type `4/4`, refus du nom seul, table via `.sql`, marqueur externe, violations).

## Phase B — garde d'invariant sur le dépôt réel

- [X] T004 `src/lib/catalogue/evidence.test.ts` : I1 + I3a + I3b sur les 29 moteurs réels ; I2
  (toolRefs ⇄ `buildDefaultRegistry()` ∪ `TOOLS` client) ; dénominateurs cohérents ; deux cas de
  **régression** qui prouvent que le garde rougit si l'on réintroduit un fantôme ou un nom seul ;
  contrôle que le marqueur `hors dépôt` nomme bien le dépôt d'origine.
- [X] T005 `scripts/audit-catalogue-evidence.ts` refactoré pour **consommer le module partagé**
  (plus aucune logique de résolution dupliquée) et rendre la liste des violations d'invariant.

## Phase C — récitation du catalogue (aucune invention)

- [X] T006 Chemins précis là où la citation était un nom seul : `#2 decisionClient`, `#24 audit*`,
  `#3 planner.test`, `#9 approval.test`, `#5 memoryClient`, `#22 rag.integration.test`,
  `#17 Code.tsx`, `#19 rag.integration.test`.
- [X] T007 Preuves fantômes levées et remplacées par le fichier réel : `#12` (`governor/*.ts` →
  `src/lib/kernel/{auth,approval,types,state-machine}.ts`), `#4` (`execution-spine.ts`,
  `contracts/loop.ts` → `src/lib/kernel/{execution,orchestrator,step-journal,state-machine}.ts`),
  `#13` (`orchestration.ts` → `src/lib/kernel/orchestrator.ts` + `orchestrated-store.ts` + routes
  orchestrées), `#21` (`tools/{registry,executor}.ts` → `tools.ts`/`tools-dev.ts`/`tools-specialized.ts`),
  `#17` (`development-loop.ts` → `tools-dev.ts` + `runtime/exec.ts` + `dwwm/*`),
  `#25` (`contracts/artifact.ts`, `*-vertical.ts`, `neon-object-storage.ts` → `persistence/`
  `artifact-repository.ts` + `api/artifacts` + `drizzle/0016`), `#10`/`#11` → `src/lib/voice.ts`,
  `VoiceOrb.tsx`, `tools-specialized.ts`, `api/image`.
- [X] T008 Artefact de preuve exécutable cité par tout moteur `PROVEN-LIVE` (`scripts/verify-*`,
  `e2e/*.spec.ts`, `*.integration.test.ts`) : ajouté à `#26`, `#24`, `#3`, `#4`, `#9`, `#13`, `#21`,
  `#25`, `#19`.
- [X] T009 Sur-annonces **abaissées** : `#28` `PROVEN` → `IMPLEMENTED` (la passerelle d'intégration
  externe n'existe pas ; `AbortSignal.timeout` = 0 occurrence mesurée dans `src/`) ; `#20`
  `CONTRACT-PROVEN` → `NOT_PROVEN` + preuve externe marquée `hors dépôt` ; `#15` et `#16` →
  `PLANNED`/`NOT_PROVEN`, `evidence: []` ; `#27` → preuve réelle (`useOS`/`Notifications`) + héritage
  marqué `hors dépôt` ; `#12` : responsabilité « réservation de ressources » signalée non implémentée.
- [X] T010 Sous-annonces **relevées sur preuve préexistante** (FR-010) : `#13` →
  `PROVEN`/`PROVEN-LIVE` (`scripts/verify-neon-orchestrated.mjs`, `e2e/cockpit-orchestrated.spec.ts`,
  `e2e/lot20-continuation.spec.ts`) ; `#25` → `PROVEN`/`PROVEN-LIVE`
  (`scripts/verify-persistence-live.ts`, T-D contenu intégral + SHA-256).
- [X] T011 `toolRefs` fantômes retirés de deux moteurs `server` : `web_search` et `image_gen` hors de
  `#4` et `#21` (ils n'existent que dans `src/lib/runtime/tools.ts`, côté client) ; `#21` aligné sur
  le registre serveur mesuré.

## Phase D — défaut réel découvert par le garde

- [X] T012 **Constat** : `buildDefaultRegistry()` chargeait `tools-dev` et `tools-specialized` par
  `require()` dans un `try/catch` muet. Sous ESM (Vitest), le `require` levait, le `catch` avalait :
  le registre ne contenait plus que **3** outils sur **10** — sans aucun signal. L'invariant I2 l'a
  fait rougir en nommant `#11 vision-engine → image.analyze absent`.
- [X] T013 **Correction** : imports statiques de `DEV_TOOLS` et `SPECIALIZED_TOOLS`, `try/catch`
  supprimés (« si un module manque, l'échec doit être bruyant, pas un registre amputé »). Vérifié :
  aucun cycle d'import (`tools-dev`/`tools-specialized` n'importent `./tools` qu'en `import type`) ;
  seuls des modules serveur importent `kernel/tools`.

## Phase E — porte de suite et registre

- [X] T014 `tsc --noEmit` ⇒ **0 erreur** ; suite Vitest ⇒ **1243 passed / 22 skipped / 0 failed**,
  **103 fichiers** (instantané de référence avant : 1209 passed / 22 skipped / 0 failed, 101 fichiers ;
  +34 tests, +2 fichiers, 0 casse).
- [X] T015 Dénominateurs re-mesurés après récitation : 29 moteurs, **122** preuves déclarées,
  **108** exactes, **2** tables de schéma, **0** imprécise, **0** introuvable, **7** prose,
  **5** marquées `hors dépôt` ; **25** moteurs COMPLETE, **0** PARTIELLE, **4** sans preuve exacte
  (`#8`, `#15`, `#16`, `#18` — tous `PLANNED`, donc aucune affirmation sans preuve).
- [X] T016 `specs/REGISTRE.md` : ligne P052 passée de « À spécifier » à l'état réel avec les chiffres
  mesurés et le défaut T012 consigné.
- [X] T017 `docs/kelyos-transformation/` : `REGISTRE-MOTEURS-MESURE.md` (§7 ajouté, §§1-5
  conservés comme instantané « avant ») et `SUIVI-COUVERTURE.md` recalculés à la nouvelle mesure,
  plus entrée de registre pour le garde d'invariant et le défaut `require()`/`catch` muet.
- [X] T018 `checklists/requirements.md` de la feature. **Au passage, une affirmation fausse de la
  spec a été corrigée par mesure et non par discussion** : FR-008 exigeait que l'audit refactoré
  « rende les mêmes dénominateurs qu'avant la refactorisation (111/63/15/23/10) ». C'était
  inatteignable par construction (six buckets là où l'outil à quatre buckets classait `table` et
  `hors dépôt` dans `exact`/`introuvable`). L'exigence tenue est l'**unicité de la source** de
  résolution ; l'avant/après comparable a donc été **remesuré sous la méthode unique** sur le
  catalogue commité (`HEAD`) : 86 preuves → 25/11/38/12, 55 violations → 122 → 108+2/0/0/7/5,
  **0** violation. Sonde jetable supprimée après usage, journal `test-results/g1-head-vs-current.txt`.

## Hors périmètre (rappel)

Construire les moteurs `#15` (feature 018), `#16`/`#25`-volet production (feature 019), la chaîne
vocale (feature 024), ou l'arbitrage D7/SMTP — rien ici n'invente une capacité.

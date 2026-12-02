# Tasks — 081 Code multi-étapes

> MVP = T001-T014. [P] = parallélisable.

## Phase 1 — Fondations pures

- [x] T001 [P] `code-budget.ts` : `CodeBudget`, `CODE_BUDGETS` (6 familles), `budgetForStage`, gardes ≤ bornes absolues
- [x] T002 [P] `code-budget.test.ts`
- [x] T003 [P] `code-stages.ts` : `CODE_STAGES`, `CodeStageKey`, `SubStepKey`, `StageContext`, `CodeStageDef`, `CODE_STAGE_DEFS` (émetteurs branchés)
- [x] T004 [P] `code-check.ts` : `checkCodeCoherence` (imports relatifs/@/packages/orphelins) + `codeCheckMarkdown` + `packageDeps`
- [x] T005 [P] `code-check.test.ts` : nominal, import manquant, package inconnu, orphelin, point d'entrée non orphelin

## Phase 2 — Store + scaffold

- [x] T006 `store.ts` : `ensureSubStep` (select+insert-on-conflict) + `transitionSubStep` (clé string, même atomicité) + `isSubStepKey` ; migration 0052 (CHECK élargi à liste fermée, appliquée live) ; `StepRowKey`
- [x] T007 `store.test.ts` : ensure idempotent, transition WHERE atomique, 409, gardes de clé
- [x] T008 `scaffold.ts` : `testFiles()` (vitest.config + test site-content) + package.json `test`/`vitest` ; répartition par famille dans `code-stages.ts`

## Phase 3 — Orchestrateur

- [x] T009 `code-pipeline.ts` : `runCodePipeline` (ordre strict, skip done, budgets avant écriture, provider compté, timeout famille, artifact files:N, failed+blocked_reason propagé)
- [x] T010 `code-stages.ts` émetteurs : squelette/donnees/metier/interface(+design 080)/tests/readme + docs/code-pipeline.md
- [x] T011 `code-pipeline.test.ts` : ordre, skip done, échec→stop, garde budget
- [x] T012 `generate.ts` : `generateProjectFiles` délègue à `runCodePipeline`

## Phase 4 — Vérification + portes

- [x] T013 `docs.ts` : verification.md + checks « Cohérence code » + section markdown (codeFilesFn injectable)
- [x] T014 `scripts/check-atelier-code-pipeline.ts` : sonde pure + `--live` — **16/16 PASS**
- [x] T015 `tsc`+eslint+vitest verts ; evidence + commit + REGISTRE P105 → EN COURS

### Correctifs de gouvernance en route

- CHECK `prd_project_steps_key_chk` interdisait `generate.*` → migration `0052_atelier_code_substeps.sql` (liste fermée), appliquée par `apply-all --confirm-live`, journal + provenance + test compteur corrigés.
- `PipelinePanel.runnable` : les sous-étapes (`indexOf = -1`) étaient comptées comme étapes précédentes → filtre sur clés canoniques uniquement.
- `StepView.key` : `StepKey` → `StepRowKey` (`StepKey | generate.*`) — fin du cast mensonger.

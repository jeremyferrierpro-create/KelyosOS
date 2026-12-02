# Quickstart — 081 Code multi-étapes

## Niveau 1 — unitaire (vitest)

```powershell
npx vitest run src/lib/atelier/code-stages.test.ts src/lib/atelier/code-budget.test.ts src/lib/atelier/code-check.test.ts src/lib/atelier/code-pipeline.test.ts src/lib/atelier/generate.test.ts src/lib/atelier/pipeline.test.ts
```

Couvre : ordre des 6 familles, budgets (dépassement → blocked avant
écriture), checkCodeCoherence (4 cas), runCodePipeline avec store
mocké (skip done, échec → stop, artifact files:N), non-régression
pipeline FSM.

## Niveau 2 — statique

```powershell
npx tsc --noEmit ; npx eslint src/lib/atelier/
```

## Niveau 3 — sonde

```powershell
npx tsx scripts/check-atelier-code-pipeline.ts          # checks purs
npx tsx scripts/check-atelier-code-pipeline.ts --live   # + generate réel
```

## Niveau 4 — SC mesurés

- **SC-001** : détail projet → 6 lignes `generate.*` `done` + artefacts.
- **SC-002** : `verification.md` section « Cohérence code » → 0 import
  manquant sur le projet généré.
- **SC-003** : forcer un budget (injecter émetteur >maxFiles) →
  sous-étape `blocked` raison `budget_exceeded`, re-run reprend.

## Ordre d'implémentation (tasks.md)

1. `code-budget.ts` + `code-stages.ts` (déclaratif) + tests
2. `code-check.ts` (pur) + tests
3. `store.ts` : ensureSubStep/transitionSubStep
4. `scaffold.ts` : répartir les templates par famille + famille `tests`
5. `code-pipeline.ts` : orchestrateur + tests (store mocké)
6. `generate.ts` : délégation ; `docs.ts` : section cohérence
7. Sonde + portes

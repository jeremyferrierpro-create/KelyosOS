# Quickstart — 079 Moteur documentaire

## Niveau 1 — unitaire (vitest, sans Ollama)

```powershell
npx vitest run src/lib/atelier/doc-engine.test.ts src/lib/atelier/doc-sections.test.ts src/lib/atelier/doc-budget.test.ts src/lib/atelier/skills-catalog.test.ts src/lib/atelier/docs.test.ts src/lib/atelier/pipeline.test.ts
```

Couvre : plan CDC déclaratif (15 sections, bornes), budgets (dépassement
→ erreur nommée avant appel), skills zod + prompt block borné,
assemblage déterministe, generateDocEngine avec provider factice
(sections→artefacts→provenance), generateVerificationReport 11 docs.

## Niveau 2 — statique

```powershell
npx tsc --noEmit
npx eslint src/lib/atelier/
```

## Niveau 3 — live (sonde)

```powershell
npx tsx scripts/check-atelier-doc-engine.ts   # next dev + Ollama requis
```

Projet jetable → `runStep specify` → `docs/cdc.md` avec
`generatedBy=llm:doc-engine`, ≥10 sections, provenance complète ;
`docs/verification.md` liste les 11 canoniques.

## Niveau 4 — mesure SC

```powershell
# Pagination PDF réelle du CDC produit :
npx tsx scripts/measure-cdc-pdf.ts <projectId>   # via /api/atelier/.../pdf
# → pages comptées ≥ 50 (SC-001)
```

## Ordre d'implémentation (tasks.md)

1. `doc-sections.ts` + `doc-budget.ts` + `skills-catalog.ts` (purs, test-first)
2. `doc-engine.ts` (squelette→sections→assemblage→relecture, deps injectées)
3. `docs.ts` : generateCdc délègue, prompt +skills, verify 11 docs, provenance
4. `planner/config.ts` : rôle "doc"
5. Filtre `.engine/` dans listings (route docs / ZIP — coordonner 082)
6. Sonde + mesures SC + portes

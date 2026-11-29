# Quickstart — 080 Design system

## Niveau 1 — unitaire (vitest)

```powershell
npx vitest run src/lib/atelier/uiux/ src/lib/atelier/design-tokens.test.ts src/lib/atelier/design-system.test.ts src/lib/atelier/cdc-screens.test.ts src/lib/atelier/generate.test.ts src/lib/atelier/scaffold.test.ts
```

Couvre : parseCsv (guillemets, bornes), uiuxSearch (SC-002 « sobre »),
resolveTokens (hex→tokens, catalogue→paletteSource), extractCdcScreens,
designSystemFiles (@theme, composants, pages), régression scaffold.

## Niveau 2 — statique

```powershell
npx tsc --noEmit ; npx eslint src/lib/atelier/
```

## Niveau 3 — sonde

```powershell
npx tsx scripts/check-atelier-design-system.ts          # checks purs
npx tsx scripts/check-atelier-design-system.ts --live   # + generate réel
```

## Niveau 4 — SC mesurés

- **SC-001** : inspecter `prd_project_files` du projet généré —
  `globals.css` non vide (@theme), `ui/*.tsx` avec états, pages =
  écrans CDC.
- **SC-002** : `uiuxSearch("sobre minimaliste")` → id styles.csv réel.
- **SC-003** : `OLLAMA_MODEL_DESIGN` pointant un modèle absent +
  brief sans hex ni match catalogue → erreur nommée `unavailable`.

## Ordre d'implémentation (tasks.md)

1. `uiux/csv.ts` + `uiux/search.ts` + tests (SC-002)
2. `design-tokens.ts` + `cdc-screens.ts` + tests (purs)
3. `design-system.ts` (templates @theme + ui/* + pages + rapport)
4. `planner/config.ts` rôle `design` ; `generate.ts` branche
5. `scaffold.ts` : globals.css/layout/page tokenisés (ou remplacés
   par design-system.ts — éviter le doublon)
6. Sonde + portes + build projet généré (T035 existant)

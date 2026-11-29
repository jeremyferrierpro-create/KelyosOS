# Tasks — 080 Design system

> MVP = T001-T016 (tokens+composants+pages+intégration). [P] = parallélisable.

## Phase 1 — Catalogue ui-ux en TS

- [x] T001 [P] `src/lib/atelier/uiux/csv.ts` : `parseCsv` (guillemets `""`, borné 5000 lignes), `loadDataset` (dataDir injectable, défaut `.qoder/skills/ui-ux-pro-max/data`)
- [x] T002 [P] `src/lib/atelier/uiux/csv.test.ts` : guillemets/virgules échappées, lignes vides, borne, dataset absent → throw nommé
- [x] T003 `src/lib/atelier/uiux/search.ts` : `UiUxMatch`, `uiuxSearch` (TF-light tokens normalisés, N≤10), `uiuxDesignSystem` (style+palette+type+rules)
- [x] T004 `src/lib/atelier/uiux/search.test.ts` : SC-002 « palette SaaS sobre » → match réel ; requête vide → [] ; score déclaré

## Phase 2 — Tokens + écrans (purs)

- [x] T005 [P] `src/lib/atelier/design-tokens.ts` : `DesignTokens`, `resolveTokens` (hex brief → catalogue → paletteSource), `isValidHex`, `deriveHover` (HSL déterministe)
- [x] T006 [P] `src/lib/atelier/design-tokens.test.ts` : hex→tokens valides, catalogue→paletteSource "catalogue", ni l'un ni l'autre→"brief-hex" impossible→null honnête, deriveHover assombrit
- [x] T007 [P] `src/lib/atelier/cdc-screens.ts` : `extractCdcScreens` (section Interfaces, items liste, slug, ≤12, dédup)
- [x] T008 [P] `src/lib/atelier/cdc-screens.test.ts` : CDC factice→slugs, sans section→[], dédup, borne 12

## Phase 3 — Émission design system

- [x] T009 `src/lib/atelier/design-system.ts` : `designSystemFiles` → globals.css @theme, ui/{button,card,input,badge,alert}.tsx + index, ScreenScaffold, pages écrans, `designReportDoc`
- [x] T010 `src/lib/atelier/design-system.test.ts` : @theme contient --color-primary, button a hover:/focus-visible:/disabled:, input a error/loading, pages = écrans, rapport liste sources
- [x] T011 `src/lib/planner/config.ts` : rôle `"design"` + env OLLAMA_MODEL_DESIGN + fix tests roleModels

## Phase 4 — Intégration generate

- [x] T012 `generate.ts` : après businessFiles → readDoc cdc → extractCdcScreens → uiuxDesignSystem → resolveTokens → designSystemFiles + designReportDoc ; deps `resolveTokensFn`/`uiuxFn` injectables ; échec LLM design → KernelError nommé
- [x] T013 `generate.test.ts`/`scaffold.test.ts` : non-régression + design files présents quand plan fourni
- [x] T014 ResolveTokens LLM fallback : `deps.resolveTokensFn` défaut = appel rôle `design` JSON zod palette ; indisponible → `KernelError.unavailable` (SC-003)

## Phase 5 — Portes

- [x] T015 `scripts/check-atelier-design-system.ts` : sonde pure (search SC-002, tokens, screens, fichiers) + `--live`
- [x] T016 SC-001 : vérifier fichiers produits (globals.css non vide, ui/* états, pages=écrans) via sonde live ou test d'intégration
- [x] T017 `tsc --noEmit` + eslint + vitest atelier verts
- [x] T018 Evidence + commit + REGISTRE P104 → EN COURS

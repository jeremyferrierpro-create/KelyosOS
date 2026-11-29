# Implementation Plan: 080 — Atelier : design system complet

**Branch**: `080-atelier-design-system` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md) · **Parent**: specs/073 (décomposé) · **Dépend de** : 079 (livré)

**Input**: Feature specification from `specs/080-atelier-design-system/spec.md`

## Summary

Remplacer le scaffold « globals.css vide + page unique aux classes neutres » par un **vrai design system dans le livrable** : tokens concrets dérivés du brief via le catalogue ui-ux (données CSV déjà versionnées dans `.qoder/skills/ui-ux-pro-max/data/`, recherche ré-implémentée en TS — Python jamais exécuté), `globals.css` `@theme` Tailwind 4, composants `ui/*` stylés avec états, pages dérivées des écrans du CDC (spec 079), rapport `docs/design-system.md` de provenance. La génération reste **déterministe par défaut** ; le modèle `design` (nouveau rôle planner) n'intervient que pour une direction créative quand le catalogue ne suffit pas — indisponible → échec nommé (SC-003).

## Technical Context

**Language/Version**: TypeScript 5 / Next.js 16.4.6

**Primary Dependencies**: `upsertFile`/`upsertDoc`/`getDoc` (`./store`) ; `scaffoldFiles`/`businessFiles` (`./scaffold.ts`) ; `modelForRole`/`plannerConfig` (`src/lib/planner`) ; catalogue ui-ux `.qoder/skills/ui-ux-pro-max/data/*.csv` (39 fichiers trackés git, `data-provenance.json`, licence MIT — DECISIONS.md) ; `CDC_PLAN` section `interfaces` (spec 079).

**Storage**: Neon Postgres — `prd_project_files`/`prd_project_docs` existantes ; **aucune migration** (provenance dans `docs/design-system.md` + en-têtes de fichiers).

**Testing**: vitest (modules purs + store mocké), `absence-io` pattern existant, sonde live `scripts/check-atelier-design-system.ts`, build du projet généré (T035 existant à rejouer).

**Target Platform**: Node.js serveur — lecture CSV au runtime serveur (fs), jamais côté client.

**Constraints**: Python **jamais** exécuté (FR-003) ; CSV = données non fiables → parsing strict + validation zod des résultats ; tokens = valeurs CSS validées (hex/HSL bornés) ; composants = templates TSX déterministes échappés (patron `maquettes/generate.ts` `escapeJsx`) ; écrans CDC extraits de façon déterministe, jamais inventés.

**Scale/Scope**: ~8 CSV utiles (styles, colors, typography, ux-guidelines, products, landing, motion), ~6 composants ui, N pages = écrans CDC (≤12 borné).

## Constitution Check

*GATE: Must pass before Phase 0 research.*

- **Déterminisme d'abord** : tokens/composants/pages = templates paramétrés ; le LLM n'écrit jamais du code (patron existant `deriveDrizzleSchema`/`businessFiles`). ✅
- **Données externes non fiables** : CSV du skill = données, validées zod, jamais exécutées ni importées comme code. ✅
- **Honnêteté** : écrans = extraits du CDC réel ; si extraction vide → page unique + mention explicite dans le rapport, jamais d'écrans inventés. ✅
- **Aucun secret** : `findSecretLike` sur chaque fichier produit (existant via upsertFile). ✅
- **Budgets** : appel LLM `design` optionnel borné (numPredict/timeout via doc-budget `doc-standard`). ✅

**Écarts identifiés** : aucun.

## Project Structure

### Documentation (this feature)

```text
specs/080-atelier-design-system/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
├── contracts/design-system.md
└── tasks.md             # /speckit.tasks
```

### Source Code (repository root)

```text
src/lib/atelier/
├── uiux/
│   ├── csv.ts               # NOUVEAU — parseur CSV strict (guillemets, borné)
│   ├── search.ts            # NOUVEAU — recherche TS (score TF), datasets styles/colors/typography/ux-guidelines/products
│   └── search.test.ts       # NOUVEAU
├── design-tokens.ts         # NOUVEAU — brief + résultat catalogue → TokenSet (pur)
├── design-tokens.test.ts    # NOUVEAU
├── design-system.ts         # NOUVEAU — émet ScaffoldFile[] : globals.css @theme, ui/*, pages écrans, layout
├── design-system.test.ts    # NOUVEAU
├── cdc-screens.ts           # NOUVEAU — extraction déterministe des écrans depuis docs/cdc.md (section interfaces)
├── generate.ts              # MODIFIÉ — branche design-system après contenu métier
├── scaffold.ts              # MODIFIÉ — globals.css/layout/page remplacés par versions tokenisées
└── docs.ts                  # MODIFIÉ minimal — docs/design-system.md via REGENERABLE_DOCS ? non : template dans generate.ts
src/lib/planner/config.ts    # MODIFIÉ — rôle "design"
scripts/check-atelier-design-system.ts  # NOUVEAU — sonde live
```

**Structure Decision** : un seul projet ; tout le design vit dans `src/lib/atelier` ; les fichiers produits restent des `ScaffoldFile` (même pipeline `upsertFile`, mêmes gardes). `docs/design-system.md` est écrit par `generateProjectFiles` (template déterministe listant tokens sources, composants, écrans, modèle, catalogue consulté).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Parseur CSV maison (~80 lignes) | Les CSV ont des guillemets/virgules dans les champs | Dépendance csv-parse : surdimensionné pour 8 fichiers lus au boot |
| Extraction d'écrans depuis le CDC | FR-001 exige « ≥1 page par écran du CDC » | Inventer une liste d'écrans : malhonnête et non vérifiable |

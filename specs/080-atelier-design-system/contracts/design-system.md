# Contracts — 080 Design system

## 1. `src/lib/atelier/uiux/csv.ts` (NOUVEAU, pur-ish : fs injecté)

```ts
export interface CsvTable { headers: string[]; rows: Record<string, string>[] }
export function parseCsv(text: string, maxRows?: number): CsvTable;   // quotes "" gérées, borné 5000 lignes
export function loadDataset(name: string, dataDir?: string): CsvTable; // lit <dataDir>/<name>.csv
```

## 2. `src/lib/atelier/uiux/search.ts` (NOUVEAU)

```ts
export type UiUxDataset = "styles" | "colors" | "typography" | "ux-guidelines" | "products" | "landing" | "motion";
export interface UiUxMatch { dataset: UiUxDataset; id: string; score: number; fields: Record<string, string> }
export function uiuxSearch(query: string, datasets?: UiUxDataset[], limit?: number): UiUxMatch[];
export function uiuxDesignSystem(query: string, dataDir?: string): {
  style?: UiUxMatch; palette?: UiUxMatch; type?: UiUxMatch; rules: UiUxMatch[];
};
```

Invariants :
- requête vide → `[]`/`{rules:[]}` ; limite ≤10 ; score = matching
  mots-clés (tokens normalisés minuscules, accents retirés) — **pas
  de BM25**, le score est déclaré comme TF-light ;
- `dataDir` injectable (défaut `.qoder/skills/ui-ux-pro-max/data`) ;
- fichier CSV absent → dataset ignoré + `console.warn` borné, jamais
  de throw (le catalogue est un enrichissement, pas une dépendance
  dure — sauf si AUCUN dataset ne répond, voir design-tokens).

## 3. `src/lib/atelier/design-tokens.ts` (NOUVEAU, pur)

```ts
export interface DesignTokens { /* voir data-model.md */ }
export function resolveTokens(brief: Brief, catalogue: UiUxDesignResult | null): DesignTokens;
export function isValidHex(v: string): boolean;         // #rgb/#rrggbb seulement
export function deriveHover(hex: string): string;       // assombrissement HSL déterministe
```

Invariants : toute couleur émise est un hex validé ; `paletteSource`
reflète la vraie origine ; style du brief absent du catalogue →
`catalogue` peut être `null` → `paletteSource` reste `"brief-hex"`
si des hex existent, sinon l'appelant doit passer par le repli LLM
(`design-tokens.ts` ne fait JAMAIS d'appel réseau — pur).

## 4. `src/lib/atelier/cdc-screens.ts` (NOUVEAU, pur)

```ts
export function extractCdcScreens(cdcMarkdown: string): { slug: string; title: string }[];
```

Invariants : lit uniquement la section `## Interfaces…` ; items =
lignes `- `/`N. ` ; slug `[a-z0-9-]{2,40}` ; dédup ; ≤12 ; titre
borné 80 car. ; `[]` si rien d'exploitable.

## 5. `src/lib/atelier/design-system.ts` (NOUVEAU)

```ts
export interface DesignSystemPlan { tokens; components; screens; catalogueIds; model: string | null }
export function designSystemFiles(plan, project): ScaffoldFile[];
export function designReportDoc(plan, project, at): { path:"docs/design-system.md"; title; body; generatedBy:"template"; provenance };
```

Invariants : fichiers = templates TSX/CSS déterministes (sortie
identique à plan égal) ; composants émis ∈ liste fermée
`["button","card","input","badge","alert"]` ; chaque page écran =
`ScreenScaffold` + placeholder honnête ; `docs/design-system.md`
liste tokens+sources, composants, écrans, modèle, catalogue, date.

## 6. `generate.ts` — modification chirurgicale

```ts
// après businessFiles, avant la boucle d'écriture :
const cdc = await readDoc(..., "docs/cdc.md").catch(() => null);
const screens = cdc ? extractCdcScreens(cdc.body) : [];
const uux = uiuxDesignSystem(`${brief.style} ${brief.domain} ${brief.goal}`);
const tokens = resolveTokens(brief, uux);
// paletteSource "llm" impossible ici : resolveTokens est pur —
// l'appel LLM design (si nécessaire) passe par deps.designTokensFn
// injectable ; indisponible → KernelError (SC-03).
const dsFiles = designSystemFiles({ tokens, components: UI_COMPONENTS, screens, catalogueIds: uuxIds(uux), model }, project);
files.push(...dsFiles);
await putDoc(..., designReportDoc(...));
```

Note d'implémentation : `resolveTokens` retourne `paletteSource`
`"catalogue"` ou `"brief-hex"` ; le cas « ni hex ni catalogue » →
`deps.resolveTokensFn` (défaut = appel LLM rôle `design` JSON zod) —
indisponible → `KernelError.unavailable` nominé.

## 7. `planner/config.ts`

```ts
OllamaModelRole += "design" ; DEFAULT_ROLE_MODELS.design = "lfm3:1.7b" ;
env OLLAMA_MODEL_DESIGN.
```

## 8. `scripts/check-atelier-design-system.ts` (NOUVEAU — sonde)

```text
- uiuxSearch("palette SaaS sobre") → match réel styles.csv (SC-002)
- parseCsv : guillemets/virgules, bornes
- resolveTokens : brief hex → tokens valides ; catalogue → paletteSource catalogue
- extractCdcScreens : CDC factice → slugs ; sans section → []
- designSystemFiles : globals.css contient @theme + --color-primary ;
  ui/button.tsx contient hover:/focus-visible:/disabled: ; ≥1 page/écran
- live (--live) : generate step sur projet jetable → fichiers design
  présents, docs/design-system.md listant sources ; modèle design
  indisponible → erreur nommée (SC-003, injecté)
```

## 9. Hors contrat

- Preview navigateur → 082 ; code multi-étapes → 081 ;
- images/illustrations (v1 = CSS/SVG) ; dark mode complet (tokens
  posés, variantes non exigées) ; accessibilité auditée (états présents,
  pas de audit WCAG).

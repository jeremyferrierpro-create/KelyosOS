# Data Model — 080 Design system

Aucune table nouvelle. Types TypeScript + artefacts produits.

## `TokenSet` (`src/lib/atelier/design-tokens.ts` — pur)

```ts
export interface DesignTokens {
  /** Source de la palette : "brief-hex" | "catalogue" | "llm" */
  paletteSource: "brief-hex" | "catalogue" | "llm";
  colors: {
    primary: string;      // hex validé #rrggbb
    primaryHover: string; // dérivé (assombrissement déterministe)
    surface: string;
    surfaceAlt: string;
    ink: string;          // texte principal
    inkMuted: string;     // texte secondaire
    line: string;         // bordures
    danger: string;
    success: string;
    warning: string;
  };
  fonts: { sans: string; mono?: string };   // familles catalogue/brief
  radius: { sm: string; md: string; lg: string };  // rem
  shadow: string;
  styleKeywords: string[];   // labels catalogue consultés (provenance)
}

export function resolveTokens(
  brief: Brief,
  catalogue: UiUxMatch | null,
): DesignTokens;             // pur — jamais d'appel LLM ici
```

## `UiUxMatch` (`src/lib/atelier/uiux/search.ts`)

```ts
export interface UiUxMatch {
  dataset: "styles" | "colors" | "typography" | "ux-guidelines" | "products" | "landing" | "motion";
  id: string;               // clé de ligne (ex. "Minimalism & Swiss Style")
  score: number;            // score TF-light déclaré (pas BM25)
  fields: Record<string, string>;  // colonnes de la ligne gagnante
}

export function uiuxSearch(query: string, datasets?: UiUxDataset[], limit?: number): UiUxMatch[];
export function uiuxDesignSystem(query: string): { style?: UiUxMatch; palette?: UiUxMatch; type?: UiUxMatch; rules: UiUxMatch[] };
```

Le loader CSV lit `.qoder/skills/ui-ux-pro-max/data/<ds>.csv` via `fs`
(serveur uniquement) ; `dataDir` injectable pour les tests.

## `DesignSystemPlan` (`src/lib/atelier/design-system.ts`)

```ts
export interface DesignSystemPlan {
  tokens: DesignTokens;
  components: string[];          // ids émis : button, card, input, badge, alert
  screens: { slug: string; title: string }[];  // extraits du CDC (≤12)
  catalogueIds: string[];        // styles/palettes consultés (provenance)
  model: string | null;          // null si chemin catalogue/brief
}

export function designSystemFiles(plan: DesignSystemPlan, project: {name:string; slug:string}): ScaffoldFile[];
// → src/app/globals.css (@theme), src/components/ui/*.tsx,
//   src/app/<screen>/page.tsx ×N, layout mis à jour, docs/design-system.md
```

## `cdc-screens.ts` (pur)

```ts
export function extractCdcScreens(cdcMarkdown: string): { slug: string; title: string }[];
// Lit la section "## Interfaces et écrans" (ou "## Interfaces") du CDC,
// extrait les items de liste, slugifie, borne à 12, déduplique.
// [] si section absente/vide — jamais d'écran inventé.
```

## Artefacts produits (dans `prd_project_files`/`prd_project_docs`)

```text
src/app/globals.css                 # @theme tokens (remplace le stub)
src/app/layout.tsx                  # body aux tokens (remplace le stub)
src/components/ui/button.tsx        # variants + états
src/components/ui/card.tsx
src/components/ui/input.tsx         # états error/loading
src/components/ui/badge.tsx
src/components/ui/alert.tsx
src/components/ui/index.ts          # exports
src/app/<screen>/page.tsx           # par écran CDC (ScreenScaffold)
src/components/ScreenScaffold.tsx   # en-tête + placeholder honnête
docs/design-system.md               # rapport provenance (template)
```

## Flux `generateProjectFiles` (modifié)

```text
… existant (docs, DDL, contenu) …
→ readDoc docs/cdc.md (si présent)
→ extractCdcScreens(cdc.body)
→ uiuxDesignSystem(`${brief.style} ${brief.domain} ${brief.goal}`)
→ resolveTokens(brief, match) — si paletteSource="llm" : appel design (échec → nominé)
→ designSystemFiles(plan) ajoutés à la liste `files`
→ docs/design-system.md via putDoc (template)
```

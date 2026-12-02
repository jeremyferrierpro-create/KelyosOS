# Data Model — 081 Code multi-étapes

Aucune table nouvelle. Lignes `prd_project_steps` + types TS.

## `CodeStageKey` (`src/lib/atelier/code-stages.ts` — déclaratif)

```ts
export const CODE_STAGES = [
  "squelette",   // scaffold structurel
  "donnees",     // DDL + schéma Drizzle
  "metier",      // routes API + contenu métier
  "interface",   // pages + composants + design system
  "tests",       // fichiers de test gabarits
  "readme",      // README + rapport pipeline
] as const;
export type CodeStageKey = (typeof CODE_STAGES)[number];
export type SubStepKey = `generate.${CodeStageKey}`;   // ≤30 car.

export interface CodeStageDef {
  key: CodeStageKey;
  title: string;                 // « Couche données »
  model: OllamaModelRole | null; // null = templates purs (honnête)
  budget: CodeBudget;
  emits: (ctx) => Promise<GeneratedFile[]>;  // émetteur injectable
}
```

## `CodeBudget` (`src/lib/atelier/code-budget.ts` — pur)

```ts
export interface CodeBudget {
  maxFiles: number;       // ≤ MAX_PROJECT_FILES
  maxFileChars: number;   // ≤ MAX_FILE_CHARS
  maxLlmCalls: number;    // 0 pour les familles templates
  timeoutMs: number;      // ≤ 240_000
}
export const CODE_BUDGETS: Record<CodeStageKey, CodeBudget>;
export function budgetForStage(k: CodeStageKey): CodeBudget;
```

## État sous-étape (prd_project_steps, `key="generate.<famille>"`)

```text
state ∈ pending|running|done|blocked|failed   (mêmes états canoniques)
artifact_ref = "files:N"                       (comme generate)
blocked_reason = "<raison>:<message>" ≤300     (budget_exceeded, output_rejected…)
attempts, started_at, finished_at              (existant)
```

## `CodeCheckResult` (`src/lib/atelier/code-check.ts` — pur)

```ts
export interface CodeCheckResult {
  ok: boolean;
  filesScanned: number;
  importsChecked: number;
  missingImports: { file: string; specifier: string }[];
  unknownPackages: { file: string; specifier: string }[];
  orphanFiles: string[];
}
export function checkCodeCoherence(
  files: { path: string; content: string }[],
  deps: string[],           // package.json dependencies+devDependencies
): CodeCheckResult;
```

## Artefacts produits

```text
src/**                            # fichiers code (prd_project_files)
src/**/*.test.ts                  # gabarits (famille tests)
docs/code-pipeline.md             # rapport : familles, artefacts, budgets, date
docs/verification.md              # + section « Cohérence code » (checks nommés)
```

## Flux `generateProjectFiles` (refondu, même signature)

```text
existant : docs (stack/mcd/schema) + contenu métier JSON   [étapes specify→tasks]
→ runCodePipeline(project, scope, deps) :
     pour chaque CODE_STAGES dans l'ordre :
       ensureSubStep(generate.<k>) → skip si done
       transition → running
       émettre les fichiers de la famille (budgets gardés)
       upsertFile chacun (gardes existantes : taille, secret, count)
       transition → done + artifact_ref "files:N"
       échec → failed/blocked + raison bornée ; stop (ordre strict)
→ retourne "files:N" (étape canonique generate → done)
```

`runCodePipeline` est injectable dans `StepDeps` pour les tests
(`generateProjectFiles` reste l'export consommé par `STEP_DISPATCH`).

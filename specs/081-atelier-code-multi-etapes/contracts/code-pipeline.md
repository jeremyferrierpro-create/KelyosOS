# Contracts — 081 Code multi-étapes

## 1. `src/lib/atelier/code-stages.ts` (NOUVEAU, déclaratif pur)

```ts
export const CODE_STAGES = ["squelette","donnees","metier","interface","tests","readme"] as const;
export type CodeStageKey = (typeof CODE_STAGES)[number];
export type SubStepKey = `generate.${CodeStageKey}`;

export interface StageContext {
  project: { id: string; name: string; slug: string; brief: Brief };
  scope: { tenantId: string; principalId: string };
  // intrants déjà produits par generateProjectFiles :
  ddl: string;                 // DDL extrait docs/schema-sql.md
  drizzleSchema: string;       // deriveDrizzleSchema(ddlsql)
  contentJson: string;         // siteContent validé
  designPlan: DesignSystemPlan | null;  // null si 080 indisponible? non — toujours résolu avant
  deps: GenerateDeps;
  at: string;
}

export interface StageResult { files: ScaffoldFile[]; llmCalls: number }
export type StageEmitter = (ctx: StageContext) => Promise<StageResult> | StageResult;

export interface CodeStageDef {
  key: CodeStageKey;
  title: string;
  model: OllamaModelRole | null;
  emits: StageEmitter;
}
export const CODE_STAGE_DEFS: readonly CodeStageDef[];  // ordre = CODE_STAGES
```

## 2. `src/lib/atelier/code-budget.ts` (NOUVEAU, pur)

```ts
export interface CodeBudget { maxFiles: number; maxFileChars: number; maxLlmCalls: number; timeoutMs: number }
export const CODE_BUDGETS: Record<CodeStageKey, CodeBudget>;
export function budgetForStage(k: CodeStageKey): CodeBudget;
// Garde : maxFiles ≤ MAX_PROJECT_FILES, maxFileChars ≤ MAX_FILE_CHARS.
```

## 3. `src/lib/atelier/code-check.ts` (NOUVEAU, pur)

```ts
export interface CodeCheckResult { /* voir data-model */ }
export function checkCodeCoherence(files, deps): CodeCheckResult;
export function codeCheckMarkdown(result: CodeCheckResult): string; // section md pour verification.md
```

Invariants :
- imports analysés = `import … from "…"` / `import("…")` statiques
  uniquement ; commentaires `//`/`/* */` et strings template retirés ;
- specifier relatif → résolution `.ts|.tsx|.js|.jsx|/index.*` ;
- specifier `@/x` → `src/x` ; package → doit figurer dans `deps` ;
- orphelins = `src/**` hors points d'entrée
  (`app/**/page.tsx|layout.tsx|route.ts`, `globals.css`,
  `lib/site-content.ts`, `db/schema.ts`) et jamais importé ;
- `ok = missingImports=0 && unknownPackages=0` (orphelins = warning,
  pas échec — composants ui/ non encore câblés sont légitimes).

## 4. `src/lib/atelier/store.ts` — ajouts minimaux

```ts
export async function ensureSubStep(tenantId, principalId, projectId, key: string): Promise<StepView>;
// insert ON CONFLICT (project_id,key) DO NOTHING puis select — idempotent.
export async function transitionSubStep(tenantId, principalId, projectId, key: string, fromStates: StepState[], patch: TransitionPatch): Promise<StepView>;
// = transitionStep généralisé (key: string au lieu de StepKey).
```

## 5. `src/lib/atelier/code-pipeline.ts` (NOUVEAU)

```ts
export interface CodePipelineDeps extends GenerateDeps {
  emitters?: Partial<Record<CodeStageKey, StageEmitter>>;  // tests
  checkCoherence?: typeof checkCodeCoherence;
}

export interface CodePipelineReport {
  stages: { key: CodeStageKey; state: StepState; files: number; artifactRef: string | null; blockedReason: string | null }[];
  totalFiles: number;
  coherence: CodeCheckResult | null;
}

export async function runCodePipeline(
  project: ProjectLike & { slug: string },
  scope: Scope,
  ctx: Omit<StageContext, "project"|"scope"|"deps">,
  deps: CodePipelineDeps,
): Promise<CodePipelineReport>;   // artifact "files:N" via generateProjectFiles
```

Invariants :
- ordre strict `CODE_STAGES` ; `done` → skip ; échec → `failed`/`blocked`
  + stop immédiat (jamais de famille suivante) ;
- budgets : `files.length > maxFiles` ou `content > maxFileChars` ou
  `llmCalls > maxLlmCalls` → `blocked` `budget_exceeded` AVANT écriture ;
- chaque fichier passe par `upsertFile` (gardes existantes) ;
- `coherence` calculée sur TOUS les fichiers produits (lit via
  listFilesMeta+getFile ou depuis le ctx) → `docs/code-pipeline.md`.

## 6. `generate.ts` — refonte de `generateProjectFiles`

```ts
// étapes docs/contenu inchangées (plan-stack, mcd, schema, content, design)
// PUIS :
const report = await (deps.runCodePipeline ?? runCodePipeline)(project, scope, { ddl, drizzleSchema, contentJson, designPlan, at }, deps);
return `files:${report.totalFiles}`;
```

`deps.runCodePipeline` injectable → `generate.test.ts`/`pipeline.test.ts`
peuvent stubber sans toucher la FSM.

## 7. `docs.ts` — verification.md

`generateVerificationReport` : + section « Cohérence code » — lit
`docs/code-pipeline.md` (ou recalcul via checkCodeCoherence sur
listFilesMeta) et ajoute checks nommés : imports résolus, packages
connus, orphelins comptés. Échec → check `ok:false` visible.

## 8. `scripts/check-atelier-code-pipeline.ts` (NOUVEAU — sonde)

```text
- CODE_STAGE_DEFS : 6 familles ordonnées, modèles déclarés (null honnêtes)
- budgets bornés ; ensureSubStep/transitionSubStep idempotents (mock)
- checkCodeCoherence : cas nominal (imports OK), import manquant, package
  inconnu, orphelin → résultats exacts
- live (--live) : generate → 6 lignes generate.* done dans le détail,
  verification.md contient « Cohérence code »
```

## 9. Hors contrat

- Preview navigateur + ZIP → 082 ; déploiement → hors scope ;
- LLM écrivant du code (seul le contenu JSON l'est — D-2 conservé) ;
- couverture de tests réelle (gabarits seulement, déclaré).

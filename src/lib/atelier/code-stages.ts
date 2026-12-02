/**
 * specs/081 — les 6 familles ordonnées du générateur de code.
 *
 * Chaque famille = une sous-étape `generate.<clé>` de
 * `prd_project_steps` (migration 0052), un budget borné
 * (`code-budget.ts`) et un émetteur DÉTERMINISTE : templates
 * scaffold + contenu LLM déjà validé en amont. Le LLM n'écrit
 * jamais du code (D-2) — il produit du JSON (contenu métier) ou
 * des docs (MCD/MLD, schéma SQL) dont le code est DÉRIVÉ.
 *
 * Ordre strict : squelette → donnees → metier → interface →
 * tests → readme. `interface` inclut le design system (spec 080) :
 * ses fichiers écrasent les stubs layout/globals/page émis par
 * `metier`/`squelette`, comme le faisait l'ancien generate.ts.
 */
import { KernelError } from "@/lib/kernel/errors";
import { STEP_BLOCK_REASON } from "./errors";
import type { Brief } from "./brief";
import { businessFiles, scaffoldFiles, testFiles, type ScaffoldFile } from "./scaffold";
import { extractCdcScreens } from "./cdc-screens";
import { designReportDoc, designSystemFiles } from "./design-system";
import {
  deriveDrizzleSchema,
  extractSqlBlock,
  generateSiteContent,
  planStackDoc,
  resolveDesignTokens,
  stackFor,
  type GenerateDeps,
} from "./generate";
import { generateMcdMld, generateSchemaSql } from "./docs";
import type { CodeStageKey } from "./code-budget";

export type { CodeStageKey };
export type SubStepKey = `generate.${CodeStageKey}`;

export const CODE_STAGES: readonly CodeStageKey[] = [
  "squelette",
  "donnees",
  "metier",
  "interface",
  "tests",
  "readme",
] as const;

export function subStepKey(stage: CodeStageKey): SubStepKey {
  return `generate.${stage}`;
}

/** Entrée `upsertDoc` prête à persister (contenu pur, pas d'effet). */
export interface DocWrite {
  path: string;
  title: string;
  body: string;
  generatedBy: "llm:converse" | "llm:doc-engine" | "template" | "user";
  provenance?: Record<string, unknown>;
}

export interface StageEmit {
  files: ScaffoldFile[];
  docs: DocWrite[];
}

export interface StageProject {
  id: string;
  name: string;
  slug: string;
  brief: unknown;
}

export interface StageScope {
  tenantId: string;
  principalId: string;
}

export interface StageResult {
  stage: CodeStageKey;
  subStepKey: SubStepKey;
  state: "done" | "skipped";
  files: number;
  artifactRef: string | null;
}

export interface CodeStageContext {
  project: StageProject;
  scope: StageScope;
  brief: Brief;
  at: string;
  deps: GenerateDeps;
  /** Résultats des familles déjà soldées — lu par `readme`. */
  results: StageResult[];
}

export interface CodeStageDef {
  key: CodeStageKey;
  label: string;
  emit: (ctx: CodeStageContext) => Promise<StageEmit>;
}

// --- Helpers de partition -----------------------------------------------------

const SQUELETTE_PATHS = new Set([
  "package.json",
  "next.config.ts",
  "tsconfig.json",
  "postcss.config.mjs",
  "next-env.d.ts",
  ".env.example",
]);
const SHELL_PATHS = new Set([
  "src/app/layout.tsx",
  "src/app/globals.css",
  "src/app/api/health/route.ts",
  "src/app/api/lead/route.ts",
]);

function scaffoldBy(set: Set<string>): ScaffoldFile[] {
  // scaffoldFiles() est pur et déterministe : on le rejoue et on
  // partitionne par chemin. Aucun état, aucun effet de bord.
  return scaffoldFiles({ name: "__partition__", slug: "__partition__" }).filter((f) =>
    set.has(f.path),
  );
}

// --- Émetteurs par famille -----------------------------------------------------

async function emitSquelette(ctx: CodeStageContext): Promise<StageEmit> {
  const stack = stackFor(ctx.brief.domain, ctx.brief.style);
  return {
    files: scaffoldBy(SQUELETTE_PATHS),
    docs: [planStackDoc(ctx.project, ctx.brief, stack, ctx.at)],
  };
}

async function emitDonnees(ctx: CodeStageContext): Promise<StageEmit> {
  const readDoc = ctx.deps.getDocFn;
  // Les docs MCD/MLM et schéma SQL sont des générateurs LLM existants
  // (docs.ts) : ils persistent eux-mêmes via upsertDoc — idempotent.
  const mcd = ctx.deps.generateMcdMld ?? generateMcdMld;
  const schema = ctx.deps.generateSchemaSql ?? generateSchemaSql;
  await mcd(ctx.project, ctx.scope, ctx.deps);
  await schema(ctx.project, ctx.scope, ctx.deps);
  if (!readDoc) {
    throw KernelError.unavailable("Lecture de docs/schema-sql.md impossible (getDocFn absent).");
  }
  const schemaDoc = await readDoc(ctx.scope.tenantId, ctx.scope.principalId, ctx.project.id, "docs/schema-sql.md");
  const ddl = extractSqlBlock(schemaDoc.body);
  return {
    files: [
      { path: "drizzle/0001_init.sql", lang: "sql", generatedBy: "llm:converse", content: ddl },
      { path: "src/db/schema.ts", lang: "ts", generatedBy: "template", content: deriveDrizzleSchema(ddl) },
    ],
    docs: [],
  };
}

async function emitMetier(ctx: CodeStageContext): Promise<StageEmit> {
  const content = await (ctx.deps.generateContent ?? generateSiteContent)(
    ctx.project,
    ctx.scope,
    ctx.deps,
  );
  return {
    files: businessFiles(JSON.stringify(content, null, 2)),
    docs: [],
  };
}

async function emitInterface(ctx: CodeStageContext): Promise<StageEmit> {
  const readDoc = ctx.deps.getDocFn;
  const cdc = readDoc
    ? await readDoc(ctx.scope.tenantId, ctx.scope.principalId, ctx.project.id, "docs/cdc.md").catch(() => null)
    : null;
  const screens = cdc ? extractCdcScreens(cdc.body) : [];
  const { tokens, model } = await resolveDesignTokens(ctx.project, ctx.brief, ctx.deps);
  const dsPlan = { tokens, screens, model };
  const files = [...scaffoldBy(SHELL_PATHS), ...designSystemFiles(dsPlan, ctx.project)];
  return {
    files,
    docs: [designReportDoc(dsPlan, ctx.project, ctx.at)],
  };
}

function emitTests(): StageEmit {
  return { files: testFiles(), docs: [] };
}

function emitReadme(ctx: CodeStageContext): Promise<StageEmit> {
  const readme = scaffoldFiles({ name: ctx.project.name, slug: ctx.project.slug }).find(
    (f) => f.path === "README.md",
  );
  if (!readme) {
    throw KernelError.unprocessable("Gabarit README.md introuvable dans scaffoldFiles.", {
      reason: STEP_BLOCK_REASON.outputRejected,
    });
  }
  const report = [
    "# Pipeline de génération du code",
    "",
    `Projet « ${ctx.project.name} » — ${ctx.at.slice(0, 10)}.`,
    "Six familles ordonnées, chacune une sous-étape `generate.*` de la",
    "machine à états (spec 081). Reprise : une famille `done` est",
    "conservée, une famille `failed`/`blocked` est relancée.",
    "",
    "| Sous-étape | État | Fichiers | Référence |",
    "|---|---|---|---|",
    ...ctx.results.map(
      (r) => `| \`${r.subStepKey}\` | ${r.state} | ${r.files} | ${r.artifactRef ?? "—"} |`,
    ),
    "",
  ].join("\n");
  return Promise.resolve({
    files: [readme],
    docs: [
      {
        path: "docs/code-pipeline.md",
        title: "Pipeline de génération du code",
        body: report,
        generatedBy: "template" as const,
        provenance: { stage: "generate", at: ctx.at, stages: ctx.results.map((r) => r.subStepKey) },
      },
    ],
  });
}

// --- Définitions ordonnées ------------------------------------------------------

export const CODE_STAGE_DEFS: readonly CodeStageDef[] = [
  { key: "squelette", label: "Squelette projet (config, outillage)", emit: emitSquelette },
  { key: "donnees", label: "Données (MCD/MLD, schéma SQL, Drizzle)", emit: emitDonnees },
  { key: "metier", label: "Métier (contenu LLM validé → site)", emit: emitMetier },
  { key: "interface", label: "Interface (pages, composants, design system)", emit: emitInterface },
  { key: "tests", label: "Tests (gabarits Vitest)", emit: () => Promise.resolve(emitTests()) },
  { key: "readme", label: "README + rapport du pipeline", emit: emitReadme },
];

/** Garde de cohérence : les defs couvrent exactement CODE_STAGES, dans l'ordre. */
export function stageDefsValid(): boolean {
  return (
    CODE_STAGE_DEFS.length === CODE_STAGES.length &&
    CODE_STAGE_DEFS.every((d, i) => d.key === CODE_STAGES[i])
  );
}

/**
 * specs/081 — `runCodePipeline` : ordre strict des 6 familles,
 * sous-étapes `generate.*` soldées dans la machine à états, reprise
 * (skip `done`), budgets avant écriture, échec → `failed` + propagation.
 * Store et effets de bord MOCKÉS : on verrouille l'orchestration.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

import { assertEmitWithinBudget, runCodePipeline } from "./code-pipeline";
import { KernelError } from "@/lib/kernel/errors";
import type { DesignTokens } from "./design-tokens";

const TENANT = "00000000-0000-4000-8000-00000000000a";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";
const PROJECT = "44444444-4444-4444-8444-444444444444";

const project = {
  id: PROJECT,
  name: "Site vitrine",
  slug: "site-vitrine",
  brief: {
    idea: "Un site vitrine pour un salon de coiffure.",
    domain: "Coiffure",
    style: "Épuré",
    colors: "Noir, or",
    goal: "Prendre des rendez-vous en ligne.",
    constraints: "",
  },
};
const scope = { tenantId: TENANT, principalId: PRINCIPAL };

const TOKENS: DesignTokens = {
  paletteSource: "catalogue",
  colors: {
    primary: "#111111", primaryHover: "#000000", secondary: "#111111",
    surface: "#ffffff", surfaceAlt: "#f8fafc", ink: "#0f172a",
    inkMuted: "#475569", line: "#e2e8f0", danger: "#dc2626",
    success: "#16a34a", warning: "#d97706",
  },
  fonts: { sans: "system-ui" },
  radius: { sm: "0.25rem", md: "0.375rem", lg: "0.625rem" },
  shadow: "none",
  catalogueIds: [],
  styleKeywords: [],
};

const DDL_DOC = "# Schéma\n\n```sql\nCREATE TABLE leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(120) NOT NULL);\n```\n";

interface SubState { state: string; artifactRef: string | null; blockedReason: string | null }

function makeDeps(overrides: Record<string, unknown> = {}) {
  const subs = new Map<string, SubState>();
  const calls: string[] = [];
  const files: Array<{ path: string }> = [];
  const docs: Array<{ path: string }> = [];
  const ensureSubStep = vi.fn(async (_t: string, _p: string, _pr: string, key: string) => {
    if (!subs.has(key)) subs.set(key, { state: "pending", artifactRef: null, blockedReason: null });
    const s = subs.get(key)!;
    return { id: `sub-${key}`, projectId: PROJECT, key, state: s.state, attempts: 0, artifactRef: s.artifactRef, blockedReason: s.blockedReason, startedAt: null, finishedAt: null };
  });
  const transitionSubStep = vi.fn(async (_t: string, _p: string, _pr: string, key: string, _from: string[], patch: { state: string; artifactRef?: string | null; blockedReason?: string | null }) => {
    calls.push(`${key}:${patch.state}`);
    const s = subs.get(key)!;
    s.state = patch.state;
    if (patch.artifactRef !== undefined) s.artifactRef = patch.artifactRef;
    if (patch.blockedReason !== undefined) s.blockedReason = patch.blockedReason;
    return { id: `sub-${key}`, projectId: PROJECT, key, state: s.state, attempts: 1, artifactRef: s.artifactRef, blockedReason: s.blockedReason, startedAt: null, finishedAt: null };
  });
  const upsertFile = vi.fn(async (_t: string, _p: string, _pr: string, input: { path: string }) => {
    files.push(input);
    return { path: input.path };
  });
  const upsertDocFn = vi.fn(async (_t: string, _p: string, _pr: string, input: { path: string }) => {
    docs.push(input);
    return { path: input.path, title: "t", version: 1 };
  });
  const deps = {
    ensureSubStep,
    transitionSubStep,
    upsertFile,
    upsertDocFn,
    generateMcdMld: vi.fn(async () => ({ path: "docs/mcd-mld.md", title: "MCD", version: 1 })),
    generateSchemaSql: vi.fn(async () => ({ path: "docs/schema-sql.md", title: "Schéma", version: 1 })),
    getDocFn: vi.fn(async (_t: string, _p: string, _pr: string, path: string) => {
      if (path === "docs/schema-sql.md") return { path, title: "Schéma", version: 1, body: DDL_DOC } as never;
      if (path === "docs/cdc.md") return null as never;
      throw new Error("doc introuvable");
    }),
    generateContent: vi.fn(async () => ({
      title: "Coiffure Élégance",
      tagline: "Votre salon de coiffure d'exception en centre-ville.",
      sections: [
        { heading: "Services", body: "Coupe, coloration et soins pour sublimer votre look." },
        { heading: "Contact", body: "Prenez rendez-vous en ligne en quelques clics seulement." },
      ],
    })),
    uiuxFn: () => ({ rules: [] }),
    resolveTokensFn: vi.fn(async () => ({ tokens: TOKENS, model: "test-model" })),
    now: () => new Date("2026-11-29T12:00:00Z"),
    ...overrides,
  };
  return { deps, subs, calls, files, docs };
}

beforeEach(() => vi.clearAllMocks());

describe("runCodePipeline — ordre et sous-étapes", () => {
  it("exécute les 6 familles dans l'ordre, chacune soldée done", async () => {
    const { deps, calls, files } = makeDeps();
    const res = await runCodePipeline(project, scope, deps as never);
    expect(res.stages.map((s) => s.subStepKey)).toEqual([
      "generate.squelette", "generate.donnees", "generate.metier",
      "generate.interface", "generate.tests", "generate.readme",
    ]);
    // Chaque famille : running PUIS done (12 transitions).
    expect(calls.filter((c) => c.endsWith(":running"))).toHaveLength(6);
    expect(calls.filter((c) => c.endsWith(":done"))).toHaveLength(6);
    expect(files.length).toBeGreaterThan(10);
    expect(files.map((f) => f.path)).toContain("package.json");
    expect(files.map((f) => f.path)).toContain("src/db/schema.ts");
    expect(files.map((f) => f.path)).toContain("vitest.config.ts");
  });

  it("saute une famille déjà done (reprise)", async () => {
    const { deps, subs, calls } = makeDeps();
    subs.set("generate.squelette", { state: "done", artifactRef: "files:6", blockedReason: null });
    const res = await runCodePipeline(project, scope, deps as never);
    expect(res.stages[0]).toMatchObject({ state: "skipped", artifactRef: "files:6" });
    expect(calls.filter((c) => c.startsWith("generate.squelette"))).toHaveLength(0);
    expect(calls.filter((c) => c.endsWith(":done"))).toHaveLength(5);
  });

  it("échec d'une famille → failed + blocked_reason, propagation, suivantes non tentées", async () => {
    const { deps, subs, calls } = makeDeps({
      generateContent: vi.fn(async () => {
        throw KernelError.unprocessable("Contenu métier refusé : JSON illisible.", { reason: "output_rejected" });
      }),
    });
    await expect(runCodePipeline(project, scope, deps as never)).rejects.toMatchObject({ code: "unprocessable" });
    expect(subs.get("generate.metier")?.state).toBe("failed");
    // Même convention que runStep : blocked_reason = code:message public.
    expect(subs.get("generate.metier")?.blockedReason).toContain("unprocessable");
    expect(subs.get("generate.metier")?.blockedReason).toContain("JSON illisible");
    // squelette+donnees done, metier failed, interface/tests/readme jamais créées.
    expect(subs.get("generate.squelette")?.state).toBe("done");
    expect(subs.get("generate.donnees")?.state).toBe("done");
    expect(subs.has("generate.interface")).toBe(false);
    expect(calls.some((c) => c.startsWith("generate.interface"))).toBe(false);
  });

  it("garde budget : trop de fichiers ou fichier trop long → refus avant écriture", () => {
    const big = Array.from({ length: 45 }, (_, i) => ({
      path: `src/f${i}.ts`, lang: "ts", generatedBy: "template" as const, content: "x",
    }));
    expect(() => assertEmitWithinBudget("interface", big, 0)).toThrowError(/dépassé/);
    expect(() =>
      assertEmitWithinBudget("tests", [{ path: "a.ts", lang: "ts", generatedBy: "template", content: "x".repeat(20_001) }], 0),
    ).toThrowError(/trop long/);
    // nominal : dans les bornes → pas d'erreur
    expect(() =>
      assertEmitWithinBudget("tests", [{ path: "a.ts", lang: "ts", generatedBy: "template", content: "ok" }], 0),
    ).not.toThrow();
  });
});

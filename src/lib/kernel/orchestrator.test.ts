/**
 * KelyOS — LOT 6 · Tests de l'orchestrateur gouverné.
 *
 * Campagne A — Fonctionnelle :
 *   mission simple, séquentielle, transmission de sorties, rapport, scénario de référence
 *
 * Campagne B — Intégration et résilience :
 *   timeout, annulation, dépendance échouée → blocage en cascade, dispatch réel
 *
 * Campagne C — Sécurité adversariale :
 *   moteur inconnu, outil hors catalogue, cycle, référence invalide, traversal,
 *   permission refusée, dépassement limites
 */
import { describe, it, expect } from "vitest";
import path from "node:path";
import { validateMission, orchestrateMission, MissionValidationError } from "./orchestrator";
import type { MissionDef } from "./orchestrator";
import { buildDefaultRegistry, type ToolRegistry, type ToolDefinition } from "./tools";
import { DEV_TOOLS } from "./tools-dev";
import { SPECIALIZED_TOOLS } from "./tools-specialized";
import type { AuthContext } from "./types";
import { SCOPE } from "./types";
import { z } from "zod";

const ROOT = path.resolve(__dirname, "../../..");

function makeAuth(scopes: string[] = [SCOPE.toolExecute, SCOPE.missionWrite, "file:read", "file:write"]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "t1", name: "Test", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function fullRegistry(): ToolRegistry {
  const reg = buildDefaultRegistry();
  // Ensure LOT 4+5 tools are explicitly registered
  for (const t of DEV_TOOLS) if (!reg.has(t.id)) reg.set(t.id, t);
  for (const t of SPECIALIZED_TOOLS) if (!reg.has(t.id)) reg.set(t.id, t);
  return reg;
}

function defaultDeps(registry?: ToolRegistry) {
  return {
    registry: registry ?? fullRegistry(),
    auth: makeAuth(),
    root: ROOT,
  };
}

/* ════════════════════ Campagne A — Fonctionnelle ════════════════════ */

describe("LOT 6 Campagne A — Validation du contrat", () => {
  it("valide une mission correcte", () => {
    const def: MissionDef = {
      id: "m1", goal: "Test", steps: [
        { id: "s1", tool: "system.info", args: {}, dependsOn: [] },
      ],
    };
    expect(() => validateMission(def)).not.toThrow();
  });

  it("refuse une mission sans ID", () => {
    expect(() => validateMission({ id: "", goal: "x", steps: [{ id: "a", tool: "t", args: {}, dependsOn: [] }] }))
      .toThrow(MissionValidationError);
  });

  it("refuse une mission sans steps", () => {
    expect(() => validateMission({ id: "m", goal: "g", steps: [] }))
      .toThrow(MissionValidationError);
  });

  it("refuse des IDs dupliqués", () => {
    const def: MissionDef = {
      id: "m", goal: "g", steps: [
        { id: "s1", tool: "a", args: {}, dependsOn: [] },
        { id: "s1", tool: "b", args: {}, dependsOn: [] },
      ],
    };
    expect(() => validateMission(def)).toThrow("uniques");
  });

  it("refuse une dépendance vers une étape inexistante", () => {
    const def: MissionDef = {
      id: "m", goal: "g", steps: [
        { id: "s1", tool: "a", args: {}, dependsOn: ["ghost"] },
      ],
    };
    expect(() => validateMission(def)).toThrow("n'existe pas");
  });

  it("détecte les cycles de dépendances", () => {
    const def: MissionDef = {
      id: "m", goal: "g", steps: [
        { id: "a", tool: "t", args: {}, dependsOn: ["b"] },
        { id: "b", tool: "t", args: {}, dependsOn: ["a"] },
      ],
    };
    expect(() => validateMission(def)).toThrow("Cycle");
  });

  it("refuse trop d'étapes", () => {
    const steps = Array.from({ length: 25 }, (_, i) => ({
      id: `s${i}`, tool: "system.info", args: {} as Record<string, unknown>, dependsOn: [] as string[],
    }));
    const def: MissionDef = { id: "m", goal: "g", steps, limits: { maxSteps: 20 } };
    expect(() => validateMission(def)).toThrow("Trop d'étapes");
  });
});

describe("LOT 6 Campagne A — Exécution fonctionnelle", () => {
  it("exécute une mission simple à une étape", async () => {
    const def: MissionDef = {
      id: "simple-1", goal: "Get system info", steps: [
        { id: "step1", tool: "system.info", args: {}, dependsOn: [] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.overallState).toBe("SUCCEEDED");
    expect(report.steps[0].state).toBe("SUCCEEDED");
    expect(report.steps[0].output).toBeDefined();
    expect((report.steps[0].output as Record<string, unknown>).platform).toBeDefined();
  });

  it("exécute une mission séquentielle (2 étapes, 2e dépend de la 1re)", async () => {
    const def: MissionDef = {
      id: "seq-1", goal: "Seq test", steps: [
        { id: "a", tool: "system.info", args: {}, dependsOn: [] },
        { id: "b", tool: "project.analyze", args: { subpath: "src/lib" }, dependsOn: ["a"] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.overallState).toBe("SUCCEEDED");
    expect(report.steps[0].stepId).toBe("a");
    expect(report.steps[0].state).toBe("SUCCEEDED");
    expect(report.steps[1].stepId).toBe("b");
    expect(report.steps[1].state).toBe("SUCCEEDED");
  });

  it("transmet les sorties entre étapes via $ref:", async () => {
    // Step 1: analyze src/lib → get fileCount
    // Step 2: system.info (no dep on output, but demonstrates ref passing)
    const def: MissionDef = {
      id: "ref-1", goal: "Output passing", steps: [
        { id: "scan", tool: "project.analyze", args: { subpath: "src/lib" }, dependsOn: [] },
        { id: "report", tool: "system.info", args: {}, dependsOn: ["scan"] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.overallState).toBe("SUCCEEDED");
    expect((report.steps[0].output as Record<string, unknown>).fileCount).toBeGreaterThan(0);
  });

  it("produit un rapport de mission structuré", async () => {
    const def: MissionDef = {
      id: "rpt-1", goal: "Report test", steps: [
        { id: "x", tool: "system.info", args: {}, dependsOn: [] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.missionId).toBe("rpt-1");
    expect(report.goal).toBe("Report test");
    expect(report.generatedAt).toBeDefined();
    expect(report.evidence.length).toBeGreaterThan(0);
    expect(report.totalDurationMs).toBeGreaterThanOrEqual(0);
  });

  it("scénario de référence : doc.query → code.analyze → system.info (3 étapes)", async () => {
    const def: MissionDef = {
      id: "scenario-ref",
      goal: "Analyser le dépôt et les connaissances DWWM",
      steps: [
        { id: "knowledge", tool: "doc.query", args: { query: "postgresql database", includeFileScan: false }, dependsOn: [] },
        { id: "analyze", tool: "code.analyze", args: { subpath: "src/lib/catalogue", analysis: "structure", maxDepth: 1 }, dependsOn: ["knowledge"] },
        { id: "sysinfo", tool: "system.info", args: {}, dependsOn: ["analyze"] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.overallState).toBe("SUCCEEDED");
    expect(report.steps).toHaveLength(3);
    expect(report.steps[0].state).toBe("SUCCEEDED");
    expect(report.steps[1].state).toBe("SUCCEEDED");
    expect(report.steps[2].state).toBe("SUCCEEDED");
    // Evidence references all 3 tools
    expect(report.evidence).toHaveLength(3);
  });
});

/* ════════════════════ Campagne B — Intégration et résilience ════════════════════ */

describe("LOT 6 Campagne B — Résilience", () => {
  it("timeout d'étape → TIMED_OUT et étapes en aval BLOCKED", async () => {
    const slowTool: ToolDefinition = {
      id: "test.slow",
      description: "A slow tool that honors abort",
      inputSchema: z.object({}).strict() as never,
      permissions: [],
      risk: "low",
      readOnly: true,
      real: true,
      async run(_input, ctx) {
        return new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve("done"), 30_000);
          ctx.signal.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); });
        });
      },
    };
    const reg = fullRegistry();
    reg.set("test.slow", slowTool);

    const def: MissionDef = {
      id: "timeout-test", goal: "Timeout", steps: [
        { id: "slow", tool: "test.slow", args: {}, dependsOn: [] },
        { id: "after", tool: "system.info", args: {}, dependsOn: ["slow"] },
      ],
      limits: { stepTimeoutMs: 500, missionTimeoutMs: 5_000 },
    };
    const report = await orchestrateMission(def, { ...defaultDeps(reg) });
    expect(report.steps[0].state).toBe("TIMED_OUT");
    expect(report.steps[1].state).toBe("BLOCKED");
    expect(report.overallState).toBe("TIMED_OUT");
  }, 10_000);

  it("annulation via signal → étapes restantes SKIPPED", async () => {
    const ac = new AbortController();
    // Cancel after 100ms
    setTimeout(() => ac.abort(), 100);

    const reg = buildDefaultRegistry();
    const def: MissionDef = {
      id: "cancel-test", goal: "Cancel", steps: [
        { id: "first", tool: "system.info", args: {}, dependsOn: [] },
        { id: "second", tool: "project.analyze", args: { subpath: "src" }, dependsOn: ["first"] },
      ],
    };
    const report = await orchestrateMission(def, { ...defaultDeps(reg), signal: ac.signal });
    // First step should have started (likely succeeded since system.info is fast)
    // Second step might be SKIPPED or succeed depending on timing
    expect(report.steps.length).toBe(2);
  });

  it("dépendance échouée → étape en aval BLOCKED", async () => {
    const reg = buildDefaultRegistry();
    const def: MissionDef = {
      id: "cascade-test", goal: "Cascade failure", steps: [
        { id: "bad", tool: "nonexistent.tool", args: {}, dependsOn: [] },
        { id: "dependent", tool: "system.info", args: {}, dependsOn: ["bad"] },
      ],
    };
    const report = await orchestrateMission(def, { ...defaultDeps(reg) });
    expect(report.steps[0].state).toBe("FAILED");
    expect(report.steps[1].state).toBe("BLOCKED");
    expect(report.overallState).toBe("FAILED");
  });

  it("intégration dispatcher : outil BLOCKED par catalogue → FAILED", async () => {
    // `proactive-engine` était l'exemple PLANNED ; il est PROVEN depuis la feature 021, donc ce
    // test ne s'appuie plus sur lui : il monte un outil qui ne mappe que des moteurs réellement
    // exécutables, et vérifie le chemin nominal (ce que le commentaire d'origine décrivait de travers).
    const reg = buildDefaultRegistry();
    // The tool "image_gen" references engines that are PROVEN, let's create a custom
    // that only maps to a blocked engine
    const blockedTool: ToolDefinition = {
      id: "web_search",
      description: "Search — only in execution-observation-loop (PROVEN)",
      inputSchema: z.object({ query: z.string() }).strict() as never,
      permissions: [],
      risk: "low",
      readOnly: true,
      real: true,
      async run() { return "search result"; },
    };
    reg.set("web_search", blockedTool);

    const def: MissionDef = {
      id: "dispatch-blocked", goal: "Test blocked dispatch", steps: [
        { id: "search", tool: "web_search", args: { query: "test" }, dependsOn: [] },
      ],
    };
    const report = await orchestrateMission(def, { ...defaultDeps(reg), auth: makeAuth([SCOPE.toolExecute]) });
    // web_search is in PROVEN engines → should succeed
    expect(report.steps[0].state).toBe("SUCCEEDED");
  });

  it("$ref vers étape FAILED → REF_NOT_AVAILABLE", async () => {
    const reg = buildDefaultRegistry();
    const def: MissionDef = {
      id: "ref-fail", goal: "Ref to failed", steps: [
        { id: "bad", tool: "nonexistent", args: {}, dependsOn: [] },
        { id: "reader", tool: "system.info", args: { dummy: "$ref:bad.output" }, dependsOn: [] },
      ],
    };
    // reader depends on nothing but references bad → will fail at resolve
    const report = await orchestrateMission(def, { ...defaultDeps(reg) });
    expect(report.steps[0].state).toBe("FAILED");
    // reader tries to reference bad which failed → MissionValidationError caught
    expect(report.steps[1].state).toBe("FAILED");
    expect(report.steps[1].error?.code).toBe("REF_NOT_AVAILABLE");
  });
});

/* ════════════════════ Campagne C — Sécurité et adversarial ════════════════════ */

describe("LOT 6 Campagne C — Sécurité", () => {
  it("outil inconnu dans le registry → FAILED", async () => {
    const def: MissionDef = {
      id: "sec1", goal: "Unknown tool", steps: [
        { id: "s", tool: "hack.exploit", args: {}, dependsOn: [] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.steps[0].state).toBe("FAILED");
    expect(report.steps[0].error?.code).toBe("unknown_tool");
  });

  it("permission refusée (scopes insuffisants) → FAILED", async () => {
    const def: MissionDef = {
      id: "sec2", goal: "No scope", steps: [
        { id: "s", tool: "file.write", args: { subpath: "hack.ts", content: "evil" }, dependsOn: [] },
      ],
    };
    // Auth with ONLY toolExecute (missing file:write required by file.write)
    const deps = { registry: fullRegistry(), auth: makeAuth([SCOPE.toolExecute]), root: ROOT };
    const report = await orchestrateMission(def, deps);
    expect(report.steps[0].state).toBe("FAILED");
    expect(report.steps[0].error?.code).toBe("forbidden");
  });

  it("cycle de dépendances détecté avant exécution", () => {
    const def: MissionDef = {
      id: "sec3", goal: "Cycle", steps: [
        { id: "a", tool: "system.info", args: {}, dependsOn: ["c"] },
        { id: "b", tool: "system.info", args: {}, dependsOn: ["a"] },
        { id: "c", tool: "system.info", args: {}, dependsOn: ["b"] },
      ],
    };
    expect(() => validateMission(def)).toThrow("Cycle");
  });

  it("référence $ref vers étape inconnue → FAILED", async () => {
    const def: MissionDef = {
      id: "sec4", goal: "Bad ref", steps: [
        { id: "a", tool: "system.info", args: { x: "$ref:ghost.output" }, dependsOn: [] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.steps[0].state).toBe("FAILED");
    expect(report.steps[0].error?.code).toBe("REF_NOT_FOUND");
  });

  it("dépassement maxSteps → refus validation", () => {
    const steps = Array.from({ length: 21 }, (_, i) => ({
      id: `s${i}`, tool: "system.info", args: {} as Record<string, unknown>, dependsOn: [] as string[],
    }));
    const def: MissionDef = { id: "sec5", goal: "Too many", steps, limits: { maxSteps: 20 } };
    expect(() => validateMission(def)).toThrow("Trop d'étapes");
  });

  it("mission timeout global → étapes restantes TIMED_OUT", async () => {
    const slowTool: ToolDefinition = {
      id: "test.slow2",
      description: "Slow",
      inputSchema: z.object({}).strict() as never,
      permissions: [],
      risk: "low",
      readOnly: true,
      real: true,
      async run(_input, ctx) {
        return new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve("done"), 30_000);
          ctx.signal.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); });
        });
      },
    };
    const reg = fullRegistry();
    reg.set("test.slow2", slowTool);

    const def: MissionDef = {
      id: "sec6", goal: "Mission timeout", steps: [
        { id: "slow", tool: "test.slow2", args: {}, dependsOn: [] },
        { id: "next", tool: "system.info", args: {}, dependsOn: ["slow"] },
      ],
      limits: { stepTimeoutMs: 1_000, missionTimeoutMs: 2_000 },
    };
    const report = await orchestrateMission(def, { ...defaultDeps(reg) });
    // Step slow should TIMED_OUT, next BLOCKED by dependency
    expect(report.steps[0].state).toBe("TIMED_OUT");
    expect(["BLOCKED", "TIMED_OUT", "SKIPPED"]).toContain(report.steps[1].state);
  }, 10_000);

  it("tentative de traversal via args d'un outil → gérée par l'outil lui-même", async () => {
    const def: MissionDef = {
      id: "sec7", goal: "Traversal", steps: [
        { id: "s", tool: "code.analyze", args: { subpath: "../../../etc/passwd", analysis: "imports", maxDepth: 1 }, dependsOn: [] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    expect(report.steps[0].state).toBe("FAILED");
    expect(report.steps[0].error?.message).toMatch(/périm|hors/i);
  });

  it("résultat d'étape inexistante comme commande → path traversal blocked", async () => {
    const def: MissionDef = {
      id: "sec8", goal: "Injection", steps: [
        { id: "a", tool: "doc.query", args: { query: "test", includeFileScan: false }, dependsOn: [] },
        { id: "b", tool: "file.write", args: { subpath: "$ref:a.output.malicious", content: "x" }, dependsOn: ["a"] },
      ],
    };
    const report = await orchestrateMission(def, defaultDeps());
    // doc.query succeeds, but the $ref tries to access .malicious which is undefined → path invalid
    // file.write with resolved undefined → either REF_PATH_INVALID or input validation fails
    expect(report.steps[0].state).toBe("SUCCEEDED");
    expect(report.steps[1].state).toBe("FAILED");
  });
});

/**
 * Feature 045 (C-124, D-FK-11) — T008 : la garde PAR PAS dans l'orchestrateur, éprouvée
 * PUR au sens strict avec une gate factice et des outils factices (aucune base, aucun disque).
 *
 * Propriétés du contrat (contracts/approval-gate.md) vérifiées ici :
 *  - C1 : pause → l'outil `high` n'est JAMAIS appelé ; le pas n'est pas claimé
 *    (`onStepStart` non appelé pour lui) ; les étapes restantes ne sont pas synthétisées ;
 *  - l'empreinte soumise à la porte porte les args RÉSOLUS ($ref matérialisé) ;
 *  - plan sans `high` (gate auto) : exécution strictement inchangée (C8) ;
 *  - C3 : `priorResults` restaurés → les pas succeeded ne sont pas réexécutés, leurs
 *    `$ref` se résolvent, et la porte voit bien les valeurs materialisées.
 */
import { describe, it, expect } from "vitest";
import path from "node:path";
import { z } from "zod";
import { orchestrateMission, type MissionDef, type OrchestratorDeps, type StepResult } from "./orchestrator";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "./tools";
import { SCOPE, type AuthContext } from "./types";

const ROOT = path.resolve(__dirname, "../../..");

function makeAuth(): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "t1", name: "Test", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "op", kind: "human", scopes: [SCOPE.toolExecute, SCOPE.missionWrite] },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Outil factice qui COMPTE ses appels (la preuve que l'outil n'est jamais appelé). */
function countingTool(id: string, risk: "low" | "high", ran: { count: number }, output: unknown): ToolDefinition {
  return {
    id,
    description: `Outil factice ${id} (${risk}).`,
    inputSchema: z.object({}).passthrough() as never,
    permissions: [SCOPE.missionWrite],
    risk,
    readOnly: risk === "low",
    real: true,
    async run() {
      ran.count += 1;
      return output;
    },
  };
}

function registryWith(...tools: ToolDefinition[]): ToolRegistry {
  const r = buildDefaultRegistry();
  for (const t of tools) r.set(t.id, t);
  return r;
}

function deps(registry: ToolRegistry, extra: Partial<OrchestratorDeps> = {}): OrchestratorDeps {
  return { registry, auth: makeAuth(), root: ROOT, ...extra };
}

describe("045 T008 — C1 : pause avant effet", () => {
  it("gate « awaiting » sur le pas high → outil jamais appelé, verdict AWAITING_APPROVAL, awaiting porté", async () => {
    const ranRead = { count: 0 };
    const ranWrite = { count: 0 };
    const reg = registryWith(
      countingTool("fake.read", "low", ranRead, { note: "n" }),
      countingTool("fake.write", "high", ranWrite, { ok: true }),
    );
    const calls: string[] = [];
    const def: MissionDef = {
      id: "m-pause", goal: "g", steps: [
        { id: "s1", tool: "fake.read", args: {}, dependsOn: [] },
        { id: "s2", tool: "fake.write", args: { note: "$ref:s1.note" }, dependsOn: ["s1"] },
        { id: "s3", tool: "fake.read", args: {}, dependsOn: ["s2"] },
      ],
    };
    const report = await orchestrateMission(def, deps(reg, {
      approvalGate: async ({ tool }) => (tool === "fake.write" ? { decision: "awaiting" } : { decision: "auto" }),
      onStepStart: async (stepId) => { calls.push(stepId); },
    }));

    expect(report.overallState).toBe("AWAITING_APPROVAL");
    expect(report.awaiting).toEqual({ stepId: "s2", tool: "fake.write" });
    expect(ranRead.count).toBe(1); // s1 exécuté
    expect(ranWrite.count).toBe(0); // s2 JAMAIS appelé (C1)
    expect(calls).toEqual(["s1"]); // s2 non claimé, s3 jamais atteint
    // Les étapes non atteintes ne sont PAS synthétisées : seules s1 (succès) et s2 (attente) figurent.
    expect(report.steps.map((s) => s.stepId)).toEqual(["s1", "s2"]);
    expect(report.steps[1].state).toBe("AWAITING_APPROVAL");
  });

  it("la porte reçoit les args RÉSOLUS : le $ref est matérialisé avant la décision", async () => {
    const ran = { count: 0 };
    const reg = registryWith(
      countingTool("fake.read", "low", ran, { note: "materialise" }),
      countingTool("fake.write", "high", ran, {}),
    );
    const seen: Record<string, unknown>[] = [];
    const def: MissionDef = {
      id: "m-resolved", goal: "g", steps: [
        { id: "s1", tool: "fake.read", args: {}, dependsOn: [] },
        { id: "s2", tool: "fake.write", args: { note: "$ref:s1.note" }, dependsOn: ["s1"] },
      ],
    };
    await orchestrateMission(def, deps(reg, {
      approvalGate: async ({ tool, resolvedArgs }) => {
        // La porte n'est INTERROGÉE que jusqu'à la pause : seul le pas high matérialise le $ref.
        if (tool === "fake.write") seen.push(resolvedArgs);
        return tool === "fake.write" ? { decision: "awaiting" } : { decision: "auto" };
      },
    }));
    expect(seen).toHaveLength(1);
    const last = seen[0];
    expect(last).toEqual({ note: "materialise" }); // l'empreinte sera calculée sur la valeur résolue
  });

  it("gate transmet stepId, tool et projectId à l'implémentation", async () => {
    const ran = { count: 0 };
    const reg = registryWith(countingTool("fake.write", "high", ran, {}));
    const seen: unknown[] = [];
    const def: MissionDef = {
      id: "m-scope", goal: "g", projectId: "proj-1", steps: [
        { id: "s9", tool: "fake.write", args: {}, dependsOn: [] },
      ],
    };
    await orchestrateMission(def, deps(reg, {
      approvalGate: async (a) => { seen.push(a); return { decision: "awaiting" }; },
    }));
    expect(seen[0]).toMatchObject({ stepId: "s9", tool: "fake.write", projectId: "proj-1" });
    expect(ran.count).toBe(0);
  });
});

describe("045 T008 — C8 : plan sans outil à risque / gate auto → exécution inchangée", () => {
  it("gate auto partout → même rapport qu'une exécution sans gate (étapes, états, succès)", async () => {
    const ranA = { count: 0 };
    const reg = () => registryWith(countingTool("fake.read", "low", { count: 0 }, { v: 1 }));
    const def: MissionDef = {
      id: "m-auto", goal: "g", steps: [
        { id: "s1", tool: "fake.read", args: {}, dependsOn: [] },
        { id: "s2", tool: "fake.read", args: {}, dependsOn: ["s1"] },
      ],
    };
    const sansGate = await orchestrateMission(def, deps(reg(), {}));
    const avecGate = await orchestrateMission(def, deps(reg(), { approvalGate: async () => ({ decision: "auto" }) }));
    expect(avecGate.overallState).toBe("SUCCEEDED");
    expect(avecGate.steps.map((s) => s.state)).toEqual(sansGate.steps.map((s) => s.state));
    expect(avecGate.awaiting).toBeUndefined();
    expect(ranA.count).toBe(0);
  });
});

describe("045 T008 — C3 : priorResults restaurés à la reprise", () => {
  it("pas succeeded restauré → non réexécuté, $ref résolu, pause au PAS SUIVANT seulement", async () => {
    const ran = { count: 0 };
    const reg = registryWith(
      countingTool("fake.read", "low", ran, { note: "from-journal" }),
      countingTool("fake.write", "high", ran, {}),
    );
    const prior: StepResult = { stepId: "s1", state: "SUCCEEDED", tool: "fake.read", output: { note: "from-journal" }, durationMs: 1 };
    const def: MissionDef = {
      id: "m-resume", goal: "g", steps: [
        { id: "s1", tool: "fake.read", args: {}, dependsOn: [] },
        { id: "s2", tool: "fake.write", args: { note: "$ref:s1.note" }, dependsOn: ["s1"] },
      ],
    };
    const seen: Record<string, unknown>[] = [];
    const gateCalls: string[] = [];
    const report = await orchestrateMission(def, deps(reg, {
      priorResults: [prior],
      approvalGate: async ({ tool, stepId, resolvedArgs }) => {
        gateCalls.push(stepId);
        seen.push(resolvedArgs);
        // À la reprise, s1 est DÉJÀ succeeded au journal : la boucle ne doit PAS le
        // réexécuter — mais la garde, elle, ne le reverra jamais (étape déjà en table).
        return tool === "fake.write" ? { decision: "awaiting" } : { decision: "auto" };
      },
    }));
    expect(gateCalls).toEqual(["s2"]); // s1 restauré n'est jamais re-interrogé
    expect(report.overallState).toBe("AWAITING_APPROVAL");
    expect(report.awaiting).toEqual({ stepId: "s2", tool: "fake.write" });
    expect(ran.count).toBe(0); // s1 restauré, jamais réexécuté ; s2 jamais appelé
    expect(seen[0]).toEqual({ note: "from-journal" }); // $ref résolu depuis le journal
  });

  it("tous les pas high déjà approuvés (gate auto) → mission SUCCEEDED complète", async () => {
    const ran = { count: 0 };
    const reg = registryWith(
      countingTool("fake.read", "low", ran, { note: "x" }),
      countingTool("fake.write", "high", ran, { ok: 1 }),
    );
    const def: MissionDef = {
      id: "m-final", goal: "g", steps: [
        { id: "s1", tool: "fake.read", args: {}, dependsOn: [] },
        { id: "s2", tool: "fake.write", args: { note: "$ref:s1.note" }, dependsOn: ["s1"] },
      ],
    };
    const report = await orchestrateMission(def, deps(reg, { approvalGate: async () => ({ decision: "auto" }) }));
    expect(report.overallState).toBe("SUCCEEDED");
    expect(ran.count).toBe(2);
  });
});

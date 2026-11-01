/**
 * Feature 010 (#02) — couche fidèle `decision-service.ts` (T011) + fidélité SC-002 (T012).
 *
 * Offline : InMemoryMissionStore + InMemoryApprovalStore + outils dédiés. Pour CHAQUE
 * scénario on compare l'`outcome` EXPLIQUÉ (`explainToolDecision`) à l'`outcome` RÉELLEMENT
 * OBSERVÉ de `executeMission`. Aucune divergence tolérée : c'est la preuve que l'explication
 * ne dérive jamais de la garde (mêmes primitives ré-appelées).
 *
 * Correspondance admise : allowed ↔ atteinte du dispatch (completed/failed),
 * blocked_awaiting_approval ↔ awaiting_approval, denied ↔ throw pré-dispatch.
 */
import { describe, it, expect, afterAll } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { createMission } from "@/lib/kernel/operator";
import { executeMission } from "@/lib/kernel/execution";
import { explainToolDecision } from "@/lib/kernel/decision-service";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "@/lib/kernel/tools";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

const CORR = "corr-decision-svc";

function auth(scopes: string[] = [SCOPE.toolExecute]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function registryWith(extra: ToolDefinition[]): ToolRegistry {
  const r = buildDefaultRegistry();
  for (const t of extra) r.set(t.id, t);
  return r;
}

const HIGH_ARGS = { subpath: "out/x.txt" };

function highWriteTool(ran: { count: number }): ToolDefinition {
  return {
    id: "test.write",
    description: "Écriture de test à risque élevé.",
    inputSchema: { safeParse: () => ({ success: true, data: HIGH_ARGS }) } as never,
    permissions: [],
    risk: "high",
    readOnly: false,
    real: true,
    async run() {
      ran.count += 1;
      return { wrote: "out/x.txt" };
    },
  };
}

function mediumTool(ran: { count: number }): ToolDefinition {
  return {
    id: "test.read",
    description: "Lecture de test (medium).",
    inputSchema: { safeParse: () => ({ success: true, data: {} }) } as never,
    permissions: [],
    risk: "medium",
    readOnly: true,
    real: true,
    async run() {
      ran.count += 1;
      return { ok: true };
    },
  };
}

/** Issue réellement observée d'une exécution : throw = déni pré-dispatch ; sinon l'état retourné. */
async function observedOutcome(deps: Parameters<typeof executeMission>[0]): Promise<string> {
  try {
    const res = await executeMission(deps);
    return res.outcome;
  } catch {
    return "throw";
  }
}

describe("explainToolDecision · cas unitaires (T011)", () => {
  it("system.info (low) → allowed", async () => {
    const a = auth();
    const t = await explainToolDecision({ registry: registryWith([]), auth: a, tool: "system.info", correlationId: CORR });
    expect(t.outcome).toBe("allowed");
    expect(t.factors.find((f) => f.code === "risk_tier")?.status).toBe("pass");
  });

  it("test.read (medium) → allowed", async () => {
    const a = auth();
    const ran = { count: 0 };
    const t = await explainToolDecision({ registry: registryWith([mediumTool(ran)]), auth: a, tool: "test.read", correlationId: CORR });
    expect(t.outcome).toBe("allowed");
  });

  it("test.write (high) sans approbation → blocked_awaiting_approval", async () => {
    const a = auth();
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const m = await createMission(store, a, CORR, { request: "x" });
    const t = await explainToolDecision({
      registry: registryWith([highWriteTool(ran)]),
      auth: a,
      tool: "test.write",
      correlationId: CORR,
      missionId: m.id,
      args: HIGH_ARGS,
      approvals,
    });
    expect(t.outcome).toBe("blocked_awaiting_approval");
    expect(t.factors.find((f) => f.code === "approval")?.status).toBe("fail");
  });

  it("principal sans tool:execute sur un outil catalogue → denied + scopesMissing", async () => {
    const a = auth([]); // aucun scope
    const t = await explainToolDecision({ registry: registryWith([]), auth: a, tool: "system.info", correlationId: CORR });
    expect(t.outcome).toBe("denied");
    const scope = t.factors.find((f) => f.code === "scope");
    expect(scope?.status).toBe("fail");
    expect(scope?.detail?.scopesMissing).toContain(SCOPE.toolExecute);
  });

  it("outil inconnu du registre → denied", async () => {
    const a = auth();
    const t = await explainToolDecision({ registry: registryWith([]), auth: a, tool: "outil.fantome", correlationId: CORR });
    expect(t.outcome).toBe("denied");
    expect(t.factors.find((f) => f.code === "engine_resolution")?.status).toBe("fail");
  });
});

describe("Fidélité SC-002 · issue expliquée ↔ outcome réel de executeMission (T012)", () => {
  it("low : allowed ↔ completed", async () => {
    const a = auth();
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const m = await createMission(store, a, CORR, { request: "x" });
    const trace = await explainToolDecision({ registry: registryWith([]), auth: a, tool: "system.info", correlationId: CORR });
    const exec = await observedOutcome({ store, registry: registryWith([]), auth: a, correlationId: CORR, missionId: m.id, input: { tool: "system.info" }, root: TMP_ROOT, approvals });
    expect(trace.outcome).toBe("allowed");
    expect(exec).toBe("completed");
  });

  it("medium : allowed ↔ completed", async () => {
    const a = auth();
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const reg = registryWith([mediumTool(ran)]);
    const m = await createMission(store, a, CORR, { request: "x" });
    const trace = await explainToolDecision({ registry: reg, auth: a, tool: "test.read", correlationId: CORR });
    const exec = await observedOutcome({ store, registry: reg, auth: a, correlationId: CORR, missionId: m.id, input: { tool: "test.read" }, root: TMP_ROOT, approvals });
    expect(trace.outcome).toBe("allowed");
    expect(exec).toBe("completed");
  });

  it("high sans approbation : blocked ↔ awaiting_approval", async () => {
    const a = auth();
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const reg = registryWith([highWriteTool(ran)]);
    const m = await createMission(store, a, CORR, { request: "x" });
    const trace = await explainToolDecision({ registry: reg, auth: a, tool: "test.write", correlationId: CORR, missionId: m.id, args: HIGH_ARGS, approvals });
    const exec = await observedOutcome({ store, registry: reg, auth: a, correlationId: CORR, missionId: m.id, input: { tool: "test.write", args: HIGH_ARGS }, root: TMP_ROOT, approvals });
    expect(trace.outcome).toBe("blocked_awaiting_approval");
    expect(exec).toBe("awaiting_approval");
    expect(ran.count).toBe(0);
  });

  it("high après approbation : allowed ↔ completed (reprise)", async () => {
    const a = auth();
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const reg = registryWith([highWriteTool(ran)]);
    const m = await createMission(store, a, CORR, { request: "x" });
    // Blocage initial réel → demande pending en base.
    await executeMission({ store, registry: reg, auth: a, correlationId: CORR, missionId: m.id, input: { tool: "test.write", args: HIGH_ARGS }, root: TMP_ROOT, approvals });
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "approve", decidedBy: "pA", now: new Date() });
    // Expliquer APRÈS approbation → approved.
    const trace = await explainToolDecision({ registry: reg, auth: a, tool: "test.write", correlationId: CORR, missionId: m.id, args: HIGH_ARGS, approvals });
    expect(trace.outcome).toBe("allowed");
    expect(trace.factors.find((f) => f.code === "approval")?.status).toBe("pass");
    // Reprise réelle de la mission → completed (l'outil est invoqué une fois).
    const exec = await observedOutcome({ store, registry: reg, auth: a, correlationId: CORR, missionId: m.id, input: { tool: "test.write", args: HIGH_ARGS }, root: TMP_ROOT, approvals });
    expect(exec).toBe("completed");
    expect(ran.count).toBe(1);
  });

  it("scope manquant : denied ↔ throw pré-dispatch", async () => {
    const a = auth([]); // aucun scope → tool:execute manquant
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const reg = registryWith([mediumTool(ran)]);
    const m = await createMission(store, a, CORR, { request: "x" });
    const trace = await explainToolDecision({ registry: reg, auth: a, tool: "test.read", correlationId: CORR });
    const exec = await observedOutcome({ store, registry: reg, auth: a, correlationId: CORR, missionId: m.id, input: { tool: "test.read" }, root: TMP_ROOT, approvals });
    expect(trace.outcome).toBe("denied");
    expect(exec).toBe("throw");
    expect(ran.count).toBe(0);
  });

  it("outil inconnu : denied ↔ throw", async () => {
    const a = auth();
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const m = await createMission(store, a, CORR, { request: "x" });
    const trace = await explainToolDecision({ registry: registryWith([]), auth: a, tool: "outil.fantome", correlationId: CORR });
    const exec = await observedOutcome({ store, registry: registryWith([]), auth: a, correlationId: CORR, missionId: m.id, input: { tool: "outil.fantome" }, root: TMP_ROOT, approvals });
    expect(trace.outcome).toBe("denied");
    expect(exec).toBe("throw");
  });
});

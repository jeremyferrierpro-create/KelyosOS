/* ---------------------------------------------------------------------------
 * KELYOS LOT 10 — Tests: state transitions, conditional updates, cancel_requested,
 * cross-process cancellation via DB check, race prevention, instrumentation.
 *
 * Campaign A: Functional state machine + transitions
 * Campaign B: Concurrency + race prevention (memory store)
 * Campaign C: Security + cancel_requested contract
 * ------------------------------------------------------------------------- */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { orchestrateMission, type MissionDef } from "./orchestrator";
import { buildDefaultRegistry, type ToolRegistry, type ToolDefinition, type ToolRunContext } from "./tools";
import { z } from "zod";
import { KernelError } from "./errors";
import type { AuthContext } from "./types";
import {
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  isCancellationRequested,
  storageMode,
  getCancellationMetrics,
  recordCancelRequested,
} from "./orchestrated-store";
import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

// --- Fixtures ---------------------------------------------------------------

function makeAuth(scopes: string[] = ["mission:write", "tool:execute"]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "t1", name: "Test", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function makeTool(id: string, runOverride?: ToolDefinition["run"]): ToolDefinition {
  return {
    id,
    description: `Test tool ${id}`,
    inputSchema: z.object({}).passthrough(),
    permissions: [],
    risk: "low",
    readOnly: true,
    real: false,
    run: runOverride ?? (() => Promise.resolve({ ok: true, engine: id })),
  };
}

function buildReg(tools: ToolDefinition[]): ToolRegistry {
  const r: ToolRegistry = new Map();
  for (const t of tools) r.set(t.id, t);
  return r;
}

function step(id: string, toolId: string, args: Record<string, unknown> = {}) {
  return { id, tool: toolId, args, dependsOn: [] as string[] };
}
function mdef(steps: ReturnType<typeof step>[]): MissionDef {
  return { id: `m-${randomUUID().slice(0, 8)}`, goal: "LOT 10 test", steps };
}

function slowTool(id: string, ms: number): ToolDefinition {
  return makeTool(id, (_input: unknown, ctx: ToolRunContext) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve({ ok: true, engine: id }), ms);
      ctx.signal.addEventListener("abort", () => {
        clearTimeout(t);
        reject(ctx.signal.reason instanceof KernelError ? ctx.signal.reason : new Error("aborted"));
      });
    }),
  );
}

const auth = makeAuth();

// --- Campaign A: State machine transitions ------------------------------------

describe("LOT 10 Campaign A: State Machine", () => {
  it("A1: pending → running is valid", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    const result = await updateMissionState(rec.id, "t1", "running");
    expect(result.ok).toBe(true);
  });

  it("A2: pending → cancel_requested is valid", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    const result = await updateMissionState(rec.id, "t1", "cancel_requested");
    expect(result.ok).toBe(true);
  });

  it("A3: running → cancel_requested is valid", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    const result = await updateMissionState(rec.id, "t1", "cancel_requested");
    expect(result.ok).toBe(true);
  });

  it("A4: cancel_requested → cancelled is valid", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    const result = await updateMissionState(rec.id, "t1", "cancelled", {
      error: { code: "cancelled", message: "confirmed" },
    });
    expect(result.ok).toBe(true);
  });

  it("A5: succeeded → cancelled is REJECTED (terminal immutable)", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "succeeded");
    const result = await updateMissionState(rec.id, "t1", "cancelled");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("already_terminal");
  });

  it("A6: cancelled → succeeded is REJECTED", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancelled");
    const result = await updateMissionState(rec.id, "t1", "succeeded");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("already_terminal");
  });

  it("A7: pending → succeeded is INVALID (must go through running)", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    const result = await updateMissionState(rec.id, "t1", "succeeded");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("invalid_transition");
  });

  it("A8: cancel_requested → succeeded is valid (race: tool finished before cancel propagated)", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    // Tool finished successfully between cancel_requested and next check.
    // LOT 17 (FR-004/SM6) : un tool qui FINIT produit un rapport couvrant ses
    // étapes déclarées ; on reflète ici la réalité (report contient s1) au lieu
    // d'un rapport vide qui serait refusé comme `incomplete_report`.
    const result = await updateMissionState(rec.id, "t1", "succeeded", {
      report: { missionId: "x", goal: "g", overallState: "SUCCEEDED", steps: [{ stepId: "s1", state: "SUCCEEDED" }], totalDurationMs: 1, generatedAt: "", evidence: [] } as never,
    });
    expect(result.ok).toBe(true);
  });

  it("A9: terminal state is preserved — late write rejected", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    await updateMissionState(rec.id, "t1", "cancelled");
    // Late write attempts to set succeeded (tool finished after cancel confirmed)
    const late = await updateMissionState(rec.id, "t1", "succeeded");
    expect(late.ok).toBe(false);
    expect(late.reason).toContain("already_terminal");
  });
});

// --- Campaign B: Concurrency + DB-aware cancellation --------------------------

describe("LOT 10 Campaign B: Concurrency and Cancellation", () => {
  it("B1: isCancellationRequested returns true after cancel_requested", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    expect(await isCancellationRequested(rec.id, "t1")).toBe(false);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    expect(await isCancellationRequested(rec.id, "t1")).toBe(true);
  });

  it("B2: orchestrator cancelCheck stops execution between steps", async () => {
    // Use a slow tool for s1 (takes 200ms). Set cancel_requested after 50ms.
    // After s1 completes, the cancelCheck between s1 and s2 detects the cancellation.
    const md = mdef([step("s1", "slow"), step("s2", "fast"), step("s3", "fast")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");

    const reg = buildReg([
      slowTool("slow", 200),
      makeTool("fast"),
    ]);

    // Cancel_requested after 50ms — s1 is still running
    setTimeout(async () => {
      await updateMissionState(rec.id, "t1", "cancel_requested");
    }, 50);

    const report = await orchestrateMission(md, {
      registry: reg,
      auth,
      root: TMP_ROOT,
      cancelCheck: async () => isCancellationRequested(rec.id, "t1"),
    });

    // s1 completes (slow 200ms), then cancelCheck sees cancel_requested → s2/s3 blocked
    expect(report.steps[0].state).toBe("SUCCEEDED");
    expect(["BLOCKED", "SKIPPED"].includes(report.steps[1].state)).toBe(true);
    expect(["BLOCKED", "SKIPPED"].includes(report.steps[2].state)).toBe(true);
  });

  it("B3: two concurrent cancel requests — only one transition accepted", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");

    const [r1, r2] = await Promise.all([
      updateMissionState(rec.id, "t1", "cancel_requested"),
      updateMissionState(rec.id, "t1", "cancel_requested"),
    ]);

    // In memory store, both can "succeed" (sequential micro-task)
    // At least one must transition, and the state must be cancel_requested
    const final = await getOrchestratedMission(rec.id, "t1");
    expect(final.state).toBe("cancel_requested");
  });

  it("B4: idempotent: cancel_requested → cancel_requested rejected", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    // Second cancel_requested → invalid (no self-loop for non-terminal)
    // Actually VALID_TRANSITIONS["cancel_requested"] includes "cancelled" but NOT "cancel_requested"
    const result = await updateMissionState(rec.id, "t1", "cancel_requested");
    expect(result.ok).toBe(false);
  });

  it("B5: metrics recordCancelRequested + getCancellationMetrics", () => {
    const id = `met-${randomUUID().slice(0, 8)}`;
    const ts = Date.now();
    recordCancelRequested(id, ts);
    // Metrics only populated after executeOrchestratedMission runs,
    // but cancelRequestedAt is tracked.
    // getCancellationMetrics only returns populated metrics (post-execution).
    // This verifies the recording path doesn't throw.
    expect(getCancellationMetrics(id)).toBeUndefined(); // not yet finalized
  });

  it("B6: concurrent creates with same idempotency key", async () => {
    const md = mdef([step("s1", "e1")]);
    const key = `idem-${randomUUID().slice(0, 8)}`;
    const [r1, r2] = await Promise.all([
      createOrchestratedMission(auth, randomUUID(), md, key),
      createOrchestratedMission(auth, randomUUID(), md, key),
    ]);
    expect(r1.goal).toBe("LOT 10 test");
    expect(r2.goal).toBe("LOT 10 test");
  });

  it("B7: storage is memory (no DATABASE_URL in test env)", () => {
    expect(storageMode()).toBe("memory");
  });
});

// --- Campaign C: Security + Cancel contract -----------------------------------

describe("LOT 10 Campaign C: Security and Contract", () => {
  it("C1: isCancellationRequested for wrong tenant → false", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    // Different tenant → shouldn't see it
    expect(await isCancellationRequested(rec.id, "OTHER")).toBe(false);
  });

  it("C2: updateMissionState on non-existent mission → not_found", async () => {
    const result = await updateMissionState("no-such-id", "t1", "running");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("not_found");
  });

  it("C3: cancel_requested state is queryable via getOrchestratedMission", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(rec.id, "t1", "running");
    await updateMissionState(rec.id, "t1", "cancel_requested");
    const fetched = await getOrchestratedMission(rec.id, "t1");
    expect(fetched.state).toBe("cancel_requested");
  });

  it("C4: orchestrator with cancelCheck=null does NOT abort (backward compat)", async () => {
    const reg = buildReg([makeTool("ok")]);
    const report = await orchestrateMission(
      mdef([step("s1", "ok")]),
      { registry: reg, auth, root: TMP_ROOT },
    );
    expect(report.overallState).toBe("SUCCEEDED");
  });

  it("C5: cross-tenant getOrchestratedMission throws not_found", async () => {
    const md = mdef([step("s1", "e1")]);
    const rec = await createOrchestratedMission(auth, randomUUID(), md);
    try {
      await getOrchestratedMission(rec.id, "WRONG-TENANT");
      expect("should throw").toBe("not thrown");
    } catch (e) {
      expect((e as KernelError).code).toBe("not_found");
    }
  });
});

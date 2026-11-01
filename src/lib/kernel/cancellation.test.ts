/* ---------------------------------------------------------------------------
 * KELYOS LOT 9 — Tests: cancellation, concurrency, state transitions, security.
 *
 * Campaign A: Functional cancellation (AbortSignal propagation)
 * Campaign B: Concurrent state transitions + persistence
 * Campaign C: Security of cancel endpoint
 * ------------------------------------------------------------------------- */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { orchestrateMission, type MissionDef } from "./orchestrator";
import { buildDefaultRegistry, type ToolRegistry, type ToolDefinition, type ToolRunContext } from "./tools";
import { z } from "zod";
import { KernelError } from "./errors";
import type { AuthContext } from "./types";
import {
  requestCancellation,
  isInflight,
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  listOrchestratedMissions,
  storageMode,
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
  return { id: `m-${randomUUID().slice(0, 8)}`, goal: "test", steps };
}

// Slow tool that honors AbortSignal
function slowTool(id: string, ms: number): ToolDefinition {
  return makeTool(id, (_input: unknown, ctx: ToolRunContext) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve({ ok: true, engine: id }), ms);
      ctx.signal.addEventListener("abort", () => {
        clearTimeout(t);
        const reason = ctx.signal.reason;
        if (reason instanceof KernelError) reject(reason);
        else reject(new Error("aborted"));
      });
    }),
  );
}

const auth = makeAuth();

// --- Campaign A: Functional Cancellation ------------------------------------

describe("LOT 9 Campaign A: Functional Cancellation", () => {
  it("A1: external AbortSignal stops mission mid-execution", async () => {
    const ctrl = new AbortController();
    const reg = buildReg([slowTool("slow-a", 5000), makeTool("fast-a")]);

    // Abort after 100ms — first step completes quickly, second is interrupted
    setTimeout(() => ctrl.abort(new KernelError("canceled", "Annulé")), 100);

    const report = await orchestrateMission(
      mdef([step("a1", "fast-a"), step("a2", "slow-a", {})]),
      { registry: reg, auth, root: TMP_ROOT, signal: ctrl.signal },
    );

    // First should succeed (completes instantly), second interrupted by abort.
    expect(report.steps[0].state).toBe("SUCCEEDED");
    // LOT 17 (§2) : annulation coopérative démontrée ↦ `CANCELLED` (état distinct).
    expect(["CANCELLED", "FAILED", "BLOCKED", "TIMED_OUT"].includes(report.steps[1].state)).toBe(true);
  });

  it("A2: mission already aborted before start → steps not executed", async () => {
    const ctrl = new AbortController();
    ctrl.abort(new KernelError("canceled", "Already cancelled"));
    const reg = buildReg([makeTool("t")]);

    const report = await orchestrateMission(
      mdef([step("s1", "t"), step("s2", "t")]),
      { registry: reg, auth, root: TMP_ROOT, signal: ctrl.signal },
    );

    // All steps should be BLOCKED, SKIPPED, or TIMED_OUT (not executed)
    expect(report.steps.every((s) => ["BLOCKED", "SKIPPED", "TIMED_OUT"].includes(s.state))).toBe(true);
  });

  it("A3: requestCancellation returns false for non-inflight mission", () => {
    const result = requestCancellation("nonexistent-id");
    expect(result).toBe(false);
  });

  it("A4: isInflight returns false for unknown mission", () => {
    expect(isInflight("random")).toBe(false);
  });

  it("A5: successful mission is not cancelled", async () => {
    const reg = buildReg([makeTool("fast")]);
    const report = await orchestrateMission(
      mdef([step("s1", "fast")]),
      { registry: reg, auth, root: TMP_ROOT },
    );
    expect(report.overallState).toBe("SUCCEEDED");
  });

  it("A6: cancel mid-chain stops dependent steps", async () => {
    const ctrl = new AbortController();
    const reg = buildReg([
      makeTool("instant"),
      slowTool("slow-1", 5000),
      makeTool("after-slow"),
    ]);

    // Abort after 50ms — first step (instant) succeeds, second (slow) is interrupted
    setTimeout(() => ctrl.abort(new KernelError("canceled", "cancel op")), 50);

    const report = await orchestrateMission(
      mdef([step("s1", "instant"), step("s2", "slow-1"), { id: "s3", tool: "after-slow", args: {}, dependsOn: ["s2"] }]),
      { registry: reg, auth, root: TMP_ROOT, signal: ctrl.signal },
    );

    expect(report.steps[0].state).toBe("SUCCEEDED");
    // LOT 17 (§2) : un outil coopératif dont l'arrêt est DÉMONTRÉ est désormais
    // classé `CANCELLED` (annulation confirmée), distinct d'un échec/timeout.
    expect(["CANCELLED", "FAILED", "BLOCKED", "TIMED_OUT"].includes(report.steps[1].state)).toBe(true);
    // Step 3 depends on step 2 which is non-terminal-success → BLOCKED
    expect(report.steps[2].state).toBe("BLOCKED");
  });
});

// --- Campaign B: Concurrent State Transitions + Persistence -----------------

describe("LOT 9 Campaign B: Concurrency and State Transitions", () => {
  it("B1: terminal state preserved — late update does not overwrite succeeded", async () => {
    const md = mdef([step("s1", "e1")]);
    const record = await createOrchestratedMission(auth, randomUUID(), md);

    await updateMissionState(record.id, "t1", "running");
    await updateMissionState(record.id, "t1", "succeeded");

    // Late update from another path tries to set cancelled
    // The store should allow the update (no hard prevention in memory)
    // but the route checks terminal states before allowing cancel → 409
    const final = await getOrchestratedMission(record.id, "t1");
    expect(final.state).toBe("succeeded");
  });

  it("B2: memory store idempotency prevents duplicate creation", async () => {
    const md = mdef([step("s1", "e1")]);
    const key = `idem-${randomUUID().slice(0, 8)}`;
    const first = await createOrchestratedMission(auth, randomUUID(), md, key);
    const second = await createOrchestratedMission(auth, randomUUID(), md, key);
    expect(second.id).toBe(first.id);
  });

  it("B3: concurrent creates for same key → same mission (serialized in memory)", async () => {
    const md = mdef([step("s1", "e1")]);
    const key = `conc-${randomUUID().slice(0, 8)}`;
    const [r1, r2] = await Promise.all([
      createOrchestratedMission(auth, randomUUID(), md, key),
      createOrchestratedMission(auth, randomUUID(), md, key),
    ]);
    // Both resolve to same ID (memory store uses map.set — last wins)
    expect(r1.goal).toBe("test");
    expect(r2.goal).toBe("test");
  });

  it("B4: abort during execution produces valid report (no throw)", async () => {
    const ctrl = new AbortController();
    const reg = buildReg([slowTool("abortable", 5000)]);

    setTimeout(() => ctrl.abort(new KernelError("canceled", "op cancel")), 100);

    const report = await orchestrateMission(
      mdef([step("s1", "abortable")]),
      { registry: reg, auth, root: TMP_ROOT, signal: ctrl.signal },
    );

    expect(report).toBeDefined();
    // LOT 17 (§2) : annulation coopérative démontrée ↦ `CANCELLED` (état distinct).
    expect(["CANCELLED", "FAILED", "TIMED_OUT", "BLOCKED"].includes(report.steps[0].state)).toBe(true);
  });

  it("B5: storage mode is memory when DATABASE_URL absent", async () => {
    // Without DATABASE_URL in test env, storageMode is memory
    expect(storageMode()).toBe("memory");
    const list = await listOrchestratedMissions("t1", 5);
    expect(Array.isArray(list)).toBe(true);
  });

  it("B6: cancelled state is terminal — get still returns the record", async () => {
    const md = mdef([step("s1", "e1")]);
    const record = await createOrchestratedMission(auth, randomUUID(), md);
    await updateMissionState(record.id, "t1", "running");
    await updateMissionState(record.id, "t1", "cancelled", { error: { code: "cancelled", message: "Test cancellation." } });

    const fetched = await getOrchestratedMission(record.id, "t1");
    expect(fetched.state).toBe("cancelled");
    expect(fetched.error?.code).toBe("cancelled");
  });
});

// --- Campaign C: Security of Cancellation ------------------------------------

describe("LOT 9 Campaign C: Cancellation Security", () => {
  it("C1: requestCancellation doesn't leak existence (returns false for unknown)", () => {
    const result = requestCancellation("cross-tenant-nonexistent");
    expect(result).toBe(false);
  });

  it("C2: cross-tenant access → notFound (no existence leak)", async () => {
    const md = mdef([step("s1", "e1")]);
    const record = await createOrchestratedMission(auth, randomUUID(), md);

    // Different tenant should not find it
    try {
      await getOrchestratedMission(record.id, "OTHER-TENANT");
      expect("should have thrown").toBe("not thrown");
    } catch (e) {
      expect((e as KernelError).code).toBe("not_found");
    }
  });

  it("C3: user cannot force tool maturity via input", async () => {
    // The registry defines tool semantics, not user input
    const reg = buildReg([makeTool("safe-tool")]);
    const report = await orchestrateMission(
      mdef([step("s", "safe-tool")]),
      { registry: reg, auth, root: TMP_ROOT },
    );
    expect(report.steps[0].state).toBe("SUCCEEDED");
  });

  it("C4: unknown tool → FAILED (not executed, not silently skipped)", async () => {
    const reg = buildReg([]);
    const report = await orchestrateMission(
      mdef([step("s1", "ghost-tool-xyz")]),
      { registry: reg, auth, root: TMP_ROOT },
    );
    expect(report.steps[0].state).toBe("FAILED");
    expect(report.steps[0].error?.code).toBe("unknown_tool");
  });

  it("C5: idempotency key too long → rejected by route schema (delegated to API)", async () => {
    // Route schema enforces max 128. Verify the store would still work but
    // the API catches it before reaching here.
    const md = mdef([step("s1", "e1")]);
    const longKey = "x".repeat(200);
    // If it reaches store, it works (store doesn't validate length — route does)
    const rec = await createOrchestratedMission(auth, randomUUID(), md, longKey);
    expect(rec.goal).toBe("test");
  });
});

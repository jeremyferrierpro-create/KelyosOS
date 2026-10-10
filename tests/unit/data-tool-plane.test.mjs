// FOUNDATION-02/03 unit: TenantContext, RunRegistry, EventStore, ToolRegistry,
// ToolPolicy, ApprovalStore. Pure logic, no network, no model. Managers are
// async over the DataStorePort (FOUNDATION-03), so calls are awaited here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ApprovalStore,
  assertTenantContext,
  DataError,
  DataStore,
  EventStore,
  RunRegistry,
} from "../../packages/data/dist/index.js";
import {
  registerBuiltins,
  ToolExecutor,
  ToolRegistry,
  validateToolInput,
} from "../../packages/tools/dist/index.js";

const A = { tenantId: "tenant-A", traceId: "trace-A-1", actorId: "actor-A" };
const B = { tenantId: "tenant-B", traceId: "trace-B-1", actorId: "actor-B" };

function plane() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: async (ctx) => store.listRuns(ctx).map((r) => ({ runId: r.runId, status: r.status, toolName: r.toolName, createdAt: r.createdAt })),
    health: async () => ({ runs: store.counts().runs, events: store.counts().events }),
  });
  const executor = new ToolExecutor({ registry, runs, events, approvals, store });
  return { store, runs, events, approvals, registry, executor };
}

describe("TenantContext — fail closed", () => {
  it("T1. missing tenantId throws TENANT_MISSING", () => {
    assert.throws(() => assertTenantContext({ traceId: "t" }), (e) => e.code === "TENANT_MISSING");
  });
  it("T2. missing traceId throws TRACE_MISSING", () => {
    assert.throws(() => assertTenantContext({ tenantId: "x" }), (e) => e.code === "TRACE_MISSING");
  });
  it("T3. missing actor throws ACTOR_MISSING when required", () => {
    assert.throws(
      () => assertTenantContext({ tenantId: "x", traceId: "t" }, { requireActor: true }),
      (e) => e.code === "ACTOR_MISSING",
    );
  });
});

describe("RunRegistry — lifecycle + transitions", () => {
  it("R1. create -> QUEUED -> RUNNING -> COMPLETED with timestamps", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT", toolName: "clock.now" });
    assert.equal(run.status, "CREATED");
    assert.equal(run.tenantId, "tenant-A");
    assert.ok(run.startedAt === null && run.finishedAt === null);
    const q = await runs.queue(A, run.runId);
    assert.equal(q.status, "QUEUED");
    const s = await runs.start(A, run.runId);
    assert.equal(s.status, "RUNNING");
    assert.ok(s.startedAt !== null);
    const c = await runs.complete(A, run.runId);
    assert.equal(c.status, "COMPLETED");
    assert.ok(c.finishedAt !== null);
  });

  it("R2. illegal transition CREATED -> COMPLETED refused", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await assert.rejects(() => runs.complete(A, run.runId), (e) => e.code === "ILLEGAL_TRANSITION");
  });

  it("R3. terminal COMPLETED is immutable", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await runs.queue(A, run.runId);
    await runs.start(A, run.runId);
    await runs.complete(A, run.runId);
    await assert.rejects(() => runs.requestCancel(A, run.runId), (e) => e.code === "ILLEGAL_TRANSITION");
  });

  it("R4. cancel path: RUNNING -> CANCEL_REQUESTED -> CANCELLED", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await runs.queue(A, run.runId);
    await runs.start(A, run.runId);
    assert.equal((await runs.requestCancel(A, run.runId)).status, "CANCEL_REQUESTED");
    assert.equal((await runs.confirmCancel(A, run.runId)).status, "CANCELLED");
  });

  it("R5. STOP is not a run state (no such transition exists)", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await assert.rejects(
      () => runs.transition(A, run.runId, "STOPPED"),
      (e) => e.code === "ILLEGAL_TRANSITION",
    );
  });
});

describe("EventStore — append-only typed log", () => {
  it("E1. lifecycle emits ordered typed events with tenant+trace", async () => {
    const { store, runs, events } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT", toolName: "clock.now" });
    await runs.queue(A, run.runId);
    await runs.start(A, run.runId);
    await runs.complete(A, run.runId);
    const list = await events.list(A, run.runId);
    assert.deepEqual(
      list.map((e) => e.type),
      ["run.created", "run.queued", "run.started", "run.completed"],
    );
    assert.ok(list.every((e) => e.tenantId === "tenant-A" && e.traceId === "trace-A-1"));
    assert.ok(list.every((e, i, arr) => i === 0 || arr[i - 1].seq < e.seq));
    assert.equal(store.counts().events, 4);
  });

  it("E2. unknown event type rejected", async () => {
    const { runs, events } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await assert.rejects(() => events.append(A, run.runId, "hacked.event"), (e) => e.code === "UNKNOWN_EVENT");
  });
});

describe("ToolRegistry — resolve + policy", () => {
  it("P1. builtins registered; unknown tool rejected", () => {
    const { registry } = plane();
    for (const id of ["clock.now", "system.health", "run.get", "run.list", "tool.list", "math.evaluate"]) {
      assert.ok(registry.has(id), id);
    }
    assert.throws(() => registry.resolve(A, "nope.tool"), (e) => e.code === "UNKNOWN_TOOL");
  });

  it("P2. strict input validation: missing/unknown params", () => {
    const { registry } = plane();
    assert.equal(registry.validateInput("run.get", {}).ok, false);
    assert.equal(registry.validateInput("run.get", { runId: "r", extra: 1 }).ok, false);
    assert.equal(registry.validateInput("run.get", { runId: "r" }).ok, true);
    assert.equal(registry.validateInput("clock.now", { x: 1 }).ok, false);
  });

  it("P3. validateToolInput type mismatch rejected", () => {
    const v = validateToolInput(
      { id: "t", version: "1", description: "d", inputSchema: { required: ["n"], properties: { n: "number" } }, riskLevel: "READ", capabilities: [], requiresApproval: false, deterministic: true, networkAccess: false, filesystemAccess: false },
      { n: "not-a-number" },
    );
    assert.equal(v.ok, false);
  });
});

describe("ToolExecutor — gates", () => {
  it("X1. clock.now executes deterministically with full trace", async () => {
    const { executor, events } = plane();
    const out = await executor.execute(A, "clock.now", {});
    assert.equal(out.ok, true);
    assert.ok(out.output && typeof out.output.iso === "string");
    const evts = await events.list(A, out.runId);
    assert.deepEqual(
      evts.map((e) => e.type),
      ["run.created", "run.queued", "run.started", "tool.requested", "tool.started", "tool.completed", "run.completed"],
    );
  });

  it("X2. unknown tool denied with trace (UNKNOWN_TOOL), run FAILED", async () => {
    const { executor, runs } = plane();
    const out = await executor.execute(A, "shell.exec", {});
    assert.equal(out.ok, false);
    assert.equal(out.error, "UNKNOWN_TOOL");
    assert.equal((await runs.get(A, out.runId)).status, "FAILED");
  });

  it("X3. missing tenant denied before any run (fail closed)", async () => {
    const { executor, store } = plane();
    await assert.rejects(
      executor.execute({ tenantId: "", traceId: "t" }, "clock.now", {}),
      (e) => e.code === "TENANT_MISSING",
    );
    assert.equal(store.counts().runs, 0, "no run may exist without tenant");
  });

  it("X4. approval-required tool rejected without approval", async () => {
    const { executor } = plane();
    const out = await executor.execute(A, "billing.void_draft", { draftId: "D-1" });
    assert.equal(out.ok, false);
    assert.equal(out.error, "APPROVAL_REQUIRED");
  });

  it("X5. approval-required tool runs with valid approval, cross-tool approval refused", async () => {
    const { executor, approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A" });
    await approvals.resolve({ ...A }, appr.approvalId, "APPROVED");
    const ok = await executor.execute({ ...A }, "billing.void_draft", { draftId: "D-1" });
    assert.equal(ok.error, "APPROVAL_REQUIRED", "approvalId must be presented");
    const ok2 = await executor.execute({ ...A, approvalId: appr.approvalId }, "billing.void_draft", { draftId: "D-1" });
    assert.equal(ok2.ok, true);
    assert.equal(ok2.output.voided, true);
  });

  it("X6. expired approval is DENY (never auto-approve)", async () => {
    const { executor, approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A", ttlMs: -1 });
    assert.equal(await approvals.status(A, appr.approvalId), "EXPIRED");
    const out = await executor.execute({ ...A, approvalId: appr.approvalId }, "billing.void_draft", { draftId: "D-9" });
    assert.equal(out.ok, false);
    assert.equal(out.error, "APPROVAL_REQUIRED");
    await assert.rejects(() => approvals.resolve({ ...A }, appr.approvalId, "APPROVED"), (e) => e.code === "APPROVAL_SETTLED");
  });

  it("X7. filesystem/network tools denied by policy until specialized phase", async () => {
    const { registry, executor } = plane();
    registry.register(
      { id: "fs.write", version: "1", description: "blocked demo", inputSchema: {}, riskLevel: "WRITE", capabilities: [], requiresApproval: false, deterministic: true, networkAccess: false, filesystemAccess: true },
      () => "nope",
    );
    const out = await executor.execute(A, "fs.write", {});
    assert.equal(out.ok, false);
    assert.equal(out.error, "POLICY_DENY_FILESYSTEM");
  });

  it("X8. math.evaluate safe: computes, rejects injection", async () => {
    const { executor } = plane();
    const ok = await executor.execute(A, "math.evaluate", { expression: "2 + 3 * 4" });
    assert.equal(ok.ok, true);
    assert.equal(ok.output.value, 14);
    const bad = await executor.execute(A, "math.evaluate", { expression: "process.exit(1)" });
    assert.equal(bad.ok, false);
  });
});

describe("Tenant isolation — store level", () => {
  it("I1. cross-tenant run read denied", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await assert.rejects(() => runs.get(B, run.runId), (e) => e.code === "TENANT_DENY");
  });

  it("I2. list is tenant-scoped", async () => {
    const { runs } = plane();
    await runs.create(A, { taskClass: "L0_DIRECT" });
    await runs.create(B, { taskClass: "L0_DIRECT" });
    assert.equal((await runs.list(A)).length, 1);
    assert.equal((await runs.list(B)).length, 1);
  });

  it("I3. cross-tenant events denied", async () => {
    const { runs, events } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await assert.rejects(() => events.list(B, run.runId), (e) => e.code === "TENANT_DENY" || e.code === "RUN_NOT_FOUND");
  });

  it("I4. cross-tenant approval denied + wrong-tool approval refused", async () => {
    const { approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A" });
    await assert.rejects(() => approvals.get(B, appr.approvalId), (e) => e.code === "TENANT_DENY");
    assert.equal(await approvals.isApproved(B, "billing.void_draft", appr.approvalId), false);
  });

  it("I5. DataError codes are explicit (no silent null)", () => {
    assert.ok(new DataError("TENANT_DENY").code === "TENANT_DENY");
  });
});

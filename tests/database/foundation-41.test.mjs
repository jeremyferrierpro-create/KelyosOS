// FOUNDATION-41 DATABASE — the governed PROJECT vertical slice over the LIVE
// PostgreSQL data plane. HONESTY GATE (mission §12): with no reachable,
// authorized PostgreSQL the probe records BLOCKED and every check is SKIPPED —
// never a fabricated PASS. This proves the PROJECT slice persists through the
// ONE DataStorePort (run + result + events + approval), the SAME authority the
// memory backend uses, so the vertical slice is DURABLE-PROVEN only when a real
// server answers. No parallel datastore, no mock.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry, EventStore, ApprovalStore } from "../../packages/data/dist/index.js";
import { ToolRegistry, ToolExecutor, ToolPlaneOperator, registerBuiltins } from "../../packages/tools/dist/index.js";
import { registerProjectTool, createProject, validateProject, getProject } from "../../services/api/dist/project-vertical.js";

const SUFFIX = randomUUID().slice(0, 8);
let plane = null;
let BLOCKED = null;

try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  const dataPlane = await postgres.connectDataPlane({ env: process.env });
  const store = dataPlane.store;
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: (ctx) => store.listRuns(ctx),
    health: async () => store.counts(),
  });
  registerProjectTool(registry);
  const executor = new ToolExecutor({ registry, runs, events, approvals, store });
  const operator = new ToolPlaneOperator({ registry, executor });
  plane = { store, runs, events, approvals, operator, pool: dataPlane.pool, shutdown: dataPlane.shutdown };
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}); skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F41-DATABASE: ${BLOCKED}\n`);
}

after(async () => {
  if (plane?.shutdown) await plane.shutdown();
});

function real(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const deps = () => ({ store: plane.store, runs: plane.runs, events: plane.events, approvals: plane.approvals, operator: plane.operator });

describe("F41 — PROJECT vertical slice on the live PostgreSQL data plane", () => {
  real("DB41-01: create -> approve -> EXECUTED persists through the ONE DataStorePort", async () => {
    const ctx = { tenantId: `f41-A-${SUFFIX}`, traceId: `trace-A-${SUFFIX}`, actorId: "actor-A" };
    const created = await createProject(deps(), ctx, { requirement: "Cahier des charges CRM durable" });
    assert.equal(created.ok, true, JSON.stringify(created));
    const pid = created.view.projectId;
    assert.equal(created.view.validationState, "VALIDATION_REQUIRED");

    const approved = await validateProject(deps(), ctx, pid, "APPROVED");
    assert.equal(approved.ok, true, JSON.stringify(approved));
    assert.equal(approved.view.validationState, "EXECUTED");
    assert.ok(approved.view.artifact?.artifactId);
    assert.ok(approved.view.proof, "a real ExecutionProof is reconstructed from persisted run + events");
    assert.equal(approved.view.proof.status, "COMPLETED");

    // Read back the governed record DIRECTLY from PostgreSQL (not the heap): the
    // projectIr + materialized artifact live in the persisted run.result JSON.
    const row = await plane.pool.query(
      "SELECT result FROM runs WHERE tenant_id = $1 AND run_id = $2",
      [ctx.tenantId, pid],
    );
    assert.equal(row.rowCount, 1, "the PROJECT draft run is durable in the runs table");
    const persisted = typeof row.rows[0].result === "string" ? JSON.parse(row.rows[0].result) : row.rows[0].result;
    assert.equal(persisted.projectIr.irType, "PROJECT");
    assert.equal(persisted.validationState, "EXECUTED");

    // Independent re-read via the slice read path (tenant-gated).
    const read = await getProject(deps(), ctx, pid);
    assert.equal(read.ok, true);
    assert.equal(read.view.validationState, "EXECUTED");
  });

  real("DB41-02: cross-tenant PROJECT read is refused by the real tenant gate", async () => {
    const ctxA = { tenantId: `f41-A-${SUFFIX}`, traceId: `trace-A2-${SUFFIX}`, actorId: "actor-A" };
    const created = await createProject(deps(), ctxA, { requirement: "Projet privé tenant A" });
    const pid = created.view.projectId;
    const ctxB = { tenantId: `f41-B-${SUFFIX}`, traceId: `trace-B2-${SUFFIX}`, actorId: "actor-B" };
    const other = await getProject(deps(), ctxB, pid);
    assert.equal(other.ok, false);
    assert.equal(other.error, "PROJECT_NOT_FOUND");
  });
});

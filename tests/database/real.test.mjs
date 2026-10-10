// DATABASE-REAL-01..13 (FOUNDATION-04 §17 / FOUNDATION-05 §9): the live-PostgreSQL proof suite.
// HONESTY GATE (§3/§28): if no reachable PostgreSQL is configured, the probe
// records BLOCKED and every DATABASE-REAL check is SKIPPED — never a fabricated
// PASS. Provide an authorized server via DATABASE_URL and re-run
// `npm run probe:db` / `npm run test:database`; the identical code then turns
// these into real PASS assertions. No server is installed or simulated here.
//
// Reuses the same domain managers and PgDataStore as the contract suites (no
// parallel system, no mock). When connected, assertions read back from real SQL
// (information_schema, pg_policies, direct SELECT), not from the process heap.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  postgres,
  RunRegistry,
  EventStore,
  ApprovalStore,
} from "../../packages/data/dist/index.js";
import { registerBuiltins, ToolExecutor, ToolRegistry } from "../../packages/tools/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const MIGRATIONS_DIR = join(process.cwd(), "database", "migrations");
const ctxA = () => ({ tenantId: `real-A-${SUFFIX}`, traceId: `trace-A-${SUFFIX}`, actorId: "actor-A" });
const ctxB = () => ({ tenantId: `real-B-${SUFFIX}`, traceId: `trace-B-${SUFFIX}`, actorId: "actor-B" });

// -- honest probe -------------------------------------------------------------
let plane = null; // { store, pool, config, migrations, shutdown, runs, events, approvals, executor }
let BLOCKED = null;

try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  const dataPlane = await postgres.connectDataPlane({ env: process.env });
  plane = wirePlane(dataPlane);
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). DATABASE-REAL requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ DATABASE-REAL: ${BLOCKED}\n`);
}

function wirePlane(dataPlane) {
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
  const executor = new ToolExecutor({ registry, runs, events, approvals, store });
  return {
    store, pool: dataPlane.pool, config: dataPlane.config, shutdown: dataPlane.shutdown,
    migrations: { applied: dataPlane.applied, alreadyApplied: dataPlane.alreadyApplied },
    runs, events, approvals, executor,
  };
}

function real(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

after(async () => { if (plane?.shutdown) await plane.shutdown(); });

const tableExists = async (name) => {
  const r = await plane.pool.query("SELECT 1 FROM information_schema.tables WHERE table_name = $1", [name]);
  return r.rowCount > 0;
};
const countWhere = async (sql, params) => Number((await plane.pool.query(sql, params)).rows[0]?.c ?? 0);

describe("DATABASE-REAL-01..13 — live PostgreSQL data plane (G7/G8)", () => {
  real("DATABASE-REAL-01: real connection + health (SELECT 1, live database)", async () => {
    const health = await plane.pool.health();
    assert.deepEqual(health, { ok: true });
    const r = await plane.pool.query("SELECT current_database() AS db, current_setting('server_version_num')::int AS v");
    assert.ok(r.rows[0]?.db, "connected to a real database");
    assert.ok(Number(r.rows[0]?.v) >= 140000, "PostgreSQL 14+");
  });

  real("DATABASE-REAL-02: real migration applied — tables physically created", async () => {
    for (const t of ["schema_migrations", "tenants", "users", "runs", "run_events", "approvals", "tools", "tool_executions", "idempotency_keys"]) {
      assert.equal(await tableExists(t), true, `table ${t} exists in the real schema`);
    }
    const versions = await plane.pool.query("SELECT version FROM schema_migrations ORDER BY version");
    const set = versions.rows.map((x) => x.version);
    assert.ok(set.includes("0001_foundation") && set.includes("0002_runtime_persistence"), "both migrations recorded");
  });

  real("DATABASE-REAL-03: real checksum recorded + migration idempotent on re-apply", async () => {
    const rows = await plane.pool.query("SELECT version, checksum FROM schema_migrations ORDER BY version");
    const files = postgres.readMigrationFiles(MIGRATIONS_DIR);
    for (const f of files) {
      const stored = rows.rows.find((r) => r.version === f.version);
      assert.ok(stored, `${f.version} recorded`);
      assert.equal(stored.checksum, f.checksum, "stored checksum equals the file checksum");
    }
    // Re-running the chain applies nothing (idempotent).
    const again = await postgres.runMigrations(plane.pool, MIGRATIONS_DIR);
    assert.ok(Array.isArray(again.applied));
    assert.equal(again.applied.length, 0, "no migration re-applied on an up-to-date database");
  });

  real("DATABASE-REAL-04: RLS policies really exist on every business table (§6)", async () => {
    const r = await plane.pool.query(
      "SELECT tablename FROM pg_policies WHERE policyname = 'tenant_isolation' AND schemaname = 'public'",
    );
    const withPolicy = new Set(r.rows.map((x) => x.tablename));
    for (const t of ["runs", "run_events", "approvals", "idempotency_keys", "users", "tool_executions"]) {
      assert.ok(withPolicy.has(t), `tenant_isolation RLS policy present on ${t}`);
    }
  });

  real("DATABASE-REAL-05: Run persisted in PostgreSQL (read back from SQL, not memory)", async () => {
    const ctx = ctxA();
    const out = await plane.executor.execute(ctx, "math.evaluate", { expression: "125 * 48" });
    assert.equal(out.ok, true);
    const c = await countWhere("SELECT COUNT(*)::int AS c FROM runs WHERE run_id = $1 AND tenant_id = $2", [out.runId, ctx.tenantId]);
    assert.equal(c, 1, "exactly one physical run row");
    const row = (await plane.pool.query("SELECT status, result FROM runs WHERE run_id = $1", [out.runId])).rows[0];
    assert.equal(row.status, "COMPLETED");
    assert.equal(Number(row.result?.value ?? (typeof row.result === "string" ? JSON.parse(row.result).value : undefined)), 6000);
  });

  real("DATABASE-REAL-06: Events persisted append-only for the run", async () => {
    const ctx = ctxA();
    const out = await plane.executor.execute(ctx, "clock.now", {});
    const c = await countWhere("SELECT COUNT(*)::int AS c FROM run_events WHERE run_id = $1", [out.runId]);
    assert.ok(c >= 3, "created/started/completed events physically stored");
    const allTenant = await countWhere("SELECT COUNT(*)::int AS c FROM run_events WHERE tenant_id = $1", [ctx.tenantId]);
    assert.ok(allTenant >= c);
  });

  real("DATABASE-REAL-07: run_seq per-run monotonic and non-transferable (§9)", async () => {
    const ctx = ctxA();
    const out = await plane.executor.execute(ctx, "tool.list", {});
    const seqs = (await plane.pool.query("SELECT run_seq FROM run_events WHERE run_id = $1 ORDER BY run_seq", [out.runId])).rows.map((r) => Number(r.run_seq));
    assert.equal(seqs[0], 1, "first event is seq 1");
    for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] === seqs[i - 1] + 1, "contiguous increasing run_seq");
    // Duplicate (run_id, run_seq) must be rejected by the unique index.
    await assert.rejects(
      () => plane.pool.query(
        "INSERT INTO run_events(event_id, run_id, tenant_id, trace_id, type, run_seq) VALUES ($1,$2,$3,$4,'run.created',$5)",
        [`dup-${SUFFIX}`, out.runId, ctx.tenantId, ctx.traceId, 1],
      ),
      /duplicate key|uq_run_events_run_seq|unique/i,
      "a run cannot receive a duplicate run_seq",
    );
  });

  real("DATABASE-REAL-08: idempotence durable — same key once, distinct keys distinct (§10)", async () => {
    const key = `idem-${SUFFIX}`;
    const ctx = { ...ctxA(), idempotencyKey: key };
    const first = await plane.executor.execute(ctx, "math.evaluate", { expression: "6 * 7" });
    const second = await plane.executor.execute(ctx, "math.evaluate", { expression: "6 * 7" });
    assert.equal(second.runId, first.runId);
    assert.equal(second.executionId, "replay");
    const rows = await countWhere("SELECT COUNT(*)::int AS c FROM runs WHERE tenant_id = $1 AND idempotency_key = $2", [ctx.tenantId, key]);
    assert.equal(rows, 1, "one physical run for one idempotency key");
    // Different key => different run.
    const other = await plane.executor.execute({ ...ctxA(), idempotencyKey: `${key}-other` }, "math.evaluate", { expression: "6 * 7" });
    assert.notEqual(other.runId, first.runId, "two different keys => two distinct runs");
  });

  real("DATABASE-REAL-09: approvals persisted + expiry = DENY + double resolve refused (§11)", async () => {
    const ctx = ctxA();
    const appr = await plane.approvals.request(ctx, { toolId: "billing.void_draft", actorId: "actor-A" });
    assert.equal(await countWhere("SELECT COUNT(*)::int AS c FROM approvals WHERE approval_id = $1", [appr.approvalId]), 1);
    await plane.approvals.resolve(ctx, appr.approvalId, "APPROVED");
    const status = (await plane.pool.query("SELECT status FROM approvals WHERE approval_id = $1", [appr.approvalId])).rows[0].status;
    assert.equal(status, "APPROVED");
    await assert.rejects(() => plane.approvals.resolve(ctx, appr.approvalId, "REJECTED"), (e) => e.code === "APPROVAL_SETTLED", "no double resolution");
    // Expiry.
    const expiring = await plane.approvals.request(ctx, { toolId: "billing.void_draft", actorId: "actor-A", ttlMs: -1 });
    assert.equal(await plane.approvals.status(ctx, expiring.approvalId), "EXPIRED");
    assert.equal(await plane.approvals.isApproved(ctx, "billing.void_draft", expiring.approvalId), false, "expired => DENY");
    await assert.rejects(() => plane.approvals.resolve(ctx, expiring.approvalId, "APPROVED"), (e) => e.code === "APPROVAL_SETTLED");
  });

  real("DATABASE-REAL-10: transaction rollback leaves no half-write (§12)", async () => {
    const ctx = ctxA();
    await plane.store.ensureTenant(ctx.tenantId);
    const doomedRun = `run_doomed_${SUFFIX}`;
    await assert.rejects(
      () => plane.pool.withTenant(ctx.tenantId, async (c) => {
        await c.query("INSERT INTO runs(run_id, tenant_id, trace_id, task_class, status) VALUES ($1,$2,$3,$4,'CREATED')", [doomedRun, ctx.tenantId, ctx.traceId, "L0_DIRECT"]);
        await c.query("INSERT INTO run_events(event_id, run_id, tenant_id, trace_id, type, run_seq) VALUES ($1,$2,$3,$4,'run.created',1)", [`evt_${SUFFIX}`, doomedRun, ctx.tenantId, ctx.traceId]);
        throw new Error("FORCE_ROLLBACK");
      }),
      (e) => e.message === "FORCE_ROLLBACK",
    );
    assert.equal(await countWhere("SELECT COUNT(*)::int AS c FROM runs WHERE run_id = $1", [doomedRun]), 0, "run write rolled back");
    assert.equal(await countWhere("SELECT COUNT(*)::int AS c FROM run_events WHERE run_id = $1", [doomedRun]), 0, "event write rolled back");
  });

  real("DATABASE-REAL-11: restart persistence — data comes from PostgreSQL, not the process", async () => {
    const ctx = ctxA();
    const out = await plane.executor.execute(ctx, "math.evaluate", { expression: "2 + 3" });
    // Close this connection and reopen a fresh data plane (new pool + store).
    await plane.shutdown();
    const reopened = await postgres.connectDataPlane({ env: process.env });
    try {
      const reread = await reopened.store.getRun(ctx, out.runId);
      assert.equal(reread.status, "COMPLETED");
      const events = await reopened.pool.query("SELECT run_seq FROM run_events WHERE run_id = $1 ORDER BY run_seq", [out.runId]);
      assert.ok(events.rowCount >= 3, "events survived the restart, read from disk");
    } finally {
      await reopened.shutdown();
      // Re-open for any subsequent tests / after-hook.
      plane = wirePlane(await postgres.connectDataPlane({ env: process.env }));
    }
  });

  real("DATABASE-REAL-12: cross-tenant isolation is real (B cannot read A) (§6)", async () => {
    const a = ctxA();
    const b = ctxB();
    const out = await plane.executor.execute(a, "clock.now", {});
    await assert.rejects(() => plane.runs.get(b, out.runId), (e) => e.code === "TENANT_DENY" || e.code === "RUN_NOT_FOUND");
    await assert.rejects(() => plane.events.list(b, out.runId), (e) => e.code === "TENANT_DENY" || e.code === "RUN_NOT_FOUND");
    const listB = await plane.runs.list(b);
    assert.equal(listB.filter((r) => r.runId === out.runId).length, 0, "A's run absent from B's listing");
  });

  real("DATABASE-REAL-13: application idempotence table (0003) + durable atomic reserve (§9)", async () => {
    // The additive FOUNDATION-05 migration physically created its table.
    assert.equal(await tableExists("application_idempotency"), true, "application_idempotency exists on the live server");
    const ctx = ctxA();
    await plane.store.ensureTenant(ctx.tenantId);
    const key = `app-idem-${SUFFIX}`;
    const base = { tenantId: ctx.tenantId, scope: "application", idempotencyKey: key, createdAt: new Date().toISOString() };
    // First claim creates the reservation atomically.
    const first = await plane.store.reserveIdempotency({ ...base, requestHash: "hash-1", runId: "run_app_1" });
    assert.equal(first.created, true, "fresh key is claimed");
    // Same key, DIFFERENT params => already taken; stored hash lets the engine detect a conflict.
    const again = await plane.store.reserveIdempotency({ ...base, requestHash: "hash-2", runId: "run_app_2" });
    assert.equal(again.created, false, "second call cannot reclaim the key");
    assert.equal(again.existing.requestHash, "hash-1", "prior fingerprint preserved => IDEMPOTENCY_CONFLICT detectable");
    assert.equal(again.existing.runId, "run_app_1", "original run mapping preserved, never overwritten");
    const rows = await countWhere("SELECT COUNT(*)::int AS c FROM application_idempotency WHERE tenant_id = $1 AND scope = $2 AND idempotency_key = $3", [ctx.tenantId, "application", key]);
    assert.equal(rows, 1, "exactly one durable reservation row for the key");
  });
});

describe("DATABASE-REAL — connection classification (§28)", () => {
  it("RCLASS0. reports the honest availability of the live data plane", () => {
    if (BLOCKED) {
      assert.ok(typeof BLOCKED === "string" && BLOCKED.startsWith("BLOCKED"), "BLOCKED recorded faithfully");
      return;
    }
    assert.ok(plane, "plane connected");
    console.log("\n  ✓ DATABASE-REAL connected — G7/G8 evidence produced by a live server.");
  });
});

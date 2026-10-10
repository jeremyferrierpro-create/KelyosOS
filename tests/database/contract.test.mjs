// DATABASE-CONTRACT (FOUNDATION-03 §16): executable WITHOUT a live PostgreSQL.
// Proves the data-plane contracts that do not require a server: environment
// config fail-closed, migration planning (ordering / idempotence / incoherence /
// checksum), the transactional migration runner against a recorded fake driver,
// repository SQL (tenant always parameterized, cross-tenant denial), and the
// domain invariants (tenant isolation, concurrency, recovery, idempotence) over
// the in-memory backend. Real-server execution lives in database-real.test.mjs.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { postgres, DataStore, RunRegistry, EventStore, ApprovalStore } from "../../packages/data/dist/index.js";
import { registerBuiltins, ToolExecutor, ToolRegistry } from "../../packages/tools/dist/index.js";

const MIGRATIONS_DIR = join(process.cwd(), "database", "migrations");

// -- fake driver -------------------------------------------------------------

function makeFakeDriver(responder = () => null) {
  const log = [];
  const mkClient = () => ({
    async query(text, params) {
      log.push({ text, params });
      return responder(text, params) ?? { rows: [], rowCount: 0 };
    },
    release() {},
  });
  return {
    log,
    connect: async () => mkClient(),
    query: async (text, params) => {
      log.push({ text, params });
      return responder(text, params) ?? { rows: [], rowCount: 0 };
    },
    end: async () => {},
  };
}

const A = { tenantId: "tenant-A", traceId: "trace-A", actorId: "actor-A" };
const B = { tenantId: "tenant-B", traceId: "trace-B", actorId: "actor-B" };

function plane() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: (ctx) => store.listRuns(ctx).map((r) => ({ runId: r.runId, status: r.status, toolName: r.toolName, createdAt: r.createdAt })),
    health: () => ({ runs: store.counts().runs, events: store.counts().events }),
  });
  const executor = new ToolExecutor({ registry, runs, events, approvals, store });
  return { store, runs, events, approvals, registry, executor };
}

describe("DATABASE-CONTRACT config — env only, fail closed (§5)", () => {
  it("C1. no DATABASE_URL => not configured + typed error", () => {
    assert.equal(postgres.isDatabaseConfigured({}), false);
    assert.throws(() => postgres.readDatabaseConfig({}), (e) => e.code === "DATABASE_NOT_CONFIGURED");
  });
  it("C2. reads only from env, never hardcodes credentials", () => {
    const cfg = postgres.readDatabaseConfig({ DATABASE_URL: "postgres://u:p@h:5432/db", PGPOOL_MAX: "3" });
    assert.equal(cfg.databaseUrl, "postgres://u:p@h:5432/db");
    assert.equal(cfg.poolMax, 3);
  });
  it("C3. rejects a non-postgres URL and non-positive pool", () => {
    assert.throws(() => postgres.readDatabaseConfig({ DATABASE_URL: "mysql://x" }), (e) => e.code === "INVALID_CONFIG");
    assert.throws(
      () => postgres.readDatabaseConfig({ DATABASE_URL: "postgres://x", PGPOOL_MAX: "0" }),
      (e) => e.code === "INVALID_CONFIG",
    );
  });
});

describe("DATABASE-CONTRACT migration planning (§7)", () => {
  const files = postgres.readMigrationFiles(MIGRATIONS_DIR);

  it("M1. discovers migrations ordered by version", () => {
    assert.deepEqual(files.map((f) => f.version), ["0001_foundation", "0002_runtime_persistence", "0003_application_idempotency", "0004_ai_demand_events", "0005_ai_inference_events", "0006_orchestration_events", "0007_knowledge", "0008_knowledge_chunks", "0009_knowledge_lifecycle"]);
  });

  it("M2. fresh DB plans all migrations; nothing already applied", () => {
    const plan = postgres.planMigrations(files, []);
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.toApply.map((f) => f.version), ["0001_foundation", "0002_runtime_persistence", "0003_application_idempotency", "0004_ai_demand_events", "0005_ai_inference_events", "0006_orchestration_events", "0007_knowledge", "0008_knowledge_chunks", "0009_knowledge_lifecycle"]);
  });

  it("M3. idempotent: already-applied with matching checksum => skipped", () => {
    const applied = files.map((f) => ({ version: f.version, checksum: f.checksum }));
    const plan = postgres.planMigrations(files, applied);
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.toApply, []);
    assert.equal(plan.alreadyApplied.length, files.length);
  });

  it("M4. refuses an incoherent chain (checksum mismatch)", () => {
    const tampered = [{ version: files[0].version, checksum: "deadbeef" }];
    const plan = postgres.planMigrations(files, tampered);
    assert.equal(plan.ok, false);
    assert.equal(plan.conflicts[0].version, files[0].version);
  });

  it("M5. stripTransactionWrappers removes BEGIN/COMMIT for the runner", () => {
    const body = postgres.stripTransactionWrappers(files[0].content);
    assert.ok(!/^\s*BEGIN\b/i.test(body));
    assert.ok(!/\bCOMMIT\s*;?\s*$/i.test(body.trim()));
    assert.ok(/CREATE TABLE IF NOT EXISTS runs/i.test(body));
  });

  it("M6. runMigrations is transactional + records checksum (fake driver)", async () => {
    const applied = [];
    const driver = makeFakeDriver((text) => {
      if (/SELECT version, checksum FROM schema_migrations/.test(text)) return { rows: applied, rowCount: applied.length };
      return null;
    });
    const pool = new postgres.PostgresPool(driver);
    const res = await postgres.runMigrations(pool, MIGRATIONS_DIR);
    assert.deepEqual(res.applied, files.map((f) => f.version));
    const begins = driver.log.filter((q) => q.text === "BEGIN").length;
    const commits = driver.log.filter((q) => q.text === "COMMIT").length;
    assert.ok(begins >= files.length && begins === commits, "each migration runs in its own transaction");
    const checksumInserts = driver.log.filter((q) => /INSERT INTO schema_migrations\(version, checksum\)/.test(q.text));
    assert.equal(checksumInserts.length, files.length);
    assert.equal(checksumInserts[0].params[1], files[0].checksum);
  });

  it("M7. runMigrations throws on incoherence and applies nothing further", async () => {
    const driver = makeFakeDriver((text) => {
      if (/SELECT version, checksum FROM schema_migrations/.test(text)) {
        return { rows: [{ version: files[0].version, checksum: "wrong" }], rowCount: 1 };
      }
      return null;
    });
    const pool = new postgres.PostgresPool(driver);
    await assert.rejects(() => postgres.runMigrations(pool, MIGRATIONS_DIR), (e) => e.code === "MIGRATION_INCOHERENT");
  });
});

describe("DATABASE-CONTRACT repositories — tenant parameterization (§6)", () => {
  it("R1. insertRun binds tenant + result as parameters, never inline", async () => {
    const seen = [];
    const client = {
      async query(text, params) {
        seen.push({ text, params });
        return { rows: [{ run_id: "run_x", tenant_id: "tenant-A", trace_id: "t", status: "CREATED", created_at: new Date() }], rowCount: 1 };
      },
      release() {},
    };
    const run = await postgres.repositories.insertRun(client, {
      runId: "run_x",
      tenantId: "tenant-A",
      traceId: "t",
      actorId: null,
      taskClass: "L0_DIRECT",
      toolName: "clock.now",
      status: "CREATED",
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      idempotencyKey: null,
    });
    assert.equal(run.tenantId, "tenant-A");
    const insert = seen[0];
    assert.ok(/INSERT INTO runs/.test(insert.text));
    assert.ok(insert.text.includes("$2"), "tenant must be a positional parameter");
    assert.equal(insert.params[1], "tenant-A", "tenant bound, not concatenated");
    assert.ok(!insert.text.includes("tenant-A"), "raw tenant value never appears in SQL text");
  });

  it("R2. insertRun on conflict (no row returned) throws RUN_CONFLICT", async () => {
    const client = { async query() { return { rows: [], rowCount: 0 }; }, release() {} };
    await assert.rejects(
      () =>
        postgres.repositories.insertRun(client, {
          runId: "run_dup", tenantId: "tenant-A", traceId: "t", actorId: null,
          taskClass: "L0_DIRECT", toolName: null, status: "CREATED", createdAt: "x", startedAt: null, finishedAt: null,
        }),
      (e) => e.code === "RUN_CONFLICT",
    );
  });

  it("R3. getRun denies cross-tenant (owner differs) with TENANT_DENY", async () => {
    const client = {
      async query(text) {
        if (/SELECT \* FROM runs WHERE run_id = \$1 AND tenant_id = \$2/.test(text)) return { rows: [], rowCount: 0 };
        if (/SELECT tenant_id FROM runs WHERE run_id = \$1/.test(text)) return { rows: [{ tenant_id: "other" }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    await assert.rejects(() => postgres.repositories.getRun(client, A, "run_b"), (e) => e.code === "TENANT_DENY");
  });

  it("R4. listEvents enforces tenant via the owning run before reading", async () => {
    const texts = [];
    const client = {
      async query(text) {
        texts.push(text);
        if (/FROM runs WHERE run_id = \$1 AND tenant_id = \$2/.test(text)) return { rows: [{ run_id: "r", tenant_id: "tenant-A", trace_id: "t", status: "CREATED", created_at: new Date() }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    await postgres.repositories.listEvents(client, A, "r");
    assert.ok(texts.some((t) => /FROM run_events WHERE run_id = \$1 AND tenant_id = \$2/.test(t)));
    assert.ok(texts.some((t) => /ORDER BY run_seq/.test(t)), "events ordered per-run monotonic");
  });

  it("R5. PgDataStore tunnels every business call through a tenant transaction", async () => {
    const driver = makeFakeDriver((text) => {
      if (/FROM runs WHERE run_id = \$1 AND tenant_id = \$2/.test(text)) return { rows: [{ run_id: "r", tenant_id: "tenant-A", trace_id: "t", status: "CREATED", created_at: new Date() }], rowCount: 1 };
      return null;
    });
    const pool = new postgres.PostgresPool(driver);
    const store = new postgres.PgDataStore(pool);
    await store.getRun(A, "r");
    assert.ok(driver.log.some((q) => /set_config\('app.tenant_id', \$1, true\)/.test(q.text)), "RLS tenant set per transaction");
    assert.ok(driver.log.some((q) => q.text === "BEGIN"));
    assert.ok(driver.log.some((q) => q.text === "COMMIT"));
  });

  it("R6. PgDataStore withTenant rejects an empty tenant (fail closed)", async () => {
    const store = new postgres.PgDataStore(new postgres.PostgresPool(makeFakeDriver()));
    await assert.rejects(() => store.getRun({ tenantId: "", traceId: "t" }, "r"), (e) => e.code === "TENANT_MISSING");
  });

  it("R7. reserveIdempotency claims a fresh key via parameterized ON CONFLICT DO NOTHING", async () => {
    const seen = [];
    const client = {
      async query(text, params) {
        seen.push({ text, params });
        // INSERT ... RETURNING * yields a row => this caller created the reservation.
        return { rows: [{ tenant_id: "tenant-A", scope: "application", idempotency_key: "k1", request_hash: "h1", run_id: "run_1", created_at: new Date() }], rowCount: 1 };
      },
      release() {},
    };
    const res = await postgres.repositories.reserveIdempotency(client, {
      tenantId: "tenant-A", scope: "application", idempotencyKey: "k1", requestHash: "h1", runId: "run_1", createdAt: new Date().toISOString(),
    });
    assert.equal(res.created, true);
    const insert = seen[0];
    assert.ok(/INSERT INTO application_idempotency/.test(insert.text));
    assert.ok(/ON CONFLICT \(tenant_id, scope, idempotency_key\) DO NOTHING/.test(insert.text), "atomic claim");
    assert.equal(insert.params[0], "tenant-A", "tenant bound as parameter");
    assert.ok(!insert.text.includes("tenant-A"), "raw tenant never concatenated into SQL");
  });

  it("R8. reserveIdempotency returns the existing row (created:false) on key collision", async () => {
    const client = {
      async query(text) {
        if (/INSERT INTO application_idempotency/.test(text)) return { rows: [], rowCount: 0 }; // conflict consumed
        if (/SELECT \* FROM application_idempotency WHERE tenant_id = \$1 AND scope = \$2 AND idempotency_key = \$3/.test(text)) {
          return { rows: [{ tenant_id: "tenant-A", scope: "application", idempotency_key: "k1", request_hash: "OTHER", run_id: "run_1", created_at: new Date() }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const res = await postgres.repositories.reserveIdempotency(client, {
      tenantId: "tenant-A", scope: "application", idempotencyKey: "k1", requestHash: "h1", runId: "run_1", createdAt: new Date().toISOString(),
    });
    assert.equal(res.created, false, "key already taken by a prior call");
    assert.equal(res.existing.requestHash, "OTHER", "caller can compare hashes to decide replay vs conflict");
  });

  it("R9. reserveIdempotency fails closed without a tenant or key parts", async () => {
    const client = { async query() { return { rows: [], rowCount: 0 }; }, release() {} };
    await assert.rejects(
      () => postgres.repositories.reserveIdempotency(client, { tenantId: "", scope: "application", idempotencyKey: "k", requestHash: "h", runId: null, createdAt: "x" }),
      (e) => e.code === "TENANT_MISSING",
    );
    await assert.rejects(
      () => postgres.repositories.reserveIdempotency(client, { tenantId: "tenant-A", scope: "", idempotencyKey: "", requestHash: "h", runId: null, createdAt: "x" }),
      (e) => e.code === "INVALID_IDEMPOTENCY",
    );
  });
});

describe("DATABASE-CONTRACT domain invariants — memory backend (§17-§20)", () => {
  it("D1. multi-tenant isolation: A never reads B's run / events / approvals", async () => {
    const { runs, events, approvals } = plane();
    const runA = await runs.create(A, { taskClass: "L0_DIRECT" });
    await assert.rejects(() => runs.get(B, runA.runId), (e) => e.code === "TENANT_DENY");
    await assert.rejects(() => events.list(B, runA.runId), (e) => e.code === "TENANT_DENY");
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A" });
    await assert.rejects(() => approvals.get(B, appr.approvalId), (e) => e.code === "TENANT_DENY");
  });

  it("D2. concurrency: independent L0 runs interleave without a shared lock", async () => {
    const { executor } = plane();
    const results = await Promise.all([
      executor.execute(A, "clock.now", {}),
      executor.execute(A, "math.evaluate", { expression: "125 * 48" }),
      executor.execute(A, "tool.list", {}),
    ]);
    assert.ok(results.every((r) => r.ok));
    assert.equal(new Set(results.map((r) => r.runId)).size, 3, "three distinct deterministic runs");
    assert.equal(results[1].output.value, 6000);
  });

  it("D3. failure recovery: a throwing handler yields FAILED, never COMPLETED", async () => {
    const { registry, executor, runs, events } = plane();
    registry.register(
      { id: "boom.tool", version: "1", description: "throws", inputSchema: {}, riskLevel: "READ", capabilities: [], requiresApproval: false, deterministic: true, networkAccess: false, filesystemAccess: false },
      () => { throw new Error("BOOM"); },
    );
    const out = await executor.execute(A, "boom.tool", {});
    assert.equal(out.ok, false);
    assert.equal((await runs.get(A, out.runId)).status, "FAILED");
    const types = (await events.list(A, out.runId)).map((e) => e.type);
    assert.ok(types.includes("tool.failed") && !types.includes("run.completed"), "no false success");
  });

  it("D4. idempotence: replaying the same idempotencyKey returns one run", async () => {
    const { executor, store } = plane();
    const ctx = { ...A, idempotencyKey: "idem-1" };
    const first = await executor.execute(ctx, "math.evaluate", { expression: "6 * 7" });
    const second = await executor.execute(ctx, "math.evaluate", { expression: "6 * 7" });
    assert.equal(second.runId, first.runId, "same run reused");
    assert.equal(second.executionId, "replay", "no second execution record");
    assert.equal(first.output.value, 42);
    assert.equal(second.output.value, 42, "result replayed from the run");
    assert.equal(store.counts().runs, 1, "exactly one business run");
  });

  it("D5. illegal terminal transition refused even after failure", async () => {
    const { runs } = plane();
    const run = await runs.create(A, { taskClass: "L0_DIRECT" });
    await runs.queue(A, run.runId);
    await runs.start(A, run.runId);
    await runs.fail(A, run.runId);
    await assert.rejects(() => runs.complete(A, run.runId), (e) => e.code === "ILLEGAL_TRANSITION");
  });
});

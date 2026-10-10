// DATABASE-CONTRACT-LIFECYCLE (FOUNDATION-04 §7/§9/§11/§12/§19/§26): executable
// WITHOUT a live PostgreSQL. These prove, with a recording fake driver, the
// connection/transaction lifecycle and domain invariants that DATABASE-REAL can
// only exercise against a real server: transaction commit/rollback, the client
// being destroyed when ROLLBACK itself fails (no tenant-context leak), connect/
// release pairing (no pool leak), per-run run_seq monotonicity (a run cannot
// steal another run's sequence), and the approval TTL/expiry/double-resolve
// contract. Together with DATABASE-CONTRACT they keep the persistence invariants
// genuinely tested while the live-server gates (G7/G8) stay BLOCKED.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { postgres, DataStore, ApprovalStore } from "../../packages/data/dist/index.js";

const A = { tenantId: "tenant-A", traceId: "trace-A", actorId: "actor-A" };

// -- recording driver --------------------------------------------------------

function makeDriver(opts = {}) {
  const state = { connects: 0, releases: 0, releaseWithErr: 0, log: [] };
  const push = (text, params) => state.log.push({ text: String(text).trim(), params });
  const query = async (text, params) => {
    push(text, params);
    const t = String(text).trim().toUpperCase();
    if (t === "ROLLBACK" && opts.failRollback) throw new Error("ROLLBACK_FAILED");
    if (t === "COMMIT" && opts.failCommit) throw new Error("COMMIT_FAILED");
    if (opts.responder) return opts.responder(text, params) ?? { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  };
  const mkClient = () => ({ query, release: (err) => { state.releases++; if (err) state.releaseWithErr++; } });
  const driver = {
    async connect() { state.connects++; return mkClient(); },
    async query(text, params) { return query(text, params); },
    async end() {},
  };
  return { driver, state };
}

const texts = (state) => state.log.map((q) => q.text);
const has = (state, re) => state.log.some((q) => re.test(q.text));

describe("DATABASE-CONTRACT-LIFECYCLE transaction + tenant (§7/§12)", () => {
  it("L1. success commits once and releases the client cleanly", async () => {
    const { driver, state } = makeDriver();
    const pool = new postgres.PostgresPool(driver);
    const out = await pool.transaction(async (c) => {
      await c.query("SELECT 1");
      return "ok";
    });
    assert.equal(out, "ok");
    assert.equal(state.connects, 1);
    assert.equal(state.releases, 1);
    assert.equal(state.releaseWithErr, 0);
    assert.ok(has(state, /^BEGIN$/));
    assert.ok(has(state, /^COMMIT$/));
    assert.ok(!has(state, /^ROLLBACK$/));
  });

  it("L2. business error triggers ROLLBACK, no COMMIT, client released cleanly", async () => {
    const { driver, state } = makeDriver();
    const pool = new postgres.PostgresPool(driver);
    await assert.rejects(
      () =>
        pool.transaction(async (c) => {
          await c.query("INSERT INTO runs(run_id) VALUES ('x')");
          throw new Error("BUSINESS_BOOM");
        }),
      (e) => e.message === "BUSINESS_BOOM",
    );
    assert.ok(has(state, /^ROLLBACK$/), "rolled back on error");
    assert.ok(!has(state, /^COMMIT$/), "never commits a failed transaction");
    assert.equal(state.releases, 1);
    assert.equal(state.releaseWithErr, 0, "clean ROLLBACK => client returned normally");
  });

  it("L3. failed ROLLBACK destroys the client (release with error) — no leak (§7)", async () => {
    const { driver, state } = makeDriver({ failRollback: true });
    const pool = new postgres.PostgresPool(driver);
    await assert.rejects(
      () =>
        pool.transaction(async () => {
          throw new Error("BUSINESS_BOOM");
        }),
      (e) => e.message === "BUSINESS_BOOM",
    );
    assert.equal(state.releases, 1);
    assert.equal(state.releaseWithErr, 1, "unrecoverable connection is destroyed, not reused");
  });

  it("L4. withTenant sets a transaction-local tenant and rejects an empty tenant (§7)", async () => {
    const { driver, state } = makeDriver();
    const pool = new postgres.PostgresPool(driver);
    await pool.withTenant("tenant-A", async (c) => {
      await c.query("SELECT * FROM runs WHERE tenant_id = $1", ["tenant-A"]);
    });
    const beginIdx = state.log.findIndex((q) => /^BEGIN$/.test(q.text));
    const setIdx = state.log.findIndex((q) => /set_config\('app.tenant_id', \$1, true\)/.test(q.text));
    const commitIdx = state.log.findIndex((q) => /^COMMIT$/.test(q.text));
    assert.ok(beginIdx >= 0 && setIdx > beginIdx && commitIdx > setIdx, "BEGIN < set_config(is_local) < COMMIT");
    const setParams = state.log[setIdx].params;
    assert.deepEqual(setParams, ["tenant-A"], "tenant bound as a parameter, is_local=true");
    await assert.rejects(() => pool.withTenant("", async () => {}), (e) => /TENANT_MISSING/.test(String(e)));
    assert.equal(state.connects, 1, "empty tenant rejected before acquiring a client");
  });

  it("L5. concurrent withTenant calls pair every connect with a release (§26)", async () => {
    const { driver, state } = makeDriver();
    const pool = new postgres.PostgresPool(driver);
    await Promise.all(
      Array.from({ length: 6 }, (_, i) => pool.withTenant(`tenant-${i}`, async (c) => c.query("SELECT 1"))),
    );
    assert.equal(state.connects, 6);
    assert.equal(state.releases, 6, "no leaked connection");
    assert.equal(state.releaseWithErr, 0);
    const begins = texts(state).filter((t) => /^BEGIN$/.test(t)).length;
    const commits = texts(state).filter((t) => /^COMMIT$/.test(t)).length;
    assert.equal(begins, 6);
    assert.equal(commits, 6, "each transaction closed exactly once");
  });

  it("L6. after a rolled-back error the next transaction starts fresh (§12)", async () => {
    const { driver, state } = makeDriver();
    const pool = new postgres.PostgresPool(driver);
    await assert.rejects(() => pool.withTenant("tenant-A", async () => { throw new Error("X"); }));
    const before = state.log.length;
    const ok = await pool.withTenant("tenant-A", async (c) => {
      await c.query("SELECT 1");
      return "clean";
    });
    assert.equal(ok, "clean");
    const after = state.log.slice(before).map((q) => q.text);
    assert.equal(after[0], "BEGIN", "fresh transaction, connection state restored");
    assert.ok(after.includes("COMMIT"));
  });
});

describe("DATABASE-CONTRACT-LIFECYCLE run_seq (§9)", () => {
  it("S1. appendEvent computes a per-run monotonic run_seq (MAX+1)", async () => {
    let storedMax = 0;
    const client = {
      async query(text, params) {
        if (/COALESCE\(MAX\(run_seq\), 0\) \+ 1/.test(text)) {
          assert.match(text, /WHERE run_id = \$1/, "sequence computed within a single run, never global");
          assert.equal(params[0], "r1");
          return { rows: [{ next: storedMax + 1 }], rowCount: 1 };
        }
        if (/INSERT INTO run_events/.test(text)) {
          const runSeq = params[6];
          storedMax = Number(runSeq);
          return { rows: [{ event_id: "e", run_id: params[1], tenant_id: params[2], trace_id: params[3], type: params[4], payload: params[5], run_seq: runSeq }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const e1 = await postgres.repositories.appendEvent(client, { runId: "r1", tenantId: "tenant-A", traceId: "t", type: "run.created" });
    const e2 = await postgres.repositories.appendEvent(client, { runId: "r1", tenantId: "tenant-A", traceId: "t", type: "run.started" });
    const e3 = await postgres.repositories.appendEvent(client, { runId: "r1", tenantId: "tenant-A", traceId: "t", type: "run.completed" });
    assert.deepEqual([e1.seq, e2.seq, e3.seq], [1, 2, 3], "run_seq strictly increasing 1,2,3");
  });

  it("S2. two runs in one tenant keep independent sequences (§9)", async () => {
    const byRun = { r1: 0, r2: 0 };
    const client = {
      async query(text, params) {
        if (/COALESCE\(MAX\(run_seq\), 0\) \+ 1/.test(text)) return { rows: [{ next: byRun[params[0]] + 1 }], rowCount: 1 };
        if (/INSERT INTO run_events/.test(text)) {
          const runId = params[1];
          const seq = params[6];
          byRun[runId] = Number(seq);
          return { rows: [{ event_id: "e", run_id: runId, tenant_id: params[2], trace_id: params[3], type: params[4], payload: params[5], run_seq: seq }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const a = await postgres.repositories.appendEvent(client, { runId: "r1", tenantId: "tenant-A", traceId: "t", type: "run.created" });
    const b = await postgres.repositories.appendEvent(client, { runId: "r2", tenantId: "tenant-A", traceId: "t", type: "run.created" });
    assert.equal(a.seq, 1);
    assert.equal(b.seq, 1, "a new run restarts its own sequence; it never inherits another run's seq");
  });
});

describe("DATABASE-CONTRACT-LIFECYCLE approvals TTL/expiry (§11)", () => {
  function plane() {
    const store = new DataStore();
    return { store, approvals: new ApprovalStore(store) };
  }

  it("X1. expired approval sweeps to EXPIRED and is a DENY", async () => {
    const { approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A", ttlMs: -1 });
    assert.equal(appr.status, "PENDING");
    assert.equal(await approvals.status(A, appr.approvalId), "EXPIRED");
    assert.equal(await approvals.isApproved(A, "billing.void_draft", appr.approvalId), false, "expired => DENY");
  });

  it("X2. resolving an expired approval is refused (APPROVAL_SETTLED)", async () => {
    const { approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A", ttlMs: -1 });
    await assert.rejects(() => approvals.resolve(A, appr.approvalId, "APPROVED"), (e) => e.code === "APPROVAL_SETTLED");
  });

  it("X3. double resolution is refused after APPROVED", async () => {
    const { approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A" });
    await approvals.resolve(A, appr.approvalId, "APPROVED");
    await assert.rejects(() => approvals.resolve(A, appr.approvalId, "APPROVED"), (e) => e.code === "APPROVAL_SETTLED");
  });

  it("X4. resolve requires an actor; a missing actor fails closed", async () => {
    const { approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A" });
    await assert.rejects(
      () => approvals.resolve({ tenantId: "tenant-A", traceId: "trace-A" }, appr.approvalId, "APPROVED"),
      (e) => typeof e.code === "string",
    );
  });

  it("X5. a valid, unexpired approval authorizes exactly the bound tool", async () => {
    const { approvals } = plane();
    const appr = await approvals.request(A, { toolId: "billing.void_draft", actorId: "actor-A" });
    await approvals.resolve(A, appr.approvalId, "APPROVED");
    assert.equal(await approvals.isApproved(A, "billing.void_draft", appr.approvalId), true);
    assert.equal(await approvals.isApproved(A, "some.other.tool", appr.approvalId), false, "approval is tool-scoped");
    assert.equal(await approvals.isApproved(A, "billing.void_draft", null), false, "no approval id => DENY");
  });
});

describe("DATABASE-CONTRACT-LIFECYCLE security/observability (§20/§25)", () => {
  it("G1. describeDatabaseTarget never leaks the password or raw URL", () => {
    const cfg = postgres.readDatabaseConfig({ DATABASE_URL: "postgres://alice:s3cr3t@db.internal:5433/kelyos" });
    const d = postgres.describeDatabaseTarget(cfg);
    assert.equal(d.host, "db.internal");
    assert.equal(d.port, 5433);
    assert.equal(d.database, "kelyos");
    assert.equal(d.user, "alice");
    assert.ok(!d.redactedUrl.includes("s3cr3t"), "secret is not present in the redacted view");
    assert.ok(!d.redactedUrl.includes("DATABASE_URL"), "no env key echoed");
  });
});

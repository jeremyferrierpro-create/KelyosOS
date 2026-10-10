// tests/integration/foundation-29-runtime.test.mjs
// FOUNDATION-29 — DURABLE EXECUTION & PROOF PERSISTENCE over a LIVE PostgreSQL.
//
// THE MAIN PROOF (§12): a REAL governed inference (runControlledInference through
// the existing Governor -> Gateway -> provider -> release authorities) WRITES its
// run state, append-only events and derived ExecutionProof into the SINGLE real
// PgDataStore; the trace is then re-read on a FRESH, independent database
// CONNECTION and integrity-VERIFIED. This is the end-to-end durability proof the
// F27/F28 runtime suites never made (they used the in-memory plane).
//
// ABSOLUTE HONESTY (§22/§31): if no reachable, AUTHORIZED PostgreSQL is
// configured, every dependent check SKIPS cleanly with a recorded BLOCKED reason.
// A mock or in-memory store is NEVER presented as a PostgreSQL proof, and BLOCKED
// is NEVER converted into a fabricated PASS. The provider here is a deterministic
// SEAM so the only variable under test is PostgreSQL DURABILITY, not the model.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  postgres,
  RunRegistry,
  EventStore,
} from "../../packages/data/dist/index.js";
import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
} from "../../packages/governor/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";
import { verifyDurableExecution } from "../../services/api/dist/execution-persistence.js";

const CERT = "qwen3:1.7b";
const SUFFIX = randomUUID().slice(0, 8);

/* ------------------------- honest PostgreSQL probe ----------------------- */

let plane = null; // { store, pool, shutdown }
let BLOCKED = null;

try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  const dp = await postgres.connectDataPlane({ env: process.env });
  plane = { store: dp.store, pool: dp.pool, shutdown: dp.shutdown };
} catch (err) {
  // Never include the connection string (§16) — only the failure cause.
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). FOUNDATION-29 durability requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F29-DURABLE-REAL: ${BLOCKED}\n`);
}

function real(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

after(async () => { if (plane?.shutdown) await plane.shutdown(); });

/* ------------------------------ test harness ----------------------------- */

/** Deterministic provider SEAM: proves the governed path reaches persistence
 *  without depending on a local model install (the variable is PostgreSQL). */
function makeProvider() {
  return {
    id: "ollama",
    capabilities: ["chat"],
    async status(modelId) { return { available: modelId === CERT, reason: modelId === CERT ? "OK" : "MODEL_NOT_INSTALLED", installed: [CERT] }; },
    async discover() { return [CERT]; },
    async load() { return { ok: true, state: "LOADED" }; },
    async unload() { return { ok: true, state: "RELEASED" }; },
    async infer(r) { return { ok: true, outputRef: `ollama:${r.modelId}:${r.requestId}`, text: "seam answer", usage: null }; },
  };
}

function makeDeps(store) {
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const governor = new ResourceGovernor();
  const provider = makeProvider();
  const gateway = new AIGateway(governor, provider);
  const ledger = new ModelReservationLedger();
  return { store, runs, events, governor, gateway, ledger };
}

function ctxFor(over = {}) {
  const id = SUFFIX;
  return {
    tenantId: `f29-real-${id}`,
    traceId: `trace-f29-real-${id}`,
    actorId: "actor-f29",
    ...over,
  };
}

async function governedRun(ctx) {
  const deps = makeDeps(plane.store);
  // Seed the tenant the durable runs/idempotency FK requires. The in-memory
  // store never enforced this FK, so the precondition was invisible until real
  // PostgreSQL became available (mirrors the F30 ensureTenant fix). No assertion
  // is weakened: this only satisfies a genuine database precondition.
  await plane.store.ensureTenant(ctx.tenantId);
  const res = await runControlledInference(deps, {
    inferenceId: `req-f29-real-${SUFFIX}`,
    tenantId: ctx.tenantId,
    runId: `run-f29-real-${SUFFIX}`,
    traceId: ctx.traceId,
    modelId: CERT,
    prompt: "what is the secret: postgresql://user:sk-abc@host",
    task: "chat",
    dataClass: "INTERNAL",
    idempotencyKey: `idem-f29-real-${SUFFIX}`,
  });
  return { deps, res };
}

/* --------------------------- F29-RT durability proofs ------------------- */

describe("F29-RT — durable read-back over a live PostgreSQL (§12)", () => {
  real("F29-RT-01: a real governed run verifies through a FRESH connection", async () => {
    const ctx = ctxFor();
    const { res } = await governedRun(ctx);
    assert.equal(res.status, "OK", `governed run persisted, got ${res.status}/${res.error}`);

    // Re-read through a brand-new, independent data-plane connection (not the
    // writing process handle) — the strongest durability assertion (§12).
    const reopened = await postgres.connectDataPlane({ env: process.env });
    try {
      const v = await verifyDurableExecution(reopened.store, ctx, res.runId);
      assert.equal(v.ok, true, `fresh-connection read-back verifies, got ${v.code}/${v.detail ?? ""}`);
      assert.equal(v.code, "OK");
      for (const [k, val] of Object.entries(v.checks)) assert.equal(val, true, `check ${k} holds on real PG`);
      assert.equal(v.proof.finalized, true);
      assert.equal(v.proof.tenantId, ctx.tenantId);
    } finally {
      await reopened.shutdown();
    }
  });

  real("F29-RT-02: the trace is physically in PostgreSQL (SELECT, not the heap)", async () => {
    const ctx = ctxFor();
    const { res } = await governedRun(ctx);
    const runs = await plane.pool.query("SELECT status FROM runs WHERE run_id = $1 AND tenant_id = $2", [res.runId, ctx.tenantId]);
    assert.equal(runs.rowCount, 1, "exactly one physical run row");
    assert.equal(runs.rows[0].status, "COMPLETED");
    const seqs = (await plane.pool.query("SELECT run_seq FROM run_events WHERE run_id = $1 ORDER BY run_seq", [res.runId]))
      .rows.map((r) => Number(r.run_seq));
    assert.equal(seqs[0], 1, "per-run sequence physically starts at 1");
    for (let i = 1; i < seqs.length; i++) assert.equal(seqs[i], seqs[i - 1] + 1, "contiguous physical run_seq");
    assert.ok(seqs.length >= 8, "the governed lifecycle journalled many events");
  });

  real("F29-RT-03: no prompt / secret persisted in the durable events (§16)", async () => {
    const ctx = ctxFor();
    const { res } = await governedRun(ctx);
    const v = await verifyDurableExecution(plane.store, ctx, res.runId);
    assert.equal(v.ok, true);
    assert.equal(v.checks.noSecretLeak, true);
    const payloads = (await plane.pool.query("SELECT payload::text AS p FROM run_events WHERE run_id = $1", [res.runId]))
      .rows.map((r) => String(r.p));
    const blob = payloads.join("|").toLowerCase();
    assert.ok(!blob.includes("postgresql://"), "no connection string persisted");
    assert.ok(!blob.includes("sk-abc"), "no credential marker persisted");
    assert.ok(!blob.includes("what is the secret"), "raw prompt never persisted");
  });

  real("F29-RT-04: cross-tenant durable read is refused by real RLS", async () => {
    const ctx = ctxFor();
    const { res } = await governedRun(ctx);
    const foreign = ctxFor({ tenantId: `f29-real-foreign-${SUFFIX}`, traceId: `trace-f29-real-foreign-${SUFFIX}` });
    const v = await verifyDurableExecution(plane.store, foreign, res.runId);
    assert.equal(v.ok, false);
    assert.ok(["TENANT_DENY", "RUN_NOT_FOUND"].includes(v.code), `foreign tenant denied, got ${v.code}`);
  });

  real("F29-RT-05: idempotent replay maps to ONE durable run on real PG", async () => {
    const ctx = ctxFor();
    const first = await governedRun(ctx);
    assert.equal(first.res.status, "OK");
    const second = await governedRun(ctx); // same idempotency key => replay
    assert.equal(second.res.replay, true, "the second call replays, never re-infers");
    assert.equal(second.res.runId, first.res.runId);
    const c = Number((await plane.pool.query("SELECT COUNT(*)::int AS c FROM runs WHERE tenant_id = $1 AND idempotency_key = $2", [ctx.tenantId, `idem-f29-real-${SUFFIX}`])).rows[0].c);
    assert.equal(c, 1, "one physical run for one idempotency key");
  });
});

/* ----------------------------- classification --------------------------- */

describe("F29-RT — honest PostgreSQL availability classification (§31)", () => {
  it("records BLOCKED faithfully and never claims a durable real proof without a server", () => {
    if (BLOCKED) {
      assert.ok(typeof BLOCKED === "string" && BLOCKED.startsWith("BLOCKED"), "BLOCKED recorded, not faked");
      assert.ok(!BLOCKED.includes("postgresql://") && !BLOCKED.includes("postgres://"), "no connection string leaked (§16)");
      return;
    }
    assert.ok(plane, "a live plane is connected when not BLOCKED");
  });
});

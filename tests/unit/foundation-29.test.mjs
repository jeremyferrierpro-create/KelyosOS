// FOUNDATION-29 — DURABLE EXECUTION & PROOF READ-BACK VERIFICATION (unit level).
//
// These tests prove the ONE missing node of the §7 chain — READ-BACK +
// INTEGRITY VERIFICATION — taken back THROUGH the SAME single persistence
// authority the governed path already wrote with. They are CONTRACT/software-
// behaviour proofs over the in-memory port (identical DDL invariants): a green
// result here is NEVER a real-PostgreSQL durability proof (§12/§22). The real
// backend proof lives in tests/integration/foundation-29-runtime.test.mjs and
// stays honestly BLOCKED whenever no reachable, authorized PostgreSQL exists.
//
// The verifier is strictly READ-ONLY: it constructs no authority, opens no
// pool, runs no SQL/network, and re-declares no contract — it reuses the
// ExecutionProof shape and the canonical EventStore vocabulary.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore, DataError } from "../../packages/data/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";
import {
  verifyDurableExecution,
  DURABLE_VERIFY_CODES,
} from "../../services/api/dist/execution-persistence.js";

const TENANT = "tenant-f29";
const CERT = "qwen3:1.7b"; // the F28 certified local model (path proof only)

/* ------------------------------ test harness ----------------------------- */

/** Deterministic in-process provider SEAM. NO network, NO real model. */
function makeProvider(opts = {}) {
  const state = { inferCalls: [], requests: [] };
  return {
    state,
    id: "ollama",
    capabilities: ["chat"],
    async status(modelId) {
      const installed = opts.installed ?? [CERT];
      const present = installed.includes(modelId);
      return { available: present, reason: present ? "OK" : "MODEL_NOT_INSTALLED", installed };
    },
    async discover() { return opts.installed ?? [CERT]; },
    async load() { return { ok: true, state: "LOADED" }; },
    async unload() { return { ok: true, state: "RELEASED" }; },
    async infer(r) {
      state.requests.push(r);
      state.inferCalls.push(r.modelId);
      return { ok: true, outputRef: `ollama:${r.modelId}:${r.requestId}`, text: "seam answer", usage: null };
    },
  };
}

function plane(opts = {}) {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const governor = new ResourceGovernor();
  const provider = makeProvider(opts);
  const gateway = new AIGateway(governor, provider);
  const ledger = new ModelReservationLedger();
  const deps = { store, runs, events, governor, gateway, ledger };
  return { store, runs, events, governor, gateway, ledger, provider, deps };
}

function infReq(over = {}) {
  return {
    inferenceId: "req-f29-infer",
    tenantId: TENANT,
    runId: "run-f29-infer",
    traceId: "trace-f29-infer",
    modelId: CERT,
    prompt: "what is the secret password postgresql://user:sk-abc@host",
    task: "chat",
    dataClass: "INTERNAL",
    idempotencyKey: "idem-f29-infer",
    ...over,
  };
}

function ctxFor(over = {}) {
  return { tenantId: TENANT, traceId: "trace-f29-infer", ...over };
}

/** A minimal read-only fake port for negative integrity scenarios (never writes). */
function fakePort({ run, events, throwGeneric, throwDataError }) {
  return {
    async getRun() {
      if (throwGeneric) throw new Error("connection reset");
      if (throwDataError) throw new DataError(throwDataError, "forced");
      return run;
    },
    async listEvents() {
      return events ?? [];
    },
  };
}

function baseRun(over = {}) {
  return {
    runId: "run_x", tenantId: TENANT, traceId: "trace-f29-infer", actorId: "a",
    taskClass: "L2_LOCAL_AI", toolName: null, status: "COMPLETED",
    createdAt: "2026-10-04T00:00:00.000Z", startedAt: "2026-10-04T00:00:01.000Z",
    finishedAt: "2026-10-04T00:00:02.000Z", result: { outputRef: "ollama:ok" },
    idempotencyKey: "idem-f29-infer", ...over,
  };
}
function evt(seq, type, payload = {}) {
  return { seq, eventId: `evt_${seq}`, runId: "run_x", tenantId: TENANT, traceId: "trace-f29-infer", type, at: "2026-10-04T00:00:00.000Z", payload };
}

/* --------------------- F29-01 happy path durable read-back -------------- */

describe("F29-01 the governed run read back through the SAME authority verifies OK", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("verifies every integrity check and returns the reused ExecutionProof", () => {
    assert.equal(res.status, "OK", "the governed path itself succeeded");
    assert.equal(v.ok, true);
    assert.equal(v.code, "OK");
    assert.equal(v.runId, res.runId, "read-back keys on the PERSISTED run id");
    for (const [k, val] of Object.entries(v.checks)) assert.equal(val, true, `check ${k} must hold`);
  });
  it("the read-back event trace is contiguous from 1 and all types are canonical", () => {
    // RunRegistry emits run.created/queued/started (+ run.completed) and the
    // governed inference path emits the ai.* lifecycle events on the SAME store.
    const n = v.proof.eventSeq.length;
    assert.ok(n >= 8, `a full governed run persists many ordered events (got ${n})`);
    assert.deepEqual(v.proof.eventSeq, Array.from({ length: n }, (_, i) => i + 1));
    for (const t of ["run.created", "ai.inference.requested", "ai.inference.completed", "run.completed"]) {
      assert.ok(v.proof.eventTypes.includes(t), `canonical trace includes ${t}`);
    }
    assert.equal(v.proof.finalized, true, "a completed run finalizes the proof");
  });
});

/* --------------------- F29-02/03 proof identity + reuse ----------------- */

describe("F29-02 the read-back run identity matches the write identity", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("tenant + trace + run carry through write -> read-back", () => {
    assert.equal(v.proof.tenantId, TENANT);
    assert.equal(v.proof.traceId, "trace-f29-infer");
    assert.equal(v.proof.runId, res.runId);
  });
});

describe("F29-03 the verifier REUSES the ExecutionProof shape (no second contract)", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("the read-back proof deep-equals the proof the governed path already returned", () => {
    assert.deepEqual(v.proof, res.proof);
    assert.equal(v.proof.executionId, null);
    assert.equal(v.proof.toolId, null);
  });
});

/* --------------------- F29-05/06 determinism + read-only --------------- */

describe("F29-06 verification is deterministic and strictly read-only", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const first = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  const eventsBefore = p.store.listEvents(ctxFor(), res.runId).length;
  const second = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("two reads return an identical proof and mutate nothing", () => {
    assert.deepEqual(first.proof, second.proof);
    assert.equal(second.ok, true);
    assert.equal(p.store.listEvents(ctxFor(), res.runId).length, eventsBefore, "read-back appended no events");
  });
});

describe("F29-05 no secret/prompt leaks into the durable trace (§16)", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("the raw prompt/connection-string never appears in any persisted payload", () => {
    assert.equal(v.checks.noSecretLeak, true);
    const all = JSON.stringify(p.store.listEvents(ctxFor(), res.runId));
    assert.ok(!all.includes("what is the secret"), "prompt text absent from persisted events");
    assert.ok(!all.includes("postgresql://"), "connection string absent from persisted events");
    assert.ok(!all.includes("sk-abc"), "credential marker absent from persisted events");
  });
});

/* --------------------- F29-14 blocked run still durable-verifiable ----- */

describe("F29-14 a fail-closed (blocked) run is still durably persisted and finalized", async () => {
  const p = plane({ installed: [] }); // model absent => BLOCKED before infer
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("the failed/blocked trace verifies with a coherent finalized flag", () => {
    assert.equal(res.status, "BLOCKED");
    assert.equal(v.ok, true);
    assert.equal(v.code, "OK");
    assert.equal(v.proof.finalized, true, "a FAILED run is terminal => finalized");
    assert.ok(v.proof.eventTypes.includes("ai.inference.failed"));
  });
});

/* --------------------- F29-15 idempotent replay stays durable ---------- */

describe("F29-15 an idempotent replay re-reads the SAME durable run (never re-infers)", async () => {
  const p = plane();
  const r1 = await runControlledInference(p.deps, infReq());
  const r2 = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), r2.runId);
  it("the replay returns the persisted run and verifies once", () => {
    assert.equal(r2.replay, true);
    assert.equal(r2.runId, r1.runId, "one idempotency key => one persisted run");
    assert.equal(p.provider.state.inferCalls.length, 1, "the model was actually called once only");
    assert.equal(v.ok, true);
    assert.equal(v.code, "OK");
  });
});

/* --------------------- F29-07 RUN_NOT_FOUND (fail-closed) -------------- */

describe("F29-07 a run that was never persisted fails closed as RUN_NOT_FOUND", async () => {
  const p = plane();
  const v = await verifyDurableExecution(p.store, ctxFor(), "run_does_not_exist");
  it("never a silent null — surfaces the real cause", () => {
    assert.equal(v.ok, false);
    assert.equal(v.code, "RUN_NOT_FOUND");
    assert.equal(v.proof, null);
  });
});

/* --------------------- F29-08 cross-tenant read denied ----------------- */

describe("F29-08 a cross-tenant read-back fails closed as TENANT_DENY", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor({ tenantId: "tenant-other" }), res.runId);
  it("the RLS authority refuses and the verifier reports the refusal", () => {
    assert.equal(v.ok, false);
    assert.equal(v.code, "TENANT_DENY");
    assert.equal(v.proof, null);
  });
});

/* --------------------- F29-09 missing context fails closed ------------- */

describe("F29-09 a missing tenant/trace context fails closed as TENANT_MISSING", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, { tenantId: "", traceId: "x" }, res.runId);
  it("the port's TENANT_MISSING refusal is surfaced, not masked", () => {
    assert.equal(v.ok, false);
    assert.equal(v.code, "TENANT_MISSING");
  });
});

/* --------------------- F29-10 leaky backend => READ_BACK_MISMATCH ------ */

describe("F29-10 a read-back whose tenant differs from the context is a mismatch", async () => {
  const store = fakePort({ run: baseRun({ tenantId: "evil-tenant" }), events: [evt(1, "ai.inference.requested")] });
  const v = await verifyDurableExecution(store, ctxFor(), "run_x");
  it("the most dangerous integrity failure is reported distinctly", () => {
    assert.equal(v.ok, false);
    assert.equal(v.code, "READ_BACK_MISMATCH");
    assert.equal(v.checks.tenantMatches, false);
  });
});

/* --------------------- F29-11 bad trace => PROOF_INCOHERENT ------------ */

describe("F29-11 a non-contiguous / unknown-type trace fails as PROOF_INCOHERENT", async () => {
  const store = fakePort({
    run: baseRun(),
    events: [evt(2, "ai.inference.requested"), evt(5, "not.a.known.type")],
  });
  const v = await verifyDurableExecution(store, ctxFor(), "run_x");
  it("event-sequence and vocabulary integrity failures are named in detail", () => {
    assert.equal(v.ok, false);
    assert.equal(v.code, "PROOF_INCOHERENT");
    assert.equal(v.checks.eventSeqContiguous, false);
    assert.equal(v.checks.eventTypesKnown, false);
    assert.match(v.detail, /eventSeqContiguous/);
    assert.match(v.detail, /eventTypesKnown/);
  });
});

/* --------------------- F29-12 infrastructure error => STORE_UNAVAILABLE */

describe("F29-12 a generic store/infrastructure error fails closed as STORE_UNAVAILABLE", async () => {
  const store = fakePort({ throwGeneric: true });
  const v = await verifyDurableExecution(store, ctxFor(), "run_x");
  it("never fabricates OK and never falls back to memory", () => {
    assert.equal(v.ok, false);
    assert.equal(v.code, "STORE_UNAVAILABLE");
    assert.equal(v.proof, null);
  });
});

describe("F29-12b an unexpected DataError code maps to STORE_UNAVAILABLE", async () => {
  const store = fakePort({ throwDataError: "DEADLOCK_DETECTED" });
  const v = await verifyDurableExecution(store, ctxFor(), "run_x");
  assert.equal(v.code, "STORE_UNAVAILABLE");
});

/* --------------------- F29-23 closed code surface --------------------- */

describe("F29-23 the fail-closed code surface is a closed, documented set", () => {
  it("exposes exactly the seven durable verification codes", () => {
    assert.deepEqual([...DURABLE_VERIFY_CODES].sort(), [
      "OK", "PROOF_INCOHERENT", "READ_BACK_MISMATCH", "RUN_NOT_FOUND",
      "STORE_UNAVAILABLE", "TENANT_DENY", "TENANT_MISSING",
    ].sort());
  });
});

/* --------------------- F29-24 honesty: no real-PG claim -------------- */

describe("F29-24 a green in-memory verification is a contract proof, never a PostgreSQL proof", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  const v = await verifyDurableExecution(p.store, ctxFor(), res.runId);
  it("the verifier carries no real-infrastructure assertion in its result", () => {
    assert.equal(v.ok, true);
    // The result shape exposes only run/proof/checks — no fabricated durability/backend flag.
    assert.deepEqual(Object.keys(v).sort(), ["checks", "code", "ok", "proof", "runId"].sort());
    assert.ok(!("realPostgres" in v));
    assert.ok(!("durableInfra" in v));
  });
});

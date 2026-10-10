// FOUNDATION-07 E2E — AI DEMAND & RESOURCE GOVERNOR plane over real HTTP.
// Proves the mission §15 network-facing scenarios end to end with ZERO model
// inference: a demand is classified deterministically, recorded on the ONE
// existing event stream, and (for a model-requiring level) RESERVED then
// RELEASED to prove the single-slot gate — yet the AI Gateway is NEVER called.
// The primary NO-LLM witnesses are result.aiGateway === "NOT_CALLED" and
// runtime gatewayCalls === 0 on /api/ai/state. The external Ollama /api/ps
// zero-model-at-boot check is PROVEN when reachable and UNKNOWN when offline;
// no server is installed or simulated. (F07-20 boot, F07-24/25 trace+proof,
// F07-28 regression, plus denied / missing-tenant / idempotence replay.)
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;
const CTX = { tenantId: "tenant-A", traceId: "trace-f07" };

async function post(path, payload) {
  const res = await fetch(base() + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}
async function get(path) {
  const res = await fetch(base() + path);
  return { status: res.status, body: await res.json() };
}
// External witness only: reports whether an Ollama server has any model loaded.
// null => not reachable (UNKNOWN); [] => reachable and empty (PROVEN zero).
async function loadedModels() {
  try {
    const res = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return (await res.json()).models ?? null;
  } catch {
    return null;
  }
}
function demand(overrides = {}) {
  return {
    ...CTX,
    capability: "summarize",
    requestedLevel: "L2_LOCAL_AI",
    reason: "user request",
    inputClass: "INTERNAL",
    outputClass: "INTERNAL",
    sensitivity: "LOW",
    latencyClass: "standard",
    externalAllowed: false,
    ...overrides,
  };
}

describe("FOUNDATION-07 E2E — AI demand plane (no LLM)", () => {
  before(async () => {
    // FOUNDATION-35: AI demand plane (NO-LLM-FIRST determinism). NOT a PostgreSQL
    // proof. Pin to a fresh in-memory store; the real provider (Ollama) is
    // DB-independent and stays wired. Ambient DATABASE_URL must not flip the store.
    svc = await startService(0, { env: deterministicEnv() });
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("F07-20: zero model at boot — no model loaded, gateway never called", async () => {
    const h = await get("/api/health");
    assert.equal(h.status, 200);
    assert.equal(h.body.boot.modelsLoaded.length, 0, "boot reports no resident model");
    assert.equal(h.body.boot.zeroModelAtBoot, true);
    assert.equal(h.body.boot.gatewayCallsAtBoot, 0, "gateway untouched at boot");
    assert.equal(h.body.boot.llmGenerateCallsAtBoot, 0);
    // External witness: PROVEN when Ollama reachable, otherwise UNKNOWN. We
    // never upgrade UNKNOWN to PASS; boot.proof already reflects the local view.
    const ps = await loadedModels();
    if (ps !== null) {
      assert.equal(ps.length, 0, "external Ollama confirms zero loaded models");
    }
  });

  it("F07-24/25: a model-requiring demand records ai.* trace + proof, reserves+releases, gateway NOT_CALLED", async () => {
    const res = await post("/api/ai/demand", demand({ runId: "run-f07-l2" }));
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.decision.level, "L2_LOCAL_AI");
    assert.equal(res.body.decision.aiRequired, true);
    assert.equal(res.body.aiGateway, "NOT_CALLED", "engine classifies, never infers");
    assert.equal(res.body.reservation.outcome, "RESERVED");
    assert.ok(res.body.proof, "proof assembled from persisted rows");
    assert.equal(res.body.proof.finalized, true);
    const types = res.body.proof.eventTypes;
    for (const t of ["ai.demand.created", "ai.demand.decided", "ai.resource.reserved", "ai.model.released"]) {
      assert.ok(types.includes(t), `event ${t} recorded`);
    }
    // After release the single slot is free again, and the gateway was never touched.
    const st = await get("/api/ai/state");
    assert.equal(st.body.gatewayCalls, 0, "AI plane never calls the gateway");
    assert.equal(st.body.aiGateway, "NOT_CALLED");
    assert.equal(st.body.reservation.concurrency, 0, "slot released, never stuck");
    assert.equal(st.body.reservation.maxConcurrency, 1, "single AI slot");
  });

  it("F07-28: regression — a deterministic (L0) demand closes OK with no reservation, gateway NOT_CALLED", async () => {
    const res = await post("/api/ai/demand", demand({ runId: "run-f07-l0", capability: "clock", requestedLevel: "L0_DIRECT" }));
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.decision.level, "L0_DIRECT");
    assert.equal(res.body.decision.aiRequired, false);
    assert.equal(res.body.reservation, null, "no model reservation on the deterministic path");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    assert.ok(res.body.proof.eventTypes.includes("ai.demand.decided"));
  });

  it("F07: an unknown capability is denied fail-closed (no reservation), gateway NOT_CALLED", async () => {
    const res = await post("/api/ai/demand", demand({ runId: "run-f07-deny", capability: "frobnicate" }));
    assert.equal(res.status, 400); // INVALID_INPUT
    assert.equal(res.body.ok, false);
    assert.equal(res.body.decision.level, "L4_DENIED");
    assert.equal(res.body.reservation, null);
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    assert.ok(res.body.proof.eventTypes.includes("ai.demand.denied"));
  });

  it("F07 §11: a demand without tenant is rejected before any run is created", async () => {
    const res = await post("/api/ai/demand", demand({ tenantId: "" }));
    assert.equal(res.status, 401); // UNAUTHORIZED (fail-closed identity gate)
    assert.equal(res.body.ok, false);
    assert.equal(res.body.runId, null, "no run is created without a tenant");
    assert.equal(res.body.proof, null);
  });

  it("F07 §14: the same demand key replays the settled run (no double event)", async () => {
    const first = await post("/api/ai/demand", demand({ runId: "run-f07-idem", capability: "clock", requestedLevel: "L0_DIRECT" }));
    assert.equal(first.status, 200);
    assert.equal(first.body.replay, false);
    const runsAfter = (await get("/api/health")).body.store.runs;

    const second = await post("/api/ai/demand", demand({ runId: "run-f07-idem", capability: "clock", requestedLevel: "L0_DIRECT" }));
    assert.equal(second.status, 200);
    assert.equal(second.body.replay, true, "same key -> replay");
    assert.equal(second.body.runId, first.body.runId);
    const runsNow = (await get("/api/health")).body.store.runs;
    assert.equal(runsNow, runsAfter, "no second run created for a replayed demand");
  });
});

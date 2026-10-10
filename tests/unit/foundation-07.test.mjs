// FOUNDATION-07 unit — AI DEMAND & RESOURCE GOVERNOR (deterministic, NO LLM).
// Covers mission §15 F07-01..18, 22, 23, and the persistence-facing invariants
// (idempotence F07-26, tenant isolation F07-27) on the in-memory backend (the
// SAME authority chain as production, no parallel system). Nothing here loads a
// model, calls the gateway, or touches the network.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateAiDemand,
  validateAiDemandContext,
  newDemandId,
} from "../../packages/contracts/dist/index.js";
import {
  classifyAiDemand,
  ModelLifecycle,
  ModelReservationLedger,
  assertTransition,
  canTransition,
  listModels,
  getModel,
  modelCapabilities,
  isCertified,
  certifyModel,
  estimateVramMiB,
  measuredVramMiB,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { evaluateAiDemand } from "../../services/api/dist/ai-engine.js";

const CTX = { tenantId: "tenant-A", runId: "run-A", traceId: "trace-A" };

function demand(overrides = {}) {
  return {
    demandId: newDemandId(),
    ...CTX,
    capability: "summarize",
    requestedLevel: "L2_LOCAL_AI",
    reason: "user request",
    inputClass: "INTERNAL",
    outputClass: "INTERNAL",
    sensitivity: "LOW",
    latencyClass: "standard",
    estimatedTokens: 512,
    estimatedVramMiB: null,
    externalAllowed: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("F07 §1 AI Demand contract", () => {
  it("F07-01: a well-formed demand validates; a malformed one fails closed", () => {
    assert.equal(validateAiDemand(demand()).ok, true);
    const bad = validateAiDemand({ ...demand(), capability: "", sensitivity: "EXTREME", externalAllowed: "yes" });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => e.startsWith("INVALID_DEMAND")));
  });

  it("F07-01b: context gate requires tenant + run + trace", () => {
    assert.equal(validateAiDemandContext(demand()).ok, true);
    assert.ok(validateAiDemandContext({ ...demand(), tenantId: "" }).errors.some((e) => e.startsWith("TENANT_MISSING")));
    assert.ok(validateAiDemandContext({ ...demand(), runId: "" }).errors.some((e) => e.startsWith("RUN_MISSING")));
    assert.ok(validateAiDemandContext({ ...demand(), traceId: "" }).errors.some((e) => e.startsWith("TRACE_MISSING")));
  });
});

describe("F07 §2 deterministic classification (never a model)", () => {
  it("F07-02: clock -> L0_DIRECT, aiRequired false", () => {
    const d = classifyAiDemand(demand({ capability: "clock", requestedLevel: "L0_DIRECT" }));
    assert.equal(d.level, "L0_DIRECT");
    assert.equal(d.aiRequired, false);
    assert.equal(d.taskClass, "L0_DIRECT");
  });

  it("F07-03: math -> L1_DETERMINISTIC_TOOL, aiRequired false", () => {
    const d = classifyAiDemand(demand({ capability: "math" }));
    assert.equal(d.level, "L1_DETERMINISTIC_TOOL");
    assert.equal(d.aiRequired, false);
    assert.equal(d.taskClass, "L1_LOCAL");
  });

  it("F07-04: summarize -> L2_LOCAL_AI, aiRequired true", () => {
    const d = classifyAiDemand(demand({ capability: "summarize" }));
    assert.equal(d.level, "L2_LOCAL_AI");
    assert.equal(d.aiRequired, true);
    assert.equal(d.taskClass, "L2_LOCAL_AI");
  });

  it("F07-05: analyze with explicit consent -> L3_EXTERNAL_AI", () => {
    const d = classifyAiDemand(
      demand({ capability: "analyze", externalAllowed: true, externalOptIn: true, redacted: true, inputClass: "INTERNAL", sensitivity: "LOW" }),
    );
    assert.equal(d.level, "L3_EXTERNAL_AI");
    assert.equal(d.aiRequired, true);
  });

  it("F07-06: unknown capability is denied, never guessed", () => {
    const d = classifyAiDemand(demand({ capability: "frobnicate" }));
    assert.equal(d.level, "L4_DENIED");
    assert.equal(d.reason, "UNKNOWN_CAPABILITY_DENY");
    assert.equal(d.aiRequired, false);
  });

  it("F07-07: missing tenant -> DENY (fail closed)", () => {
    const d = classifyAiDemand(demand({ tenantId: "" }));
    assert.equal(d.level, "L4_DENIED");
    assert.equal(d.reason, "TENANT_MISSING");
  });

  it("F07-08: missing run -> DENY", () => {
    const d = classifyAiDemand(demand({ runId: "" }));
    assert.equal(d.reason, "RUN_MISSING");
    assert.equal(d.level, "L4_DENIED");
  });

  it("F07-09: missing trace -> DENY", () => {
    const d = classifyAiDemand(demand({ traceId: "" }));
    assert.equal(d.reason, "TRACE_MISSING");
  });

  it("F07-10: policy denial forces L4", () => {
    const d = classifyAiDemand(demand({ capability: "summarize" }), { policyAllowLocal: false });
    assert.equal(d.level, "L4_DENIED");
    assert.equal(d.reason, "POLICY_DENIED_LOCAL");
  });

  it("F07-22: external AI requires explicit opt-in", () => {
    const d = classifyAiDemand(demand({ capability: "analyze", externalAllowed: true, externalOptIn: false }));
    assert.equal(d.level, "L4_DENIED");
    assert.equal(d.reason, "EXTERNAL_OPTIN_REQUIRED");
  });

  it("F07-23: sensitive data over external provider is denied", () => {
    const d = classifyAiDemand(
      demand({ capability: "analyze", externalAllowed: true, externalOptIn: true, redacted: true, sensitivity: "HIGH" }),
    );
    assert.equal(d.level, "L4_DENIED");
    assert.equal(d.reason, "PRIVACY_GATE_DENY");
  });
});

describe("F07 §3 model registry (certification + VRAM honesty)", () => {
  it("F07-11: the registry lists certified models with capabilities", () => {
    assert.equal(listModels().length >= 3, true);
    assert.equal(isCertified("lfm2.5-2.6b-q4_k_m"), true);
    assert.ok(modelCapabilities("moondream:1.8b").includes("vision"));
    assert.equal(getModel("nomic-embed-text").provider, "local");
  });

  it("F07-12: a CANDIDATE cannot become CERTIFIED implicitly", () => {
    assert.equal(isCertified("llama3.1:8b"), false);
    assert.throws(() => certifyModel("llama3.1:8b"), (e) => e.code === "MODEL_CERTIFICATION_REFUSED");
    // An already-certified model is returned unchanged (no downgrade churn).
    assert.equal(certifyModel("lfm2.5-2.6b-q4_k_m").certification, "CERTIFIED");
  });

  it("F07-13: a registry estimate is never a measured runtime VRAM (UNKNOWN)", () => {
    assert.equal(estimateVramMiB("llama3.1:8b"), 4900); // planning estimate exists
    const m = measuredVramMiB("llama3.1:8b"); // no real measurement has run
    assert.equal(m.value, null);
    assert.equal(m.source, "UNKNOWN");
  });
});

describe("F07 §6 model lifecycle (invalid transitions refused)", () => {
  it("F07-18: UNLOADED -> BUSY is refused; the legal path is enforced", () => {
    assert.equal(canTransition("UNLOADED", "BUSY"), false);
    assert.throws(() => assertTransition("UNLOADED", "BUSY"), (e) => e.code === "ILLEGAL_LIFECYCLE_TRANSITION");
    const lc = new ModelLifecycle("lfm2.5-2.6b-q4_k_m");
    assert.equal(lc.current(), "UNLOADED");
    assert.throws(() => lc.reserve(), (e) => e.code === "ILLEGAL_LIFECYCLE_TRANSITION"); // BUSY before load
    lc.beginLoad();
    lc.markReady();
    lc.reserve(); // READY -> BUSY valid
    assert.equal(lc.current(), "BUSY");
    lc.completeExecution(); // BUSY -> READY
    lc.beginRelease();
    lc.finishRelease();
    assert.equal(lc.current(), "UNLOADED");
  });
});

describe("F07 §4/§5 reservation ledger (single slot, never stuck)", () => {
  it("F07-14: an idle slot reserves exactly one local model", () => {
    const ledger = new ModelReservationLedger();
    const r = ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m" });
    assert.equal(r.outcome, "RESERVED");
    assert.equal(ledger.state().concurrency, 1);
    assert.equal(ledger.state().maxConcurrency, 1);
    assert.equal(ledger.state().residentModel, "lfm2.5-2.6b-q4_k_m");
  });

  it("F07-15: a second local request while busy is DEFERRED (exclusive swap)", () => {
    const ledger = new ModelReservationLedger();
    ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m" });
    const second = ledger.reserve({ demand: demand({ runId: "run-B" }), modelId: "nomic-embed-text" });
    assert.equal(second.outcome, "DEFERRED");
    assert.equal(ledger.state().concurrency, 1, "still one active slot");
  });

  it("F07-16: the slot is RELEASED on success", async () => {
    const ledger = new ModelReservationLedger();
    const r = ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m" });
    const out = await ledger.execute(r.reservationId, "tenant-A", async () => "done");
    assert.equal(out.ok, true);
    assert.equal(out.value, "done");
    assert.equal(ledger.state().concurrency, 0);
    assert.equal(ledger.state().residentModel, null);
    assert.ok(ledger.get(r.reservationId).releasedAt);
  });

  it("F07-17: the slot is RELEASED on failure (never left blocked)", async () => {
    const ledger = new ModelReservationLedger();
    const r = ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m" });
    const out = await ledger.execute(r.reservationId, "tenant-A", async () => {
      throw new Error("boom");
    });
    assert.equal(out.ok, false);
    assert.equal(ledger.state().concurrency, 0, "error must free the single slot");
  });

  it("F07-27: a reservation is tenant-bound (cross-tenant execution denied)", async () => {
    const ledger = new ModelReservationLedger();
    const r = ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m" });
    const out = await ledger.execute(r.reservationId, "tenant-B", async () => "x");
    assert.equal(out.ok, false);
    assert.equal(out.error, "TENANT_DENY");
  });

  it("F07 §14: the same idempotency key replays the same reservation (no double reserve)", () => {
    const ledger = new ModelReservationLedger();
    const a = ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m", idempotencyKey: "k-1" });
    const b = ledger.reserve({ demand: demand(), modelId: "lfm2.5-2.6b-q4_k_m", idempotencyKey: "k-1" });
    assert.equal(a.reservationId, b.reservationId);
    assert.equal(ledger.state().concurrency, 1);
  });

  it("F07 §5: a missing tenant/run/trace denies the reservation fail-closed", () => {
    const ledger = new ModelReservationLedger();
    const denied = ledger.reserve({ demand: demand({ tenantId: "" }), modelId: "lfm2.5-2.6b-q4_k_m" });
    assert.equal(denied.outcome, "DENIED");
    assert.equal(ledger.state().concurrency, 0);
  });
});

describe("F07 §13/§14 AI engine (trace + proof + durable idempotence)", () => {
  function plane() {
    const store = new DataStore();
    return { store, runs: new RunRegistry(store), events: new EventStore(store), deps: null };
  }

  it("F07-26: a repeated demand key replays the settled run without a second run", async () => {
    const { store, runs, events } = plane();
    const deps = { store, runs, events };
    const d = demand({ runId: "run-idem-1", capability: "clock", requestedLevel: "L0_DIRECT" });
    const first = await evaluateAiDemand(deps, d);
    assert.equal(first.ok, true);
    assert.equal(first.replay, false);
    const runsAfterFirst = store.counts().runs;

    const second = await evaluateAiDemand(deps, d);
    assert.equal(second.replay, true, "same key -> replay");
    assert.equal(second.runId, first.runId);
    assert.equal(store.counts().runs, runsAfterFirst, "no second run created");
  });

  it("F07-25: a model-requiring demand reserves + releases with an ai.* event trace and a finalized proof", async () => {
    const { store, runs, events } = plane();
    const deps = { store, runs, events };
    const res = await evaluateAiDemand(deps, demand({ runId: "run-l2-1", capability: "summarize" }));
    assert.equal(res.decision.level, "L2_LOCAL_AI");
    assert.equal(res.aiGateway, "NOT_CALLED", "the engine never invokes a model");
    assert.ok(res.proof, "proof assembled from persisted rows");
    assert.equal(res.proof.finalized, true);
    const types = res.proof.eventTypes;
    assert.ok(types.includes("ai.demand.created"), "ai.demand.created recorded");
    assert.ok(types.includes("ai.demand.decided"), "ai.demand.decided recorded");
    assert.ok(types.includes("ai.resource.reserved"), "single-slot reservation recorded");
    assert.ok(types.includes("ai.model.released"), "slot released after the (non-executed) reservation");
    assert.equal(res.reservation.outcome, "RESERVED");
    assert.ok(store.counts().events > 0);
  });

  it("F07: a denied demand records ai.demand.denied and never reserves", async () => {
    const { store, runs, events } = plane();
    const deps = { store, runs, events };
    const res = await evaluateAiDemand(deps, demand({ runId: "run-denied-1", capability: "frobnicate" }));
    assert.equal(res.decision.level, "L4_DENIED");
    assert.equal(res.ok, false);
    assert.equal(res.reservation, null);
    assert.ok(res.proof.eventTypes.includes("ai.demand.denied"));
  });

  it("F07 §11: a demand without tenant produces no run and fails closed", async () => {
    const { store, runs, events } = plane();
    const deps = { store, runs, events };
    const res = await evaluateAiDemand(deps, demand({ tenantId: "" }));
    assert.equal(res.ok, false);
    assert.equal(res.runId, null);
    assert.equal(store.counts().runs, 0);
  });
});

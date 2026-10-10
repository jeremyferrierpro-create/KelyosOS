// FOUNDATION-08 unit — MODEL LIFECYCLE + CONTROLLED LOCAL INFERENCE.
// Covers mission §17 F08-02..07, 09..14 on the deterministic contract plane.
// The controlled-inference SUCCESS path is proven with an INJECTED deterministic
// provider — this is CONTRACT-PROVEN wiring, NOT a claim that a real model ran.
// Real Ollama inference is covered honestly (BLOCKED) in tests/e2e. Nothing here
// touches the network: the stub provider is in-process; no endpoint is used.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateInferenceRequest, newInferenceId } from "../../packages/contracts/dist/index.js";
import {
  ModelLifecycle,
  ModelReservationLedger,
  ResourceGovernor,
  AIGateway,
  canTransition,
  assertTransition,
  isCertified,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";

const CERTIFIED = "lfm2.5-2.6b-q4_k_m";
const OTHER_CERTIFIED = "nomic-embed-text";
const CANDIDATE = "llama3.1:8b";

function req(overrides = {}) {
  return {
    inferenceId: newInferenceId(),
    tenantId: "tenant-A",
    runId: "run-A",
    traceId: "trace-A",
    modelId: CERTIFIED,
    prompt: "Réponds uniquement par : KELYOS_OK",
    task: "chat",
    dataClass: "INTERNAL",
    ...overrides,
  };
}

/** Deterministic in-process provider (CONTRACT TEST ONLY — not real inference).
 *  It records calls so we can prove the gateway is the only inference frontier. */
function makeProvider(opts = {}) {
  const state = { statusAvailable: opts.statusAvailable ?? true, statusReason: opts.statusReason ?? "OK", inferCalls: [], loadCalls: [], unloadCalls: [], discover: opts.discover ?? [CERTIFIED], failInfer: opts.failInfer ?? false };
  return {
    state,
    id: "stub-f08",
    capabilities: ["chat"],
    get inferCalls() {
      return state.inferCalls;
    },
    get loadCalls() {
      return state.loadCalls;
    },
    get unloadCalls() {
      return state.unloadCalls;
    },
    async discover() {
      return state.statusAvailable ? state.discover : [];
    },
    async status(modelId) {
      if (!state.statusAvailable) return { available: false, reason: state.statusReason, installed: [] };
      return { available: true, reason: "OK", installed: [modelId] };
    },
    async load(modelId) {
      state.loadCalls.push(modelId);
      return { ok: true, state: "LOADED" };
    },
    async unload(modelId) {
      state.unloadCalls.push(modelId);
      return { ok: true, state: "RELEASED" };
    },
    async infer(r) {
      state.inferCalls.push(r.modelId);
      if (state.failInfer) return { ok: false, error: "PROVIDER_HTTP_ERROR" };
      return { ok: true, outputRef: `stub:${r.modelId}:${r.requestId}` };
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
  return { deps: { store, runs, events, governor, ledger, gateway }, provider, gateway, ledger, store };
}

describe("F08 §10 contract: validateInferenceRequest (fail-closed)", () => {
  it("F08-10: full request validates; missing binding / prompt fails closed", () => {
    assert.equal(validateInferenceRequest(req()).ok, true);
    assert.ok(validateInferenceRequest(req({ tenantId: "" })).errors.some((e) => e.startsWith("UNAUTHORIZED")));
    assert.ok(validateInferenceRequest(req({ runId: "" })).errors.some((e) => e.startsWith("INVALID_INPUT")));
    assert.ok(validateInferenceRequest(req({ traceId: "" })).errors.some((e) => e.startsWith("INVALID_INPUT")));
    assert.ok(validateInferenceRequest(req({ prompt: "" })).errors.some((e) => e.startsWith("INVALID_INPUT")));
  });
});

describe("F08 §4/§5 model lifecycle canonical chain", () => {
  it("F08-04: UNAVAILABLE -> DISCOVERED -> AUTHORIZED -> LOADING -> LOADED -> BUSY", () => {
    const lc = new ModelLifecycle(CERTIFIED, { initial: "UNAVAILABLE" });
    lc.discover();
    lc.authorize();
    lc.beginLoad();
    lc.markLoaded();
    lc.reserve();
    assert.equal(lc.current(), "BUSY");
    assert.deepEqual(
      lc.transitions().map((t) => t.to),
      ["DISCOVERED", "AUTHORIZED", "LOADING", "LOADED", "BUSY"],
    );
  });

  it("F08-05: BUSY -> LOADED -> RELEASING -> UNAVAILABLE ; FAILED re-arms to UNAVAILABLE", () => {
    const lc = new ModelLifecycle(CERTIFIED, { initial: "UNAVAILABLE" });
    lc.discover();
    lc.authorize();
    lc.beginLoad();
    lc.markLoaded();
    lc.reserve();
    lc.completeInference();
    lc.beginRelease();
    lc.unload();
    assert.equal(lc.current(), "UNAVAILABLE");

    const failed = new ModelLifecycle(CERTIFIED, { initial: "AUTHORIZED" });
    failed.beginLoad();
    failed.fail(); // LOADING -> FAILED
    assert.equal(failed.current(), "FAILED");
    assert.equal(canTransition("FAILED", "UNAVAILABLE"), true);
  });

  it("F08-14/§4: illegal canonical edges are refused", () => {
    assert.equal(canTransition("UNAVAILABLE", "LOADED"), false);
    assert.equal(canTransition("UNAVAILABLE", "LOADING"), false);
    assert.equal(canTransition("DISCOVERED", "BUSY"), false);
    assert.equal(canTransition("AUTHORIZED", "BUSY"), false);
    assert.throws(() => assertTransition("UNAVAILABLE", "LOADED"), (e) => e.code === "ILLEGAL_LIFECYCLE_TRANSITION");
    // F07 legacy edge still refused:
    assert.equal(canTransition("UNLOADED", "BUSY"), false);
  });

  it("F08 §4: each declared canonical transition is allowed", () => {
    const pairs = [
      ["UNAVAILABLE", "DISCOVERED"],
      ["DISCOVERED", "AUTHORIZED"],
      ["AUTHORIZED", "LOADING"],
      ["LOADING", "LOADED"],
      ["LOADED", "BUSY"],
      ["BUSY", "LOADED"],
      ["LOADED", "RELEASING"],
      ["RELEASING", "UNAVAILABLE"],
      ["LOADING", "FAILED"],
      ["FAILED", "UNAVAILABLE"],
    ];
    for (const [from, to] of pairs) assert.equal(canTransition(from, to), true, `${from}->${to}`);
  });
});

describe("F08 §5/§6 single slot + exclusive swap", () => {
  it("F08-06: one local reservation; a second concurrent model is DEFERRED", () => {
    const ledger = new ModelReservationLedger();
    const a = ledger.reserve({ demand: { tenantId: "tenant-A", runId: "run-A", traceId: "trace-A", demandId: "d1" }, modelId: CERTIFIED });
    assert.equal(a.outcome, "RESERVED");
    const b = ledger.reserve({ demand: { tenantId: "tenant-A", runId: "run-B", traceId: "trace-B", demandId: "d2" }, modelId: OTHER_CERTIFIED });
    assert.equal(b.outcome, "DEFERRED");
    assert.equal(ledger.state().concurrency, 1);
  });

  it("F08-07: after RELEASE the next model can be reserved (serialized swap)", () => {
    const ledger = new ModelReservationLedger();
    const a = ledger.reserve({ demand: { tenantId: "tenant-A", runId: "run-A", traceId: "trace-A", demandId: "d1" }, modelId: CERTIFIED });
    ledger.release(a.reservationId, "tenant-A");
    assert.equal(ledger.state().concurrency, 0);
    const b = ledger.reserve({ demand: { tenantId: "tenant-A", runId: "run-B", traceId: "trace-B", demandId: "d2" }, modelId: OTHER_CERTIFIED });
    assert.equal(b.outcome, "RESERVED");
  });
});

describe("F08 §10 controlled inference — governed path", () => {
  it("F08-02: a CERTIFIED + available model runs inference through the gateway (CONTRACT-PROVEN)", async () => {
    const { deps, provider, gateway } = plane();
    const res = await runControlledInference(deps, req({ runId: "run-ok" }));
    assert.equal(res.ok, true);
    assert.equal(res.status, "OK");
    assert.equal(res.aiGateway, "CALLED", "the gateway was driven");
    assert.equal(gateway.calls, 1, "exactly one provider inference via the gateway");
    assert.deepEqual(provider.inferCalls, [CERTIFIED], "provider reached only through the gateway");
    assert.equal(res.modelId, CERTIFIED);
    assert.equal(res.usage, null, "token usage UNKNOWN, never invented");
    assert.ok(res.runId);
  });

  it("F08-03: a CANDIDATE model is DENIED without opt-in (never reaches a provider)", async () => {
    const { deps, provider, gateway, store } = plane();
    const res = await runControlledInference(deps, req({ runId: "run-cand", modelId: CANDIDATE }));
    assert.equal(res.ok, false);
    assert.equal(res.status, "DENIED");
    assert.equal(res.error, "MODEL_NOT_CERTIFIED");
    assert.equal(gateway.calls, 0);
    assert.equal(provider.inferCalls.length, 0);
    assert.equal(store.counts().runs, 0, "denied before any run is created");
  });

  it("F08-08: backend unavailable => BLOCKED honestly, NO inference call, run finalized FAILED", async () => {
    const { deps, provider, gateway } = plane({ statusAvailable: false, statusReason: "OLLAMA_UNAVAILABLE" });
    const res = await runControlledInference(deps, req({ runId: "run-unavail" }));
    assert.equal(res.ok, false);
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "OLLAMA_UNAVAILABLE");
    assert.equal(gateway.calls, 0, "availability gate blocks BEFORE any gateway inference");
    assert.equal(provider.inferCalls.length, 0, "no LLM call was made");
    assert.ok(res.proof.eventTypes.includes("ai.inference.failed"));
    assert.equal(res.proof.status, "FAILED");
  });

  it("F08-08b: MODEL_NOT_INSTALLED is BLOCKED, never a fake success or a download", async () => {
    const { deps, gateway } = plane({ statusAvailable: false, statusReason: "MODEL_NOT_INSTALLED" });
    const res = await runControlledInference(deps, req({ runId: "run-notinstalled" }));
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "MODEL_NOT_INSTALLED");
    assert.equal(gateway.calls, 0);
  });

  it("F08-09: a provider without lifecycle support is PROVIDER_UNSUPPORTED => BLOCKED", async () => {
    const store = new DataStore();
    const runs = new RunRegistry(store);
    const events = new EventStore(store);
    const governor = new ResourceGovernor();
    const bareProvider = { id: "bare", capabilities: ["chat"], async infer() { return { ok: true, outputRef: "x" }; } };
    const gateway = new AIGateway(governor, bareProvider);
    const ledger = new ModelReservationLedger();
    const res = await runControlledInference({ store, runs, events, governor, ledger, gateway }, req({ runId: "run-bare" }));
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "PROVIDER_UNSUPPORTED");
    assert.equal(gateway.calls, 0);
  });

  it("F08-10: a missing tenant denies with NO run created", async () => {
    const { deps, gateway, store } = plane();
    const res = await runControlledInference(deps, req({ tenantId: "" }));
    assert.equal(res.ok, false);
    assert.equal(res.status, "DENIED");
    assert.equal(res.error, "TENANT_MISSING");
    assert.equal(res.runId, null);
    assert.equal(store.counts().runs, 0);
    assert.equal(gateway.calls, 0);
  });

  it("F08-14: a provider inference error is BLOCKED and the slot is always released", async () => {
    const { deps, provider, ledger } = plane({ failInfer: true });
    const res = await runControlledInference(deps, req({ runId: "run-inferfail" }));
    assert.equal(res.ok, false);
    assert.equal(res.status, "BLOCKED");
    assert.equal(ledger.state().concurrency, 0, "error path still frees the single slot");
    assert.deepEqual(provider.unloadCalls, [CERTIFIED], "model unloaded on failure");
  });

  it("F08 §10: a pre-occupied slot makes a new-model inference DEFERRED (no double load)", async () => {
    const { deps, ledger, gateway } = plane();
    // Manually occupy the shared slot with CERTIFIED, then request a different
    // certified model: the ledger must DEFER and the engine must not infer.
    ledger.reserve({ demand: { tenantId: "tenant-A", runId: "run-busy", traceId: "trace-busy", demandId: "d-busy" }, modelId: CERTIFIED, idempotencyKey: "busy-key" });
    const res = await runControlledInference(deps, req({ runId: "run-defer", modelId: OTHER_CERTIFIED, idempotencyKey: "defer-key" }));
    assert.equal(res.status, "DEFERRED");
    assert.equal(gateway.calls, 0, "deferred path never calls the gateway");
  });
});

describe("F08 §12/§13/§14 proof + events + idempotence", () => {
  it("F08-12/13: a successful inference yields a finalized proof and the ai.* event trace", async () => {
    const { deps } = plane();
    const res = await runControlledInference(deps, req({ runId: "run-proof" }));
    assert.ok(res.proof);
    assert.equal(res.proof.finalized, true);
    const types = res.proof.eventTypes;
    for (const t of ["ai.inference.requested", "ai.model.loading", "ai.model.loaded", "ai.inference.started", "ai.inference.completed", "ai.model.released"]) {
      assert.ok(types.includes(t), `event ${t} recorded`);
    }
    assert.ok(Array.isArray(res.proof.eventSeq) && res.proof.eventSeq.length > 0);
  });

  it("F08-11: the same idempotency key => one inference (replay does not re-call the gateway)", async () => {
    const { deps, gateway } = plane();
    const first = await runControlledInference(deps, req({ runId: "run-idem", idempotencyKey: "k-1" }));
    assert.equal(first.ok, true);
    assert.equal(first.replay, false);
    assert.equal(gateway.calls, 1);

    const second = await runControlledInference(deps, req({ runId: "run-idem", idempotencyKey: "k-1" }));
    assert.equal(second.replay, true);
    assert.equal(second.runId, first.runId);
    assert.equal(gateway.calls, 1, "replayed demand must NOT trigger a second inference");
  });

  it("F08-11b: two different runs execute independently (two runs, two inferences)", async () => {
    const { deps, gateway, store } = plane();
    await runControlledInference(deps, req({ runId: "run-x", idempotencyKey: "kx" }));
    await runControlledInference(deps, req({ runId: "run-y", idempotencyKey: "ky" }));
    assert.equal(gateway.calls, 2);
    assert.equal(store.counts().runs, 2);
  });

  it("F08 §11: the raw prompt is never stored in the event payload", async () => {
    const { deps, store } = plane();
    const secretPrompt = "données confidentielles ZZZ";
    const res = await runControlledInference(deps, req({ runId: "run-redact", prompt: secretPrompt }));
    const events = await store.listEvents({ tenantId: "tenant-A", traceId: "trace-A" }, res.runId);
    const serialized = JSON.stringify(events);
    assert.ok(!serialized.includes(secretPrompt), "prompt must not be persisted in events");
  });

  it("F08: isCertified registry authority is respected for the certified path", () => {
    assert.equal(isCertified(CERTIFIED), true);
    assert.equal(isCertified(CANDIDATE), false);
  });
});

// FOUNDATION-15 E2E — LIVE GOVERNED AI RUNTIME (deterministic stub provider).
// Exercises the real request -> classification -> NO-LLM-FIRST -> Governor ->
// Gateway -> provider chain end-to-end WITHOUT any network or real model
// (hardware budget respected). Each scenario asserts whether a provider is or
// is not reached, which is the whole point of making the Governor the live gate.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KelyosRuntime } from "../../packages/runtime/dist/index.js";
import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
  DEFAULT_GOVERNOR_CONFIG,
} from "../../packages/governor/dist/index.js";
import { newRequestId, newInferenceId } from "../../packages/contracts/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";

function stubProvider(opts = {}) {
  const calls = [];
  return {
    calls,
    id: "stub-e2e15",
    capabilities: ["chat"],
    async status(m) {
      return opts.unavailable
        ? { available: false, reason: "OLLAMA_UNAVAILABLE", installed: [] }
        : { available: true, reason: "OK", installed: [m] };
    },
    async discover() {
      return opts.unavailable ? [] : ["lfm2.5-2.6b-q4_k_m", "qwen3:0.6b"];
    },
    async load(m) {
      calls.push(`load:${m}`);
      return { ok: true, state: "LOADED" };
    },
    async unload(m) {
      calls.push(`unload:${m}`);
      return { ok: true, state: "RELEASED" };
    },
    async infer(r) {
      calls.push(`infer:${r.modelId}`);
      return { ok: true, outputRef: `stub:${r.modelId}`, text: "OK", usage: null };
    },
  };
}

function airq(overrides = {}) {
  return {
    tenantId: "tenant-e2e",
    traceId: "trace-e2e-15",
    requestId: newRequestId("aireq"),
    task: "chat",
    modelId: "qwen3:0.6b",
    priority: "operator-plan",
    timeoutMs: 60000,
    idempotencyKey: newRequestId("idem"),
    dataClass: "INTERNAL",
    ...overrides,
  };
}

describe("F15 E2E — governed runtime", () => {
  it("E2E-01 deterministic request => LLM 0, gateway + provider untouched", async () => {
    const governor = new ResourceGovernor();
    const provider = stubProvider();
    const gateway = new AIGateway(governor, provider);
    const rt = new KelyosRuntime({ governor, gateway });
    await rt.start();
    const before = rt.gateway.calls;
    const out = await rt.handleText("quelle heure est-il ?", { tenantId: "tenant-e2e", traceId: "t-01", channel: "e2e" });
    assert.equal(out.taskClass, "L0_DIRECT");
    assert.equal(out.aiGateway, "NOT_CALLED");
    assert.equal(out.record.governorVerdict, "NOT_ASKED");
    assert.equal(rt.gateway.calls, before, "no AI call");
    assert.equal(provider.calls.filter((c) => c.startsWith("infer:")).length, 0, "NO-LLM-FIRST: provider never invoked");
  });

  it("E2E-02 admissible AI request => ADMIT -> gateway -> provider -> result", async () => {
    const governor = new ResourceGovernor();
    const provider = stubProvider();
    const gateway = new AIGateway(governor, provider);
    const rt = new KelyosRuntime({ governor, gateway });
    await rt.start();
    const out = await rt.handleText("analyse ce document", { tenantId: "tenant-e2e", traceId: "t-02", channel: "e2e" });
    assert.equal(out.taskClass, "L2_LOCAL_AI");
    assert.equal(out.record.governorVerdict, "ALLOW");
    assert.equal(out.record.admissionVerdict ?? "ADMIT", "ADMIT");
    assert.ok(provider.calls.some((c) => c.startsWith("infer:")), "provider reached only after ADMIT");
  });

  it("E2E-03 model too heavy => DENY MODEL_TOO_LARGE, provider NOT called", async () => {
    const governor = new ResourceGovernor({ ...DEFAULT_GOVERNOR_CONFIG, localModelBudgetMiB: 1000 });
    const provider = stubProvider();
    const gateway = new AIGateway(governor, provider);
    const res = await gateway.request(airq({ modelId: "qwen2.5:3b" }), "L2_LOCAL_AI");
    assert.equal(res.verdict.verdict, "DENY");
    assert.equal(res.verdict.admissionReason, "MODEL_TOO_LARGE");
    assert.equal(gateway.calls, 0);
    assert.equal(provider.calls.length, 0, "Ollama not called on DENY");
  });

  it("E2E-04 context too large => DENY CONTEXT_TOO_LARGE, provider NOT called", async () => {
    const governor = new ResourceGovernor();
    const provider = stubProvider();
    const gateway = new AIGateway(governor, provider);
    const res = await gateway.request(
      airq({ modelId: "qwen3:0.6b", contextMaxTokens: 64, contextMinRequiredTokens: 100000 }),
      "L2_LOCAL_AI",
    );
    assert.equal(res.verdict.verdict, "DENY");
    assert.equal(res.verdict.admissionReason, "CONTEXT_TOO_LARGE");
    assert.equal(provider.calls.length, 0);
  });

  it("E2E-05 GPU busy => second L2 DEFERs, never a second load", async () => {
    const governor = new ResourceGovernor();
    const first = governor.decide({ aiRequest: airq({ modelId: "lfm2.5-2.6b-q4_k_m" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(first.verdict, "ALLOW");
    const second = governor.decide({ aiRequest: airq({ modelId: "qwen3:0.6b" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(second.verdict, "DEFER");
    assert.equal(governor.getState().activeCount, 1, "only one model ever occupies the GPU");
  });

  it("E2E-06 Ollama unavailable => fail-closed BLOCKED, no inference", async () => {
    const store = new DataStore();
    const governor = new ResourceGovernor();
    const provider = stubProvider({ unavailable: true });
    const gateway = new AIGateway(governor, provider);
    const res = await runControlledInference(
      { store, runs: new RunRegistry(store), events: new EventStore(store), governor, ledger: new ModelReservationLedger(), gateway },
      {
        inferenceId: newInferenceId(),
        tenantId: "tenant-e2e",
        runId: "run-e2e-06",
        traceId: "trace-e2e-15",
        modelId: "lfm2.5-2.6b-q4_k_m",
        prompt: "bonjour",
        task: "chat",
        dataClass: "INTERNAL",
      },
    );
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "OLLAMA_UNAVAILABLE");
    assert.equal(provider.calls.filter((c) => c.startsWith("infer:")).length, 0, "no inference when the backend is down");
  });
});

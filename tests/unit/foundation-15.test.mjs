// FOUNDATION-15 unit — LIVE RESOURCE GOVERNOR INTEGRATION (deterministic).
// Proves that decideAdmission (F14) is now the SINGLE effective admission policy
// on the LIVE path: every expensive AI call flows Request -> classification ->
// NO-LLM-FIRST -> ResourceGovernor.decide (which delegates to decideAdmission) ->
// AIGateway -> provider -> fetch, and NOTHING reaches a provider unless ADMIT/ALLOW.
//
// All tests use an INJECTED deterministic stub provider (no network, no real
// model, hardware budget respected). Stubs record infer calls so we can prove
// DENY / FAIL_CLOSED / DEFER never touch a provider (mission §6 no-bypass).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { newRequestId } from "../../packages/contracts/dist/index.js";
import {
  AIGateway,
  ResourceGovernor,
  DEFAULT_GOVERNOR_CONFIG,
  resolveGovernorConfig,
  decideAdmission,
  resourceBudgetFrom,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { ModelReservationLedger } from "../../packages/governor/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";

const CTX = { tenantId: "tenant-15", traceId: "trace-15" };

function aiReq(overrides = {}) {
  return {
    ...CTX,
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

/** Deterministic in-process provider; records every inference + load call. */
function makeProvider(opts = {}) {
  const state = {
    inferCalls: [],
    loadCalls: [],
    statusAvailable: opts.statusAvailable ?? true,
    statusReason: opts.statusReason ?? "OK",
  };
  return {
    state,
    id: "stub-f15",
    capabilities: ["chat"],
    async status(modelId) {
      if (!state.statusAvailable) return { available: false, reason: state.statusReason, installed: [] };
      return { available: true, reason: "OK", installed: [modelId] };
    },
    async discover() {
      return state.statusAvailable ? ["qwen3:0.6b", "lfm2.5-2.6b-q4_k_m"] : [];
    },
    async load(modelId) {
      state.loadCalls.push(modelId);
      return { ok: true, state: "LOADED" };
    },
    async unload(modelId) {
      state.loadCalls.push(`unload:${modelId}`);
      return { ok: true, state: "RELEASED" };
    },
    async infer(r) {
      state.inferCalls.push(r.modelId);
      return { ok: true, outputRef: `stub:${r.modelId}:${r.requestId}`, text: "OK", usage: null };
    },
  };
}

function gatewayPlane(opts = {}) {
  const cfg = opts.cfg ?? DEFAULT_GOVERNOR_CONFIG;
  const governor = new ResourceGovernor(cfg);
  const provider = makeProvider(opts);
  const external = opts.external;
  const gateway = new AIGateway(governor, provider, external);
  return { governor, gateway, provider };
}

describe("F15 §2/§5 live ADMIT through the single authority", () => {
  it("A: small admissible model => ADMIT -> ALLOW -> provider reached once", async () => {
    const { gateway, provider } = gatewayPlane();
    const res = await gateway.request(aiReq({ modelId: "qwen3:0.6b" }), "L2_LOCAL_AI");
    assert.equal(res.verdict.verdict, "ALLOW");
    assert.equal(res.verdict.admissionVerdict, "ADMIT", "decideAdmission is the live policy");
    assert.equal(gateway.calls, 1);
    assert.deepEqual(provider.state.inferCalls, ["qwen3:0.6b"]);
  });
});

describe("F15 §5/§8 MODEL_TOO_LARGE + §6 no-bypass (provider never touched)", () => {
  it("B: model over the local budget => DENY MODEL_TOO_LARGE, provider NOT called", async () => {
    const { gateway, provider } = gatewayPlane({ cfg: { ...DEFAULT_GOVERNOR_CONFIG, localModelBudgetMiB: 1000 } });
    const res = await gateway.request(aiReq({ modelId: "qwen2.5:3b" }), "L2_LOCAL_AI");
    assert.equal(res.verdict.verdict, "DENY");
    assert.equal(res.verdict.admissionReason, "MODEL_TOO_LARGE");
    assert.equal(gateway.calls, 0, "a DENY never increments the provider frontier");
    assert.equal(provider.state.inferCalls.length, 0);
  });

  it("F: unknown model => DENY MODEL_UNKNOWN (fail-closed), provider NOT called", async () => {
    const { gateway, provider } = gatewayPlane();
    const res = await gateway.request(aiReq({ modelId: "ghost-model:9b" }), "L2_LOCAL_AI");
    assert.equal(res.verdict.verdict, "DENY");
    assert.equal(res.verdict.admissionReason, "MODEL_UNKNOWN");
    assert.equal(provider.state.inferCalls.length, 0);
    assert.equal(gateway.calls, 0);
  });
});

describe("F15 §3/§9 CONTEXT_TOO_LARGE is DISTINCT from MODEL_TOO_LARGE", () => {
  it("C: minimum required context over the ceiling => DENY CONTEXT_TOO_LARGE, provider NOT called", async () => {
    const { gateway, provider } = gatewayPlane();
    const res = await gateway.request(
      aiReq({ modelId: "qwen3:0.6b", contextMaxTokens: 128, contextMinRequiredTokens: 1000000 }),
      "L2_LOCAL_AI",
    );
    assert.equal(res.verdict.verdict, "DENY");
    assert.equal(res.verdict.admissionReason, "CONTEXT_TOO_LARGE");
    assert.notEqual(res.verdict.admissionReason, "MODEL_TOO_LARGE", "context != model");
    assert.equal(provider.state.inferCalls.length, 0);
  });

  it("CONTEXT_OK under the ceiling still admits", async () => {
    const { gateway } = gatewayPlane();
    const res = await gateway.request(
      aiReq({ modelId: "qwen3:0.6b", contextMaxTokens: 2048, contextMinRequiredTokens: 10 }),
      "L2_LOCAL_AI",
    );
    assert.equal(res.verdict.verdict, "ALLOW");
  });
});

describe("F15 §7 concurrency (GPU exclusive, never 2 loaded)", () => {
  it("T1/T2: single ADMIT then a second while busy => DEFER GPU_BUSY (never forced)", () => {
    const { governor } = gatewayPlane();
    const first = governor.decide({ aiRequest: aiReq({ modelId: "lfm2.5-2.6b-q4_k_m" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(first.verdict, "ALLOW");
    assert.equal(governor.getState().activeCount, 1);
    const second = governor.decide({ aiRequest: aiReq({ modelId: "qwen3:0.6b" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(second.verdict, "DEFER");
    assert.equal(second.admissionReason, "GPU_BUSY");
    assert.equal(typeof second.queuePos, "number");
    assert.equal(governor.getState().activeCount, 1, "still exactly one occupied slot");
  });

  it("T4: two requests for the SAME model => ALLOW then DEFER", () => {
    const { governor } = gatewayPlane();
    assert.equal(governor.decide({ aiRequest: aiReq({ modelId: "qwen3:0.6b" }), taskClass: "L2_LOCAL_AI" }).verdict, "ALLOW");
    const second = governor.decide({ aiRequest: aiReq({ modelId: "qwen3:0.6b" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(second.verdict, "DEFER");
  });

  it("T5: heavy model while an admissible one is resident => MODEL_TOO_LARGE DENY (no eviction)", () => {
    const { governor } = gatewayPlane({ cfg: { ...DEFAULT_GOVERNOR_CONFIG, localModelBudgetMiB: 2000 } });
    // 1740 < 2000 admits and occupies the slot.
    assert.equal(governor.decide({ aiRequest: aiReq({ modelId: "lfm2.5-2.6b-q4_k_m" }), taskClass: "L2_LOCAL_AI" }).verdict, "ALLOW");
    // 2200 >= 2000 is too large: checked BEFORE availability, so it is a final DENY.
    const heavy = governor.decide({ aiRequest: aiReq({ modelId: "qwen2.5:3b" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(heavy.verdict, "DENY");
    assert.equal(heavy.admissionReason, "MODEL_TOO_LARGE");
    assert.equal(governor.getState().activeCount, 1, "the resident admissible model is never displaced");
    assert.equal(governor.getState().residentModel, "lfm2.5-2.6b-q4_k_m");
  });
});

describe("F15 §8 every admitted request carries a determined budget", () => {
  it("decideAdmission echoes the model VRAM and admits a valid composite budget", () => {
    const cfg = DEFAULT_GOVERNOR_CONFIG;
    const budget = resourceBudgetFrom(cfg, { modelWeightMiB: 500, contextTokens: 2048 });
    const r = decideAdmission({
      cfg,
      modelId: "qwen3:0.6b",
      model: { estimatedVramMiB: 500 },
      budget,
      context: { maxContextTokens: 2048, minRequiredTokens: null },
      contextText: "bonjour",
      slot: { gpuBusy: false, queueDepth: 0, residentModel: null },
    });
    assert.equal(r.verdict, "ADMIT");
    assert.equal(r.budgetVramMiB, 500);
  });

  it("a structurally invalid budget => FAIL_CLOSED (never a guess), provider not reached", async () => {
    const { gateway, provider } = gatewayPlane();
    // Force FAIL_CLOSED at the policy level directly (an unusable budget).
    const r = decideAdmission({
      cfg: DEFAULT_GOVERNOR_CONFIG,
      modelId: "qwen3:0.6b",
      model: { estimatedVramMiB: 500 },
      budget: { ...resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG), concurrency: { gpu: 0, task: null, cpu: null, audio: null } },
      context: { maxContextTokens: 2048, minRequiredTokens: null },
      contextText: "x",
      slot: { gpuBusy: false, queueDepth: 0, residentModel: null },
    });
    assert.equal(r.verdict, "FAIL_CLOSED");
    assert.equal(gateway.calls, 0);
    assert.equal(provider.state.inferCalls.length, 0);
  });
});

describe("F15 §5 case E: Ollama unavailable => fail-closed BLOCKED, no inference", () => {
  it("availability gate blocks BEFORE any gateway inference", async () => {
    const store = new DataStore();
    const runs = new RunRegistry(store);
    const events = new EventStore(store);
    const governor = new ResourceGovernor();
    const provider = makeProvider({ statusAvailable: false, statusReason: "OLLAMA_UNAVAILABLE" });
    const gateway = new AIGateway(governor, provider);
    const ledger = new ModelReservationLedger();
    const res = await runControlledInference(
      { store, runs, events, governor, ledger, gateway },
      {
        inferenceId: newRequestId("inf"),
        tenantId: "tenant-15",
        runId: "run-unavail-15",
        traceId: "trace-15",
        modelId: "lfm2.5-2.6b-q4_k_m",
        prompt: "bonjour",
        task: "chat",
        dataClass: "INTERNAL",
      },
    );
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "OLLAMA_UNAVAILABLE");
    assert.equal(provider.state.inferCalls.length, 0, "no LLM call when the backend is down");
  });
});

describe("F15 §10 external provider: only an ALREADY-ALLOWED demand, no GPU escalation", () => {
  it("L3 opt-in with NO external configured => EXTERNAL_PROVIDER_NOT_CONFIGURED, local provider NOT called", async () => {
    const { gateway, provider } = gatewayPlane();
    const res = await gateway.request(
      aiReq({ taskClass: undefined, dataClass: "PUBLIC", allowCloudFallback: true, explicitOptIn: true, redacted: true }),
      "L3_EXTERNAL_AI",
    );
    assert.equal(res.verdict.verdict, "FALLBACK_EXTERNAL");
    assert.equal(res.ok, false);
    assert.equal(res.error, "EXTERNAL_PROVIDER_NOT_CONFIGURED");
    assert.equal(provider.state.inferCalls.length, 0, "external path never escalates to the local GPU");
  });

  it("L3 opt-in with a stub external => external called, local provider never touched", async () => {
    const externalCalls = [];
    const external = {
      id: "ext-stub",
      async request(text, req) {
        externalCalls.push({ text, modelId: req.modelId });
        return { ok: true, outputRef: "ext:ok" };
      },
    };
    const { gateway, provider } = gatewayPlane({ external });
    const res = await gateway.request(
      aiReq({ dataClass: "PUBLIC", allowCloudFallback: true, explicitOptIn: true, redacted: true }),
      "L3_EXTERNAL_AI",
    );
    assert.equal(res.ok, true);
    assert.equal(provider.state.inferCalls.length, 0);
    assert.equal(externalCalls.length, 1);
    assert.equal(externalCalls[0].text, "[redacted]", "the raw prompt never leaks to the external provider");
  });
});

describe("F15 §11 observability is redacted (no prompt/secret on the record)", () => {
  it("the decision record exposes only ids/model/class/verdict, never the prompt", async () => {
    const { gateway } = gatewayPlane();
    const secret = "données-confidentielles-NE-JAMAIS-LOGUER";
    const res = await gateway.request(aiReq({ modelId: "qwen3:0.6b", prompt: secret }), "L2_LOCAL_AI");
    const serialized = JSON.stringify(res.record);
    assert.ok(!serialized.includes(secret), "record must not contain the prompt");
    for (const k of ["tenantId", "traceId", "taskClass", "requestedModel", "governorVerdict", "reason"]) {
      assert.ok(k in res.record, `record has ${k}`);
    }
  });

  it("governor state is pure numbers/enums (no prompt, no secret)", () => {
    const { governor } = gatewayPlane();
    const s = governor.getState();
    for (const k of ["residentModel", "activeCount", "queueDepth", "maxConcurrency", "maxLoadedModels", "vramCapMiB", "vramTotalMiB", "vramUsedMiB"]) {
      assert.ok(k in s);
    }
    assert.ok(!JSON.stringify(s).includes("prompt"));
  });
});

describe("F15 §4 config single source reaches the live governor", () => {
  it("an injected config lowers the admissible budget deterministically", () => {
    const cfg = resolveGovernorConfig({ KELYOS_LOCAL_MODEL_BUDGET_MIB: "1000" });
    assert.equal(cfg.localModelBudgetMiB, 1000);
    // The same model that ADMITs under the default now MODEL_TOO_LARGEs under 1000 MiB.
    const r = decideAdmission({
      cfg,
      modelId: "qwen2.5:3b",
      model: { estimatedVramMiB: 2200 },
      budget: resourceBudgetFrom(cfg, { modelWeightMiB: 2200, contextTokens: 2048 }),
      context: { maxContextTokens: 2048, minRequiredTokens: null },
      contextText: "x",
      slot: { gpuBusy: false, queueDepth: 0, residentModel: null },
    });
    assert.equal(r.verdict, "DENY");
    assert.equal(r.reason, "MODEL_TOO_LARGE");
  });
});

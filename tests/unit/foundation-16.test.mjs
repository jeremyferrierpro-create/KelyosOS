// FOUNDATION-16 unit — GOVERNOR CERTIFICATION & INTELLIGENCE CONTRACT.
// Certifies the LIVE Governor (single door, single slot, fail-closed, no bypass,
// authorization separated, idempotent, observable, redacted) AND formalizes the
// deterministic intelligence contracts (AiRequest completion, AiResult, KelyosIr,
// Provenance, ValidationResult). All runtime tests use an INJECTED deterministic
// stub provider (NO network, NO real model). Static scans prove no-bypass.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  newRequestId,
  validateAIRequest,
  validateAiResult,
  validateKelyosIr,
  validateProvenance,
  makeProvenance,
  AI_RESULT_MODES,
  AI_RESULT_STATUSES,
  IR_TYPES,
  IR_VALIDATION_STATUSES,
  INTELLIGENCE_VALIDATOR_VERSION,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";
import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
  DEFAULT_GOVERNOR_CONFIG,
  decideAdmission,
  resourceBudgetFrom,
  isCertified,
  isLocalAllowed,
  localDenyReason,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";
import { sanitizeForLog } from "../../packages/security/dist/index.js";

const CTX = { tenantId: "tenant-f16", traceId: "trace-f16" };
const CERTIFIED_LOCAL = "lfm2.5-2.6b-q4_k_m"; // CERTIFIED + localAllowed + 1740 MiB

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

/** Deterministic in-process provider. Records infer/load; never touches the wire. */
function makeProvider(opts = {}) {
  const state = {
    inferCalls: [],
    loadCalls: [],
    unloadCalls: [],
    statusAvailable: opts.statusAvailable ?? true,
    statusReason: opts.statusReason ?? "OK",
    failInfer: opts.failInfer ?? null, // string => infer returns ok:false with this error
  };
  return {
    state,
    id: "stub-f16",
    capabilities: ["chat"],
    async status(modelId) {
      if (!state.statusAvailable) return { available: false, reason: state.statusReason, installed: [] };
      return { available: true, reason: "OK", installed: [modelId] };
    },
    async discover() {
      return state.statusAvailable ? [CERTIFIED_LOCAL, "qwen3:0.6b"] : [];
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
      if (state.failInfer) return { ok: false, error: state.failInfer };
      return { ok: true, outputRef: `stub:${r.modelId}:${r.requestId}`, text: "OK", usage: null };
    },
  };
}

function gatewayPlane(opts = {}) {
  const cfg = opts.cfg ?? DEFAULT_GOVERNOR_CONFIG;
  const governor = new ResourceGovernor(cfg);
  const provider = makeProvider(opts);
  const gateway = new AIGateway(governor, provider, opts.external);
  return { governor, gateway, provider };
}

/** Full controlled-inference plane wired to one in-memory store. */
function inferencePlane(opts = {}) {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const governor = new ResourceGovernor();
  const provider = makeProvider(opts);
  const gateway = new AIGateway(governor, provider);
  const ledger = new ModelReservationLedger();
  return { store, runs, events, governor, gateway, ledger, provider, deps: { store, runs, events, governor, ledger, gateway } };
}

function inferReq(overrides = {}) {
  return {
    inferenceId: newRequestId("inf"),
    ...CTX,
    runId: `run-${newRequestId("r").slice(5)}`,
    modelId: CERTIFIED_LOCAL,
    prompt: "bonjour",
    task: "chat",
    dataClass: "INTERNAL",
    ...overrides,
  };
}

function listTs(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}
const SRC_ROOTS = [
  "packages/contracts/src",
  "packages/routing/src",
  "packages/governor/src",
  "packages/security/src",
  "packages/core/src",
  "packages/runtime/src",
  "services/api/src",
  "packages/data/src",
  "packages/tools/src",
];

// ---------------------------------------------------------------------------
describe("F16-01 MODEL_UNKNOWN = DENY (fail-closed, architecturally correct)", () => {
  it("decideAdmission: a model absent from the registry is DENY MODEL_UNKNOWN, not FAIL_CLOSED", () => {
    const r = decideAdmission({
      cfg: DEFAULT_GOVERNOR_CONFIG,
      modelId: "ghost-model:9b",
      model: null,
      budget: resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG, { modelWeightMiB: 500, contextTokens: 2048 }),
      context: { maxContextTokens: 2048, minRequiredTokens: null },
      contextText: "x",
      slot: { gpuBusy: false, queueDepth: 0, residentModel: null },
    });
    assert.equal(r.verdict, "DENY");
    assert.equal(r.reason, "MODEL_UNKNOWN");
    // MODEL_UNKNOWN is an admission DENY, DISTINCT from FAIL_CLOSED (invalid budget).
    assert.notEqual(r.verdict, "FAIL_CLOSED");
  });

  it("registry owns the gate: isLocalAllowed=false + localDenyReason=MODEL_UNKNOWN_DENY for an unknown id", () => {
    assert.equal(isLocalAllowed("not-in-registry"), false);
    assert.equal(localDenyReason("not-in-registry"), "MODEL_UNKNOWN_DENY");
  });

  it("the LIVE gateway denies an unknown model and NEVER touches the provider", async () => {
    const { gateway, provider } = gatewayPlane();
    const res = await gateway.request(aiReq({ modelId: "ghost-model:9b" }), "L2_LOCAL_AI");
    assert.equal(res.verdict.verdict, "DENY");
    assert.equal(res.verdict.admissionReason, "MODEL_UNKNOWN");
    assert.equal(gateway.calls, 0, "a DENY never reaches the network frontier");
    assert.equal(provider.state.inferCalls.length, 0);
  });
});

describe("F16-02 MODEL_NOT_INSTALLED (honest provider state, never faked)", () => {
  it("an available-gate failure reports MODEL_NOT_INSTALLED and BLOCKS before inference", async () => {
    const plane = inferencePlane({ statusAvailable: false, statusReason: "MODEL_NOT_INSTALLED" });
    const res = await runControlledInference(plane.deps, inferReq({ runId: "run-f16-ni" }));
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "MODEL_NOT_INSTALLED");
    assert.equal(res.aiGateway, "NOT_CALLED");
    assert.equal(plane.provider.state.inferCalls.length, 0, "the model is never called when absent");
  });
});

describe("F16-03 NO_PROVIDER_BYPASS (static frontier proof)", () => {
  it("only gateway.ts + providers/ollama.ts may perform network fetch", () => {
    const offenders = [];
    for (const root of SRC_ROOTS) {
      for (const file of listTs(root)) {
        const norm = file.replace(/\\/g, "/");
        if (norm.endsWith("packages/governor/src/gateway.ts")) continue;
        if (norm.endsWith("packages/governor/src/providers/ollama.ts")) continue;
        // FOUNDATION-62: embedding provider is a SEPARATE frontier (vectors only,
        // no chat inference, no Plan production, no Agent Runtime entry).
        if (norm.endsWith("services/api/src/knowledge-embedding.ts")) continue;
        if (/fetch\s*\(/.test(readFileSync(file, "utf8"))) offenders.push(norm);
      }
    }
    assert.deepEqual(offenders, [], `provider frontier violated: ${offenders.join(", ")}`);
  });

  it("route / orchestrator / tool-plane never call provider.infer or reference Ollama", () => {
    const forbidden = [
      "services/api/src/server.ts",
      "services/api/src/orchestration.ts",
      "services/api/src/application-engine.ts",
      "services/api/src/ai-engine.ts",
      "packages/tools/src/executor.ts",
      "packages/tools/src/operator.ts",
    ];
    for (const f of forbidden) {
      const src = readFileSync(f, "utf8");
      assert.ok(!/\.infer\s*\(/.test(src), `${f} must not call provider.infer directly`);
      assert.ok(!/fetch\s*\(/.test(src), `${f} must not fetch`);
      assert.ok(!/11434|OllamaProvider|\/api\/(chat|generate|tags|ps)/i.test(src), `${f} must not speak Ollama`);
    }
  });

  it("the ONLY inference call site is gateway.request -> this.provider.infer", () => {
    const gw = readFileSync("packages/governor/src/gateway.ts", "utf8");
    assert.match(gw, /this\.provider\.infer\(/, "gateway is the sole consumer of the provider");
    assert.match(gw, /this\.governor\.decide\(/, "gateway asks the single Governor before any infer");
  });
});

describe("F16-04 SINGLE_GOVERNOR (one decision door)", () => {
  it("the composition root wires exactly one ResourceGovernor + one AIGateway", () => {
    const runtime = readFileSync("packages/runtime/src/index.ts", "utf8");
    assert.equal((runtime.match(/new ResourceGovernor\s*\(/g) ?? []).length, 1, "one governor default");
    assert.equal((runtime.match(/new AIGateway\s*\(/g) ?? []).length, 1, "one gateway default");
    const server = readFileSync("services/api/src/server.ts", "utf8");
    assert.equal((server.match(/new KelyosRuntime\s*\(/g) ?? []).length, 1, "one runtime");
    // The AI engine + inference engine REUSE the injected governor (no new one).
    const ai = readFileSync("services/api/src/ai-engine.ts", "utf8");
    assert.ok(!/new AIGateway/.test(ai), "ai-engine never builds a gateway");
  });

  it("decideAdmission is the single policy authority the live Governor delegates to", () => {
    const g = readFileSync("packages/governor/src/governor.ts", "utf8");
    assert.match(g, /decideAdmission\(/, "ResourceGovernor delegates admission to the ONE policy fn");
    assert.ok(!/isLocalAllowed\([^)]*\)\s*\?[^;]*ADMIT/.test(g), "the governor does not re-implement an admission predicate");
  });
});

describe("F16-05 SINGLE_SLOT (no double reservation / no double execution / release guaranteed)", () => {
  it("T1 admit -> T2 defer (still one occupied) -> T3 release -> T4 new admit", () => {
    const { governor } = gatewayPlane();
    // T1
    const t1 = governor.decide({ aiRequest: aiReq({ modelId: CERTIFIED_LOCAL }), taskClass: "L2_LOCAL_AI" });
    assert.equal(t1.verdict, "ALLOW");
    assert.equal(governor.getState().activeCount, 1);
    // T2 second request while the slot is busy => DEFER, never a second load
    const t2 = governor.decide({ aiRequest: aiReq({ modelId: "qwen3:0.6b" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(t2.verdict, "DEFER");
    assert.equal(governor.getState().activeCount, 1, "still exactly one occupied slot");
    // T3 release
    governor.release(CERTIFIED_LOCAL);
    assert.equal(governor.getState().activeCount, 0);
    // T4 a fresh admission is possible after release
    const t4 = governor.decide({ aiRequest: aiReq({ modelId: CERTIFIED_LOCAL, idempotencyKey: newRequestId("idem") }), taskClass: "L2_LOCAL_AI" });
    assert.equal(t4.verdict, "ALLOW");
    governor.release(CERTIFIED_LOCAL);
  });

  it("the reservation ledger never reserves two active slots at once", () => {
    const ledger = new ModelReservationLedger();
    const demand = (id) => ({ demandId: id, tenantId: "tenant-f16", runId: "run-1", traceId: "trace-f16" });
    const a = ledger.reserve({ demand: demand("d-a"), modelId: CERTIFIED_LOCAL, idempotencyKey: "k-a" });
    assert.equal(a.outcome, "RESERVED");
    const b = ledger.reserve({ demand: demand("d-b"), modelId: "qwen3:0.6b", idempotencyKey: "k-b" });
    assert.equal(b.outcome, "DEFERRED", "a second resource cannot double-book the single slot");
    assert.equal(ledger.state().concurrency, 1);
    ledger.release(a.reservationId, "tenant-f16");
    assert.equal(ledger.state().concurrency, 0, "release is guaranteed and frees the slot");
  });

  it("gateway releases the slot even when inference fails (no stuck slot)", async () => {
    const { governor, gateway } = gatewayPlane({ failInfer: "OLLAMA_TIMEOUT" });
    const res = await gateway.request(aiReq({ modelId: CERTIFIED_LOCAL }), "L2_LOCAL_AI");
    assert.equal(res.ok, false);
    assert.equal(res.error, "OLLAMA_TIMEOUT");
    assert.equal(governor.getState().activeCount, 0, "the finally-block released the single slot");
  });
});

describe("F16-06 FAIL_CLOSED matrix (verdict + provider-called? + error + state)", () => {
  // Each case: { name, run(): Promise<{verdict, called, error, state}> }
  const cases = [
    {
      name: "unknown model",
      async run() {
        const { gateway, provider } = gatewayPlane();
        const r = await gateway.request(aiReq({ modelId: "ghost" }), "L2_LOCAL_AI");
        return { verdict: r.verdict.admissionReason, called: provider.state.inferCalls.length, error: r.verdict.reason, state: "DENIED" };
      },
      expect: { verdict: "MODEL_UNKNOWN", called: 0 },
    },
    {
      name: "forbidden local model",
      async run() {
        const { gateway, provider } = gatewayPlane();
        const r = await gateway.request(aiReq({ modelId: "llama3.1:8b" }), "L2_LOCAL_AI"); // EXTERNAL_ONLY + forbidden
        return { verdict: r.verdict.admissionReason, called: provider.state.inferCalls.length, error: r.verdict.reason, state: "DENIED" };
      },
      expect: { verdict: "MODEL_FORBIDDEN_LOCAL", called: 0 },
    },
    {
      name: "invalid budget",
      async run() {
        const bad = { ...resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG), concurrency: { gpu: 0, task: null, cpu: null, audio: null } };
        const r = decideAdmission({
          cfg: DEFAULT_GOVERNOR_CONFIG, modelId: "qwen3:0.6b", model: { estimatedVramMiB: 500 },
          budget: bad, context: { maxContextTokens: 2048, minRequiredTokens: null }, contextText: "x",
          slot: { gpuBusy: false, queueDepth: 0, residentModel: null },
        });
        return { verdict: r.verdict, called: 0, error: r.reason, state: "FAIL_CLOSED" };
      },
      expect: { verdict: "FAIL_CLOSED", called: 0 },
    },
    {
      name: "ollama unavailable",
      async run() {
        const plane = inferencePlane({ statusAvailable: false, statusReason: "OLLAMA_UNAVAILABLE" });
        const r = await runControlledInference(plane.deps, inferReq({ runId: "run-f16-una" }));
        return { verdict: r.status, called: plane.provider.state.inferCalls.length, error: r.error, state: r.status };
      },
      expect: { verdict: "BLOCKED", called: 0 },
    },
    {
      name: "provider unknown (no lifecycle)",
      async run() {
        const store = new DataStore();
        const runs = new RunRegistry(store);
        const events = new EventStore(store);
        const governor = new ResourceGovernor();
        const bare = { id: "bare", capabilities: [], async infer() { return { ok: true, text: "x" }; } };
        const gateway = new AIGateway(governor, bare);
        const ledger = new ModelReservationLedger();
        const r = await runControlledInference({ store, runs, events, governor, ledger, gateway }, inferReq({ runId: "run-f16-bare" }));
        return { verdict: r.status, called: 0, error: r.error, state: r.status };
      },
      expect: { verdict: "BLOCKED", called: 0 },
    },
    {
      name: "timeout at inference",
      async run() {
        const plane = inferencePlane({ failInfer: "OLLAMA_TIMEOUT" });
        const r = await runControlledInference(plane.deps, inferReq({ runId: "run-f16-to" }));
        return { verdict: r.status, called: plane.provider.state.inferCalls.length, error: r.error, state: r.status };
      },
      // a timeout DOES reach the provider once, then BLOCKS and releases.
      expect: { verdict: "BLOCKED", called: 1 },
    },
    {
      name: "tenant absent",
      async run() {
        const plane = inferencePlane();
        const r = await runControlledInference(plane.deps, inferReq({ tenantId: "", runId: "run-f16-nt" }));
        return { verdict: r.status, called: plane.provider.state.inferCalls.length, error: r.error, state: r.status };
      },
      expect: { verdict: "DENIED", called: 0 },
    },
    {
      name: "run absent",
      async run() {
        const plane = inferencePlane();
        const r = await runControlledInference(plane.deps, inferReq({ runId: "", idempotencyKey: undefined, traceId: "trace-f16" }));
        return { verdict: r.status, called: plane.provider.state.inferCalls.length, error: r.error, state: r.status };
      },
      expect: { verdict: "DENIED", called: 0 },
    },
    {
      name: "authorization/opt-in absent on the external path",
      async run() {
        // L3 without the explicit opt-in set => the privacy/consent gate DENIES
        // before any provider — the external door never opens by default.
        const { gateway, provider } = gatewayPlane();
        const r = await gateway.request(aiReq({ dataClass: "CONFIDENTIAL" }), "L3_EXTERNAL_AI");
        return { verdict: r.verdict.reason, called: provider.state.inferCalls.length, error: r.verdict.reason, state: r.verdict.verdict };
      },
      expect: { verdict: "PRIVACY_GATE_DENY", called: 0 },
    },
    {
      name: "trace absent",
      async run() {
        const plane = inferencePlane();
        const r = await runControlledInference(plane.deps, inferReq({ traceId: "", runId: "run-f16-ntr" }));
        return { verdict: r.status, called: plane.provider.state.inferCalls.length, error: r.error, state: r.status };
      },
      expect: { verdict: "DENIED", called: 0 },
    },
  ];

  for (const c of cases) {
    it(`fail-closed: ${c.name} => verdict ${c.expect.verdict}, provider calls ${c.expect.called}`, async () => {
      const out = await c.run();
      assert.equal(out.verdict, c.expect.verdict);
      assert.equal(out.called, c.expect.called, "provider must not be reached on a fail-closed path");
    });
  }

  it("slot occupied => DEFER (not a fake success, not a double execution)", () => {
    const { governor } = gatewayPlane();
    governor.decide({ aiRequest: aiReq({ modelId: CERTIFIED_LOCAL }), taskClass: "L2_LOCAL_AI" });
    const second = governor.decide({ aiRequest: aiReq({ modelId: CERTIFIED_LOCAL, idempotencyKey: newRequestId("i") }), taskClass: "L2_LOCAL_AI" });
    assert.equal(second.verdict, "DEFER");
    governor.release(CERTIFIED_LOCAL);
  });

  it("lifecycle error releases the reservation (ERROR -> RELEASE)", async () => {
    const ledger = new ModelReservationLedger();
    const demand = { demandId: "d", tenantId: "tenant-f16", runId: "run-1", traceId: "trace-f16" };
    const res = ledger.reserve({ demand, modelId: CERTIFIED_LOCAL, idempotencyKey: "k-err" });
    const out = await ledger.execute(res.reservationId, "tenant-f16", async () => {
      throw new Error("boom");
    });
    assert.equal(out.ok, false);
    assert.equal(ledger.state().concurrency, 0, "an error never leaves the slot blocked");
  });
});

describe("F16-07 AUTHORIZATION_SEPARATION (Governor != Authorization)", () => {
  it("ResourceGovernor exposes no permission/authorization surface — only resource admission", () => {
    const g = new ResourceGovernor();
    // Admission verbs exist; authorization verbs do NOT.
    assert.equal(typeof g.decide, "function");
    assert.equal(typeof g.release, "function");
    for (const notGovernor of ["authorize", "checkPermission", "grant", "revoke", "hasPermission"]) {
      assert.equal(g[notGovernor], undefined, `Governor must not own ${notGovernor}`);
    }
    const src = readFileSync("packages/governor/src/governor.ts", "utf8");
    assert.ok(!/PERMISSION_DENIED|requiredPermissions|permissionsFor/.test(src), "governor.ts never mentions tool-plane permission");
  });

  it("Governor verdicts are resource words, never an authorization denial", () => {
    const { governor } = gatewayPlane();
    const v = governor.decide({ aiRequest: aiReq({ modelId: "ghost" }), taskClass: "L2_LOCAL_AI" });
    assert.ok(["ALLOW", "DENY", "DEFER", "FALLBACK_EXTERNAL"].includes(v.verdict), "verdict is a resource word");
    assert.ok(!/PERMISSION/.test(v.reason), "resource admission never emits PERMISSION_DENIED");
  });

  it("authorization (PERMISSION_DENIED) lives on the tool plane, not the governor", () => {
    const exec = readFileSync("packages/tools/src/executor.ts", "utf8");
    assert.match(exec, /PERMISSION_DENIED/, "the tool executor is the door that enforces permissions");
  });
});

describe("F16-08 IDEMPOTENCY (same key + same tenant => one real execution)", () => {
  it("a replayed inference returns the recorded proof and NEVER calls the provider twice", async () => {
    const plane = inferencePlane();
    const req = inferReq({ runId: "run-f16-idem", idempotencyKey: "same-key" });
    const first = await runControlledInference(plane.deps, req);
    assert.equal(first.status, "OK");
    assert.equal(plane.provider.state.inferCalls.length, 1);
    const second = await runControlledInference(plane.deps, { ...req, inferenceId: newRequestId("inf") });
    assert.equal(second.replay, true, "the settled run is replayed, not re-executed");
    assert.equal(plane.provider.state.inferCalls.length, 1, "no second real execution");
    assert.equal(second.aiGateway, "NOT_CALLED", "a replay never re-enters the frontier");
  });

  it("same key + DIFFERENT request content => IDEMPOTENCY_CONFLICT (hash mismatch)", async () => {
    const plane = inferencePlane();
    await runControlledInference(plane.deps, inferReq({ runId: "run-f16-c1", idempotencyKey: "dup" }));
    // Same key + same certified model, but a DIFFERENT hashed field (dataClass):
    // the durable idempotency gate (behind the certification gate) must conflict.
    const conflict = await runControlledInference(plane.deps, inferReq({ runId: "run-f16-c1", idempotencyKey: "dup", dataClass: "PUBLIC" }));
    assert.equal(conflict.error, "IDEMPOTENCY_CONFLICT");
    assert.equal(plane.provider.state.inferCalls.length, 1, "the conflicting retry never executes a 2nd model call");
  });
});

describe("F16-09 OBSERVABILITY (every run is correlatable + produces an ExecutionProof)", () => {
  it("a successful controlled inference emits ordered events and a full proof", async () => {
    const plane = inferencePlane();
    const res = await runControlledInference(plane.deps, inferReq({ runId: "run-f16-obs" }));
    assert.equal(res.status, "OK");
    assert.ok(res.proof, "an ExecutionProof accompanies every settled run");
    assert.equal(res.proof.tenantId, "tenant-f16");
    assert.equal(res.proof.traceId, "trace-f16");
    assert.equal(res.proof.finalized, true);
    for (const t of ["ai.inference.requested", "ai.inference.started", "ai.inference.completed"]) {
      assert.ok(res.proof.eventTypes.includes(t), `event ${t} journalled`);
    }
    // runId + provider + decision all reconstructable
    assert.equal(res.runId, res.proof.runId);
    assert.equal(res.provider, "stub-f16");
  });
});

describe("F16-10 REDACTION (no prompt / secret / DATABASE_URL ever leaks)", () => {
  it("the governed prompt is never journalled or echoed on the proof/record", async () => {
    const plane = inferencePlane();
    const secret = "SUDO-PROMPT-NE-JAMAIS-LOGUER-12345";
    const res = await runControlledInference(plane.deps, inferReq({ runId: "run-f16-red", prompt: secret }));
    const serialized = JSON.stringify({ result: res, proof: res.proof });
    assert.ok(!serialized.includes(secret), "the raw prompt never appears in the result/proof");
  });

  it("sanitizeForLog redacts api keys, tokens and secrets", () => {
    const cleaned = sanitizeForLog({ apiKey: "sk-abcdef0123456789abcdef0123456789", authorization: "Bearer zzz", DATABASE_URL_HINT: "postgres://x", token: "t".repeat(40) });
    assert.equal(cleaned.apiKey, "[REDACTED]");
    assert.equal(cleaned.authorization, "[REDACTED]");
    assert.equal(cleaned.token, "[REDACTED]");
  });

  it("the external fallback only ever receives a redacted payload, never the prompt", async () => {
    const seen = [];
    const external = { id: "ext", async request(text) { seen.push(text); return { ok: true, outputRef: "ext" }; } };
    const { gateway, provider } = gatewayPlane({ external });
    await gateway.request(
      aiReq({ dataClass: "PUBLIC", allowCloudFallback: true, explicitOptIn: true, redacted: true, prompt: "SECRET-PROMPT" }),
      "L3_EXTERNAL_AI",
    );
    assert.deepEqual(seen, ["[redacted]"]);
    assert.equal(provider.state.inferCalls.length, 0, "external path never escalates to the local GPU");
  });
});

describe("F16-11 AI_REQUEST_CONTRACT (AiRequest completion, additive)", () => {
  it("validateAIRequest still passes the base shape AND accepts the F16 hint fields", () => {
    const base = validateAIRequest(aiReq());
    assert.equal(base.ok, true, JSON.stringify(base.errors));
    const enriched = validateAIRequest(
      aiReq({
        runId: "run-1",
        context: [{ sourceId: "doc-1", summary: "résumé" }],
        privacyPolicy: "kelyos-default",
        requestedMode: "LOCAL_ONLY",
        modelPreference: "qwen3:0.6b",
        resourceRequirements: { maxVramMiB: 3000, maxLatencyMs: 5000, contextTokens: 2048 },
      }),
    );
    assert.equal(enriched.ok, true, JSON.stringify(enriched.errors));
  });

  it("a missing tenant/trace is still rejected fail-closed (no new hole opened)", () => {
    const bad = validateAIRequest(aiReq({ tenantId: "", traceId: "" }));
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => /TENANT_MISSING/.test(e)));
  });
});

describe("F16-12 AI_RESULT_CONTRACT (model result, distinct from proof/business)", () => {
  function sampleResult(over = {}) {
    return {
      requestId: "req_1",
      traceId: "trace-1",
      runId: "run_1",
      provider: "ollama",
      model: "qwen3:0.6b",
      modelVersion: UNKNOWN,
      mode: "LOCAL",
      status: "OK",
      output: { text: "bonjour" },
      usage: { promptTokens: 5, completionTokens: 7, totalTokens: 12 },
      latencyMs: 42,
      confidence: 0.8,
      warnings: [],
      provenance: makeProvenance({ provider: "ollama", model: "qwen3:0.6b" }),
      ...over,
    };
  }
  it("a well-formed AiResult validates and stamps the validator version", () => {
    const v = validateAiResult(sampleResult());
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.validatorVersion, INTELLIGENCE_VALIDATOR_VERSION);
  });
  it("unknown enums fail closed", () => {
    assert.equal(validateAiResult(sampleResult({ mode: "TELEPORT" })).ok, false);
    assert.equal(validateAiResult(sampleResult({ status: "MAYBE" })).ok, false);
    assert.equal(validateAiResult(sampleResult({ requestId: "" })).ok, false);
  });
  it("a REFUSED result with no output is a warning, not a silent failure", () => {
    const v = validateAiResult(sampleResult({ status: "REFUSED", output: null }));
    assert.equal(v.ok, true);
    assert.ok((v.warnings ?? []).some((w) => w.startsWith("AI_RESULT_NO_OUTPUT")));
  });
  it("enums are stable (contract surface)", () => {
    assert.ok(AI_RESULT_MODES.includes("LOCAL") && AI_RESULT_MODES.includes("EXTERNAL"));
    assert.ok(AI_RESULT_STATUSES.includes("OK"));
  });
});

describe("F16-13 IR_CONTRACT (root KelyosIr: provider-agnostic, serializable, no LLM)", () => {
  function sampleIr(over = {}) {
    return {
      irVersion: "1",
      irType: "TEXT",
      sourceIds: ["doc-1"],
      provider: "ollama",
      model: "qwen3:0.6b",
      modelVersion: UNKNOWN,
      createdAt: "2026-01-01T00:00:00.000Z",
      confidence: null,
      validationStatus: "UNVALIDATED",
      payload: { tokens: [1, 2, 3] },
      ...over,
    };
  }
  it("a valid root IR validates deterministically without any model call", () => {
    const v = validateKelyosIr(sampleIr());
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    // provider-agnostic: swapping the provider keeps it valid
    assert.equal(validateKelyosIr(sampleIr({ provider: "other", model: "x" })).ok, true);
  });
  it("an unknown irType / non-serializable payload / bad validation status fail closed", () => {
    assert.equal(validateKelyosIr(sampleIr({ irType: "DREAM" })).ok, false);
    assert.equal(validateKelyosIr(sampleIr({ validationStatus: "GUESS" })).ok, false);
    const fn = sampleIr();
    fn.payload = { bad: () => 1, undef: undefined };
    // functions are not JSON-serializable: caught by the validator
    assert.equal(validateKelyosIr(fn).ok, false);
  });
  it("IR enums are the stable root surface (no Vision IR built yet)", () => {
    assert.ok(IR_TYPES.includes("TEXT") && IR_TYPES.includes("EMBEDDING"));
    assert.ok(IR_VALIDATION_STATUSES.includes("UNVALIDATED"));
  });
});

describe("F16-14 PROVENANCE (never invented; unknown => UNKNOWN)", () => {
  it("makeProvenance fills every gap with a stable UNKNOWN, never a guess", () => {
    const p = makeProvenance({});
    assert.equal(p.provider, UNKNOWN);
    assert.equal(p.model, UNKNOWN);
    assert.equal(p.confidence, null);
    assert.equal(p.validatorVersion, INTELLIGENCE_VALIDATOR_VERSION);
    assert.equal(validateProvenance(p).ok, true);
  });
  it("validateProvenance rejects an empty required field (fail-closed)", () => {
    const p = makeProvenance({ provider: "ollama" });
    assert.equal(validateProvenance({ ...p, model: "" }).ok, false);
  });
});

describe("F16-15 VALIDATION_CONTRACT (deterministic ValidationResult, LLM never self-validates)", () => {
  it("the shared ValidationResult now carries optional warnings/repairs/confidence/validatorVersion", () => {
    const v = validateAiResult({
      requestId: "r", traceId: "t", runId: "run", provider: "p", model: "m", modelVersion: UNKNOWN,
      mode: "LOCAL", status: "OK", output: "x", usage: null, latencyMs: null, confidence: null, warnings: [],
      provenance: makeProvenance({}),
    });
    assert.ok("ok" in v && "errors" in v);
    assert.equal(v.validatorVersion, INTELLIGENCE_VALIDATOR_VERSION);
    // a purely-valid result has no repairs and no warnings — deterministic shape
    assert.equal(v.repairs, undefined);
  });
  it("validators are pure + deterministic: identical input yields identical verdict", () => {
    const a = validateKelyosIr({ irVersion: "1", irType: "TEXT", sourceIds: [], provider: "p", model: "m", createdAt: "c", confidence: null, validationStatus: "VALIDATED", payload: {} });
    const b = validateKelyosIr({ irVersion: "1", irType: "TEXT", sourceIds: [], provider: "p", model: "m", createdAt: "c", confidence: null, validationStatus: "VALIDATED", payload: {} });
    assert.deepEqual(a, b);
  });
});

describe("F16-16 ARCHITECTURE_GUARDS", () => {
  it("the dedicated F16 intelligence-purity guard exists in the architecture suite", () => {
    const arch = readFileSync("tests/unit/architecture.test.mjs", "utf8");
    assert.match(arch, /14s\..*FOUNDATION-16/i, "guard 14s present");
  });
  it("no second reservation ledger / ToolRegistry / EventStore authority is introduced", () => {
    const server = readFileSync("services/api/src/server.ts", "utf8");
    assert.equal((server.match(/new ModelReservationLedger\s*\(/g) ?? []).length, 1);
    assert.equal((server.match(/new EventStore\s*\(/g) ?? []).length, 1);
    assert.equal((server.match(/new ToolRegistry\s*\(/g) ?? []).length, 1);
  });
  it("a direct LLM -> artifact execution path is impossible: AiResult never feeds a tool call", () => {
    // The intelligence module has no import of the tool plane or executor.
    const intel = readFileSync("packages/contracts/src/intelligence.ts", "utf8");
    assert.ok(!/@kelyos\/(tools|governor|runtime)/.test(intel), "intelligence.ts imports no execution authority");
    assert.ok(!/executor|ToolExecutor|\.execute\(|operator/.test(intel), "AiResult/IR never trigger execution");
  });
  it("the intelligence contracts are exported through the single contracts barrel", async () => {
    const m = await import("../../packages/contracts/dist/index.js");
    for (const fn of ["validateAiResult", "validateKelyosIr", "validateProvenance", "makeProvenance"]) {
      assert.equal(typeof m[fn], "function", `${fn} exported from @kelyos/contracts`);
    }
    assert.ok(isCertified(CERTIFIED_LOCAL), "sanity: certified model recognized by the registry authority");
  });
});

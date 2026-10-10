// tests/unit/foundation-28.test.mjs
// FOUNDATION-28 — LOCAL MODEL & INFRASTRUCTURE CERTIFICATION (contract level).
// These tests prove the CERTIFICATION SURFACE and the governed fail-closed
// behaviour WITHOUT requiring the real model to be installed (so they are
// deterministic on any machine). The certified model qwen3:1.7b is reached only
// through the EXISTING single authorities (Governor -> Gateway -> provider seam
// -> release -> reused ExecutionProof). The AI plane is exercised through an
// injected deterministic SEAM provider that reports the certified model as
// installed — this is a PATH proof, NEVER a claim that a real model ran.
// realLocalModelInference / realInferenceProven stay false everywhere (§15/§23).
// The real installed-model proof lives in tests/integration/foundation-28-runtime.test.mjs.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  makeProvenance,
  hashContent,
  runDevelopmentLoop,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";
import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
  isCertified,
  isLocalAllowed,
  localDenyReason,
  getModel,
  listModels,
  certifyModel,
  estimateVramMiB,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";
import { runGovernedDevelopmentLoop } from "../../services/api/dist/development-loop.js";

const TENANT = "tenant-f28";
const CERT = "qwen3:1.7b"; // the FOUNDATION-28 measured + certified local model

/* ------------------------------ test harness ----------------------------- */

/** Deterministic in-process provider SEAM. Reports `installed` as the model
 *  inventory the gateway's availability gate will see. NO network, NO real model. */
function makeProvider(opts = {}) {
  const state = {
    requests: [],
    inferCalls: [],
    loadCalls: [],
    unloadCalls: [],
    statusAvailable: opts.statusAvailable ?? true,
    statusReason: opts.statusReason ?? "OK",
    installed: opts.installed ?? [CERT],
    failInfer: opts.failInfer ?? null,
  };
  return {
    state,
    id: "ollama", // seam impersonates the real provider id for the path proof
    capabilities: ["chat"],
    async status(modelId) {
      if (!state.statusAvailable) return { available: false, reason: state.statusReason, installed: [] };
      const present = state.installed.includes(modelId);
      return { available: present, reason: present ? "OK" : "MODEL_NOT_INSTALLED", installed: state.installed };
    },
    async discover() {
      return state.statusAvailable ? state.installed : [];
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
      state.requests.push(r);
      state.inferCalls.push(r.modelId);
      if (state.failInfer) return { ok: false, error: state.failInfer };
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
    inferenceId: "req-f28-infer",
    tenantId: TENANT,
    runId: "run-f28-infer",
    traceId: "trace-f28-infer",
    modelId: CERT,
    prompt: "what is 2+2",
    task: "chat",
    dataClass: "INTERNAL",
    idempotencyKey: "idem-f28-infer",
    ...over,
  };
}

function validIr(over = {}) {
  return {
    irId: "ir_f28", irVersion: "1", irType: "DOCUMENT", sourceIds: ["src-1"],
    provider: UNKNOWN, model: UNKNOWN, modelVersion: UNKNOWN, createdAt: UNKNOWN,
    confidence: null, validationStatus: "UNVALIDATED", provenance: makeProvenance({}),
    payload: { text: "hello" }, ...over,
  };
}

let seq = 0;
function bridgeReq(over = {}) {
  seq += 1;
  const id = `req-f28-${seq}`;
  const content = { text: "policy" };
  return {
    requestId: id,
    tenantId: TENANT,
    runId: `run-${id}`,
    traceId: `trace-${id}`,
    modelId: CERT,
    prompt: "hello",
    task: "chat",
    dataClass: "INTERNAL",
    idempotencyKey: `idem-${id}`,
    context: {
      policy: { policyId: "pol-1", tenantId: TENANT, maxItems: 10, maxContentChars: 100000, selectionOrder: "RECORD_ID_ASC" },
      sources: [{ sourceId: "src-1", tenantId: TENANT, kind: "DOCUMENT", version: "1", status: "ACTIVE" }],
      records: [{ recordId: "rec-1", sourceId: "src-1", tenantId: TENANT, version: "1", content, contentHash: hashContent(content), provenance: makeProvenance({}), status: "ACTIVE" }],
    },
    ir: validIr(),
    artifactType: "DOCUMENT",
    ...over,
  };
}

/* ------------------- F28 §4/§7 registry certification surface ------------ */

describe("F28-01 the measured model is a CERTIFIED local registry entry", () => {
  it("qwen3:1.7b is present, CERTIFIED and local-allowed", () => {
    const e = getModel(CERT);
    assert.ok(e, "registry lists qwen3:1.7b");
    assert.equal(e.certification, "CERTIFIED");
    assert.equal(e.localAllowed, true);
    assert.equal(e.provider, "local");
    assert.equal(isCertified(CERT), true);
    assert.equal(isLocalAllowed(CERT), true);
  });
  it("its measured VRAM estimate stays strictly under the local budget", () => {
    const e = getModel(CERT);
    assert.ok(e.estimatedVramMiB > 0);
    assert.ok(e.estimatedVramMiB < 3584, `measured ${e.estimatedVramMiB} must be < 3584 MiB local budget`);
    assert.ok(e.estimatedVramMiB <= 4600, "must be within the hard VRAM cap");
    assert.equal(estimateVramMiB(CERT), e.estimatedVramMiB);
  });
  it("availability is recorded as MEASURED AVAILABLE (installed, not assumed)", () => {
    assert.equal(getModel(CERT).availability, "AVAILABLE");
    assert.ok(listModels().some((m) => m.modelId === CERT));
  });
});

describe("F28-02 certification is fail-closed for non-certified models", () => {
  it("an unknown model is not certified and is denied by the registry", () => {
    assert.equal(isCertified("totally-unknown:9b"), false);
    assert.equal(isLocalAllowed("totally-unknown:9b"), false);
    assert.equal(localDenyReason("totally-unknown:9b"), "MODEL_UNKNOWN_DENY");
  });
  it("a CANDIDATE cannot be promoted to CERTIFIED without real evidence", () => {
    assert.throws(() => certifyModel("qwen3:0.6b"), (e) => e.code === "MODEL_CERTIFICATION_REFUSED");
    // with measured evidence, promotion is explicitly allowed (the F28 mechanism)
    const promoted = certifyModel("qwen3:0.6b", { measuredVramMiB: 520, benchmark: "quadro-p2000-sequential" });
    assert.equal(promoted.certification, "CERTIFIED");
  });
});

/* ------------------- F28 §12/§13 governed certification path ------------- */

describe("F28-03 certified model traverses Governor -> Gateway -> provider -> release", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq());
  it("the governed path reaches the model exactly once and releases the slot", async () => {
    assert.equal(res.status, "OK");
    assert.equal(res.ok, true);
    assert.equal(res.provider, "ollama");
    assert.equal(res.aiGateway, "CALLED");
    assert.equal(p.gateway.calls, 1, "exactly ONE governed frontier call");
    assert.deepEqual(p.provider.state.inferCalls, [CERT]);
    assert.deepEqual(p.provider.state.unloadCalls, [CERT], "release/unload happened");
    assert.equal(p.governor.getState().activeCount, 0, "single slot never left occupied");
    assert.equal(res.proof?.finalized, true);
  });
});

describe("F28-04 mandatory absent-model case fails closed before infer (§12)", async () => {
  const p = plane({ installed: [] }); // backend reachable but model NOT installed
  const res = await runControlledInference(p.deps, infReq());
  it("an absent certified model BLOCKS before provider.infer", async () => {
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.aiGateway, "NOT_CALLED");
    assert.deepEqual(p.provider.state.inferCalls, [], "infer NEVER called");
    assert.deepEqual(p.provider.state.loadCalls, [], "load NEVER called");
    assert.equal(res.error, "MODEL_NOT_INSTALLED");
    assert.equal(p.governor.getState().activeCount, 0);
  });
});

describe("F28-05 provider unavailable fails closed (§13 A)", async () => {
  const p = plane({ statusAvailable: false, statusReason: "OLLAMA_UNAVAILABLE" });
  const res = await runControlledInference(p.deps, infReq());
  it("an unreachable backend BLOCKS with no frontier call", async () => {
    assert.equal(res.status, "BLOCKED");
    assert.equal(res.error, "OLLAMA_UNAVAILABLE");
    assert.equal(res.aiGateway, "NOT_CALLED");
    assert.deepEqual(p.provider.state.inferCalls, []);
  });
});

describe("F28-06 unknown / non-certified model is DENIED before the gateway (§13 C)", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq({ modelId: "rogue:9b", inferenceId: "r-rogue", idempotencyKey: "k-rogue", runId: "run-rogue", traceId: "trace-rogue" }));
  it("a model that is not CERTIFIED never reaches the frontier", async () => {
    assert.equal(res.status, "DENIED");
    assert.equal(res.error, "MODEL_NOT_CERTIFIED");
    assert.equal(p.gateway.calls, 0, "gateway never touched for a non-certified model");
    assert.deepEqual(p.provider.state.inferCalls, []);
  });
});

describe("F28-07 single-slot governance under concurrency (§13 Test E)", () => {
  const ai = (requestId, traceId) => ({
    tenantId: TENANT, traceId, requestId, task: "chat", modelId: CERT,
    priority: "operator-plan", timeoutMs: 60000, dataClass: "INTERNAL",
    idempotencyKey: `idem-${requestId}`,
  });
  it("a second reservation cannot double-book the single slot", () => {
    const p = plane();
    const g = p.governor;
    const first = g.decide({ aiRequest: ai("rq1", "t1"), taskClass: "L2_LOCAL_AI" });
    assert.equal(first.verdict, "ALLOW", `expected ALLOW, got ${first.verdict}/${first.reason}`);
    assert.equal(g.getState().activeCount, 1);
    const second = g.decide({ aiRequest: ai("rq2", "t2"), taskClass: "L2_LOCAL_AI" });
    assert.equal(second.verdict, "DEFER", "MAX_LOCAL_AI_CONCURRENCY = 1 => never a second concurrent load");
  });
});

describe("F28-08 inference failure guarantees release (§13 E)", async () => {
  const p = plane({ failInfer: "PROVIDER_SERVER_ERROR" });
  const res = await runControlledInference(p.deps, infReq());
  it("a provider error BLOCKS but the slot is released", async () => {
    assert.equal(res.status, "BLOCKED");
    assert.equal(p.governor.getState().activeCount, 0);
    assert.deepEqual(p.provider.state.unloadCalls, [CERT]);
  });
});

/* ------------------- F28 §14 STOP / CANCEL preserved -------------------- */

describe("F28-09 STOP vs CANCEL preserved through the loop (§14)", async () => {
  it("STOP composes the full chain to PROOF", async () => {
    const p = plane();
    const r = await runGovernedDevelopmentLoop(p.deps, bridgeReq({ control: "STOP" }));
    assert.equal(r.loop.ok, true);
    assert.equal(r.loop.stages.find((s) => s.stage === "PROOF").status, "EXECUTED");
  });
  it("CANCEL aborts composition, produces no artifact, downstream SKIPPED", async () => {
    const p = plane();
    const r = await runGovernedDevelopmentLoop(p.deps, bridgeReq({ control: "CANCEL", idempotencyKey: "k-cancel", requestId: "req-cancel", runId: "run-cancel", traceId: "trace-cancel" }));
    assert.equal(r.loop.artifact, null);
    assert.ok(r.loop.stages.filter((s) => ["IR", "ARTIFACT", "RENDERED"].includes(s.stage)).every((s) => s.status === "SKIPPED"));
  });
});

/* ------------------- F28 §15 honesty (never promoted) ------------------- */

describe("F28-10 honesty: a governed path pass never fabricates a real-model proof", async () => {
  const p = plane();
  const r = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("realLocalModelInference / realInferenceProven stay literal false (§15/§23)", async () => {
    assert.equal(r.classification.realLocalModelInference, false);
    assert.equal(r.classification.realInferenceProven, false);
    assert.equal(r.loop.realInferenceProven, false);
    assert.equal(r.loop.nature, "CONTRACT_EXECUTED");
    assert.equal(r.classification.aiPlane, "RUNTIME-OBSERVED");
  });
});

describe("F28-11 the loop composes every stage when the real model returns a result", async () => {
  const p = plane();
  const r = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("AI_RESULT is EXECUTED and the chain reaches PROOF (§16)", async () => {
    assert.equal(r.inference.status, "OK");
    const stages = r.loop.stages.map((s) => `${s.stage}:${s.status}`);
    for (const st of ["INPUT", "CONTEXT", "AI_REQUEST", "AI_RESULT", "IR", "ARTIFACT", "RENDERED", "OBSERVATION", "PROOF"]) {
      assert.ok(stages.includes(`${st}:EXECUTED`), `${st} must EXECUTE with a real result`);
    }
  });
});

describe("F28-12 context maps to references only through the real path (§7)", async () => {
  const p = plane();
  const r = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("the seam received context as sourceId references (no raw payload)", async () => {
    const aiReq = p.provider.state.requests[0];
    assert.ok(Array.isArray(aiReq.context) && aiReq.context.length === 1);
    assert.equal(aiReq.context[0].sourceId, "src-1");
    assert.ok(!("content" in aiReq.context[0]), "only references, never raw content");
  });
});

describe("F28-13 prompt is never journalled (§22)", async () => {
  const p = plane();
  const res = await runControlledInference(p.deps, infReq({ prompt: "SUPER-SECRET-PROMPT-XYZ" }));
  it("no persisted event carries the raw prompt", async () => {
    const rows = await p.store.listEvents(
      { tenantId: TENANT, traceId: res.traceId, actorId: res.inferenceId },
      res.runId,
    );
    const dump = JSON.stringify(rows);
    assert.ok(rows.length > 0, "events journalled through the single EventStore");
    assert.ok(!dump.includes("SUPER-SECRET-PROMPT-XYZ"), "raw prompt must never be persisted (§22)");
  });
});

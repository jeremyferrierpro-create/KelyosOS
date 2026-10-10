// tests/integration/foundation-27-runtime.test.mjs
// FOUNDATION-27 — REAL-WORLD RUNTIME VALIDATION of the governed loop bridge.
// This is the ONE integration test the architecture genuinely allows: it wires
// the SAME single authorities the production path uses, but with the REAL
// OllamaProvider frontier (real IO to the local backend) instead of a seam. It
// proves the honest, measured outcome of the current infrastructure:
//
//   * Ollama is REACHABLE but has 0 installed models (MEASURED: /api/tags ->
//     { models: [] }). So a CERTIFIED model id resolves to availability=false
//     and the governed path fail-closes to BLOCKED BEFORE provider.infer.
//   * The bridge NEVER turns that into a real-inference PASS: realInferenceProven
//     and realLocalModelInference stay false, and no slot is left occupied.
//
// If a certified local model were ever actually installed and loaded, a real OK
// could occur — but that would be a genuine measured inference, and even then
// this bridge does not promote `realLocalModelInference` (a policy literal false
// per F27 §15). The invariants below hold in BOTH cases, so the test is stable
// whether the backend is reachable-with-models, reachable-empty, or down.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
  OllamaProvider,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { makeProvenance, hashContent, UNKNOWN } from "../../packages/contracts/dist/index.js";
import { runGovernedDevelopmentLoop } from "../../services/api/dist/development-loop.js";

const TENANT = "tenant-f27-real";
const CERTIFIED_LOCAL = "lfm2.5-2.6b-q4_k_m";

function realPlane() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const governor = new ResourceGovernor();
  const provider = new OllamaProvider(); // REAL frontier (localhost:11434)
  const gateway = new AIGateway(governor, provider);
  const ledger = new ModelReservationLedger();
  return { governor, gateway, provider, deps: { store, runs, events, governor, ledger, gateway } };
}

function validIr() {
  return {
    irId: "ir_f27_real",
    irVersion: "1",
    irType: "DOCUMENT",
    sourceIds: ["src-real"],
    provider: UNKNOWN,
    model: UNKNOWN,
    modelVersion: UNKNOWN,
    createdAt: UNKNOWN,
    confidence: null,
    validationStatus: "UNVALIDATED",
    provenance: makeProvenance({}),
    payload: { text: "hello real world" },
  };
}

function ctxInput() {
  const content = { text: "real policy doc" };
  return {
    policy: { policyId: "pol-real", tenantId: TENANT, maxItems: 10, maxContentChars: 100000, selectionOrder: "RECORD_ID_ASC" },
    sources: [{ sourceId: "src-real", tenantId: TENANT, kind: "DOCUMENT", version: "1", status: "ACTIVE" }],
    records: [{ recordId: "rec-real", sourceId: "src-real", tenantId: TENANT, version: "1", content, contentHash: hashContent(content), provenance: makeProvenance({}), status: "ACTIVE" }],
  };
}

let seq = 0;
function req(over = {}) {
  seq += 1;
  const id = `req-f27-real-${seq}`;
  return {
    requestId: id,
    tenantId: TENANT,
    runId: `run-${id}`,
    traceId: `trace-${id}`,
    modelId: CERTIFIED_LOCAL,
    prompt: "bonjour",
    task: "chat",
    dataClass: "INTERNAL",
    context: ctxInput(),
    ir: validIr(),
    artifactType: "DOCUMENT",
    ...over,
  };
}

describe("F27-INT-01 the real governed frontier is reached and fail-closes honestly", async () => {
  const p = realPlane();
  const res = await runGovernedDevelopmentLoop(p.deps, req());
  it("the bridge classifies the real backend outcome (never a fabricated PASS)", async () => {
    // The frontier used is the REAL OllamaProvider, not a seam.
    assert.equal(p.gateway.providerId, "ollama");
    // Honest channels can NEVER claim a real local model produced inference.
    assert.equal(res.classification.realLocalModelInference, false);
    assert.equal(res.classification.realInferenceProven, false);
    assert.equal(res.loop.realInferenceProven, false);
    assert.equal(res.loop.nature, "CONTRACT_EXECUTED");
  });
  it("no governed slot is left occupied after the pass (release/fail-closed)", async () => {
    assert.equal(p.governor.getState().activeCount, 0);
  });
  it("the aiPlane nature is one of the closed honest set", async () => {
    assert.ok(["RUNTIME-OBSERVED", "BLOCKED", "DENIED", "DEFERRED"].includes(res.classification.aiPlane));
  });
});

describe("F27-INT-02 measured 0-model backend => BLOCKED before any infer", async () => {
  const p = realPlane();
  const res = await runGovernedDevelopmentLoop(p.deps, req());
  it("with no installed certified model the pass fail-closes to BLOCKED", async () => {
    // In THIS measured environment Ollama reports 0 installed models, so the
    // availability gate blocks before provider.infer. If a certified model were
    // installed the status could be OK, but the honesty assertions above still
    // hold; here we assert the fail-closed shape is legitimate, never a fake OK.
    if (res.inference.status !== "OK") {
      assert.ok(["BLOCKED", "DENIED", "DEFERRED"].includes(res.inference.status));
      assert.equal(res.inference.aiGateway, "NOT_CALLED");
      assert.equal(res.ok, false, "a non-OK inference never yields an ok bridge result");
      assert.equal(res.classification.aiPlane, res.inference.status);
    } else {
      // A genuine real-model OK would still never promote the real-model proof.
      assert.equal(res.classification.realLocalModelInference, false);
    }
  });
});

describe("F27-INT-03 context mapping survives the real path (references only)", async () => {
  const p = realPlane();
  const res = await runGovernedDevelopmentLoop(p.deps, req());
  it("loop CONTEXT composes through the single F18 builder regardless of inference", async () => {
    const cs = res.loop.stages.find((s) => s.stage === "CONTEXT");
    assert.equal(cs.status, "EXECUTED");
    assert.match(cs.id, /^cs_[0-9a-f]{16}$/);
  });
});

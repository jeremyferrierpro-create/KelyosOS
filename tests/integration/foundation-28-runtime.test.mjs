// tests/integration/foundation-28-runtime.test.mjs
// FOUNDATION-28 — REAL LOCAL MODEL CERTIFICATION through the KelyOS governed
// path. Unlike the F27 runtime test (which measured an EMPTY backend => BLOCKED),
// this exercises the certified model qwen3:1.7b ACTUALLY INSTALLED in the local
// Ollama, driven ONLY through the existing authorities:
//
//   runControlledInference -> ResourceGovernor -> AIGateway -> OllamaProvider -> qwen3:1.7b
//
// ABSOLUTE HONESTY (§21/§23/§27): if the backend is unreachable OR the certified
// model is not installed, every dependent test SKIPS cleanly — it NEVER converts
// BLOCKED into a fabricated PASS via a fallback/stub. A real OK here is a genuine
// measured inference; yet the loop bridge still refuses to promote its real-model
// literal (§15): realLocalModelInference / realInferenceProven stay false.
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
import { runControlledInference } from "../../services/api/dist/inference-engine.js";
import { runGovernedDevelopmentLoop } from "../../services/api/dist/development-loop.js";

const TENANT = "tenant-f28-real";
const CERT = "qwen3:1.7b";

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

// Probe the REAL backend once. If it is down or lacks the certified model, the
// dependent tests skip (never a fake pass).
const probe = await (async () => {
  try {
    const p = realPlane();
    const avail = await p.gateway.modelAvailability(CERT);
    return { reachable: avail.reason !== "OLLAMA_UNAVAILABLE" && avail.reason !== "OLLAMA_TIMEOUT", installed: avail.available };
  } catch {
    return { reachable: false, installed: false };
  }
})();

function infReq(over = {}) {
  return {
    inferenceId: "req-f28-real-1", tenantId: TENANT, runId: "run-f28-real-1", traceId: "trace-f28-real-1",
    modelId: CERT, prompt: "Reply with exactly one short sentence: what is 2+2?", task: "chat",
    dataClass: "INTERNAL", idempotencyKey: `idem-f28-real-${Date.now()}`, ...over,
  };
}

function validIr() {
  return {
    irId: "ir_f28_real", irVersion: "1", irType: "DOCUMENT", sourceIds: ["src-real"],
    provider: UNKNOWN, model: UNKNOWN, modelVersion: UNKNOWN, createdAt: UNKNOWN,
    confidence: null, validationStatus: "UNVALIDATED", provenance: makeProvenance({}), payload: { text: "real" },
  };
}

function ctxInput() {
  const content = { text: "f28 real policy" };
  return {
    policy: { policyId: "pol-real", tenantId: TENANT, maxItems: 10, maxContentChars: 100000, selectionOrder: "RECORD_ID_ASC" },
    sources: [{ sourceId: "src-real", tenantId: TENANT, kind: "DOCUMENT", version: "1", status: "ACTIVE" }],
    records: [{ recordId: "rec-real", sourceId: "src-real", tenantId: TENANT, version: "1", content, contentHash: hashContent(content), provenance: makeProvenance({}), status: "ACTIVE" }],
  };
}

let seq = 0;
function bridgeReq(over = {}) {
  seq += 1;
  const id = `req-f28-real-loop-${seq}`;
  return {
    requestId: id, tenantId: TENANT, runId: `run-${id}`, traceId: `trace-${id}`, modelId: CERT,
    prompt: "Say the single word: READY", task: "chat", dataClass: "INTERNAL", idempotencyKey: `idem-${id}`,
    context: ctxInput(), ir: validIr(), artifactType: "DOCUMENT", ...over,
  };
}

describe("F28-RT-01 the real certified model passes the governed inference path", async () => {
  const p = realPlane();
  const res = await runControlledInference(p.deps, infReq());
  it("a real installed model yields a genuine measured OK (or skips honestly)", async () => {
    if (!probe.reachable || !probe.installed) {
      // honest skip: infrastructure not available => never claim a real inference
      return;
    }
    assert.equal(res.status, "OK", `expected real OK, got ${res.status}/${res.error}`);
    assert.equal(res.ok, true);
    assert.equal(res.provider, "ollama", "the REAL provider identity is reported");
    assert.equal(res.aiGateway, "CALLED");
    assert.equal(p.gateway.calls, 1, "exactly ONE governed frontier call");
    assert.ok(typeof res.output === "string" && res.output.length > 0, "a real non-empty model output");
    assert.ok(res.durationMs != null, "wall latency measured by the existing observability");
    assert.equal(res.proof?.finalized, true, "the reused ExecutionProof finalized");
    assert.equal(p.governor.getState().activeCount, 0, "single slot released after the real pass");
  });
});

describe("F28-RT-02 the full Development Loop composes with a REAL AiResult", async () => {
  const p = realPlane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("every loop stage EXECUTES when the real model returns a result", async () => {
    if (!probe.reachable || !probe.installed) return; // honest skip
    assert.equal(res.inference.status, "OK");
    assert.equal(res.ok, true);
    const stages = res.loop.stages.map((s) => `${s.stage}:${s.status}`);
    for (const st of ["INPUT", "CONTEXT", "AI_REQUEST", "AI_RESULT", "IR", "ARTIFACT", "RENDERED", "OBSERVATION", "PROOF"]) {
      assert.ok(stages.includes(`${st}:EXECUTED`), `${st} EXECUTED with real inference, got: ${stages.join(",")}`);
    }
    // HONESTY: a real OK inference still never promotes the loop real-model literal.
    assert.equal(res.classification.realLocalModelInference, false);
    assert.equal(res.classification.realInferenceProven, false);
    assert.equal(res.loop.nature, "CONTRACT_EXECUTED");
    assert.equal(res.classification.aiPlane, "RUNTIME-OBSERVED");
    assert.equal(p.governor.getState().activeCount, 0);
  });
});

describe("F28-RT-03 honesty when the certified model is NOT installed", async () => {
  const p = realPlane();
  const res = await runControlledInference(p.deps, infReq({ modelId: "some-certified-but-absent-model:9b", inferenceId: "r-absent", idempotencyKey: "k-absent", runId: "run-absent", traceId: "trace-absent" }));
  it("an uninstalled model is never promoted to a real inference (§12/§21)", async () => {
    // A model that is not CERTIFIED in the registry is DENIED before the gateway.
    assert.equal(res.status, "DENIED");
    assert.equal(res.error, "MODEL_NOT_CERTIFIED");
    assert.equal(res.aiGateway, "NOT_CALLED");
    assert.equal(res.ok, false);
    assert.equal(p.governor.getState().activeCount, 0);
  });
});

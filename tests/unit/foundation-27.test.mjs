// tests/unit/foundation-27.test.mjs
// FOUNDATION-27 — GOVERNED DEVELOPMENT LOOP RUNTIME INTEGRATION.
// These tests prove the single F27 bridge wires the F26 CONTRACT loop into the
// EXISTING governed runtime (Governor -> Gateway -> provider seam -> release ->
// ExecutionProof) WITHOUT any parallel authority, and CLASSIFIES honestly.
// The AI plane is exercised through an INJECTED deterministic provider (a test
// SEAM, NEVER a real-model proof). The mandatory absent-model case (§12) and the
// fail-closed matrix (§13) are proven with provider.infer NEVER called. No test
// here claims a real local model ran; realLocalModelInference / realInferenceProven
// must stay false everywhere (§15/§23).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  makeProvenance,
  hashContent,
  buildContextSnapshot,
  validateAiResult,
  validateIr,
  runDevelopmentLoop,
  validateInferenceRequest,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";
import {
  AIGateway,
  ResourceGovernor,
  ModelReservationLedger,
} from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import {
  runGovernedDevelopmentLoop,
  GOVERNED_AI_PLANE_NATURES,
  GOVERNED_LOOP_INTEGRATION_VERSION,
} from "../../services/api/dist/development-loop.js";

const TENANT = "tenant-f27";
const CERTIFIED_LOCAL = "lfm2.5-2.6b-q4_k_m"; // CERTIFIED + localAllowed (F16)

/* ------------------------------ test harness ----------------------------- */

/** Deterministic in-process provider SEAM. Records the FULL AIRequest it was
 *  handed (so the context mapping is observable) + load/infer/unload. NO wire. */
function makeProvider(opts = {}) {
  const state = {
    requests: [],
    inferCalls: [],
    loadCalls: [],
    unloadCalls: [],
    statusAvailable: opts.statusAvailable ?? true,
    statusReason: opts.statusReason ?? "OK",
    failInfer: opts.failInfer ?? null,
  };
  return {
    state,
    id: "seam-f27",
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
      state.requests.push(r);
      state.inferCalls.push(r.modelId);
      if (state.failInfer) return { ok: false, error: state.failInfer };
      return { ok: true, outputRef: `seam:${r.modelId}:${r.requestId}`, text: "OK", usage: null };
    },
  };
}

/** Full governed plane (real authorities + seam provider), one store each. */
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

function validIr(over = {}) {
  return {
    irId: "ir_f27_demo",
    irVersion: "1",
    irType: "DOCUMENT",
    sourceIds: ["src-1"],
    provider: UNKNOWN,
    model: UNKNOWN,
    modelVersion: UNKNOWN,
    createdAt: UNKNOWN,
    confidence: null,
    validationStatus: "UNVALIDATED",
    provenance: makeProvenance({}),
    payload: { text: "hello world" },
    ...over,
  };
}

function ctxInput(over = {}) {
  const content = { text: "policy doc" };
  const provenance = makeProvenance({});
  return {
    policy: { policyId: "pol-1", tenantId: TENANT, maxItems: 10, maxContentChars: 100000, selectionOrder: "RECORD_ID_ASC" },
    sources: [{ sourceId: "src-1", tenantId: TENANT, kind: "DOCUMENT", version: "1", status: "ACTIVE" }],
    records: [{ recordId: "rec-1", sourceId: "src-1", tenantId: TENANT, version: "1", content, contentHash: hashContent(content), provenance, status: "ACTIVE" }],
    ...over,
  };
}

let seq = 0;
function bridgeReq(over = {}) {
  seq += 1;
  const id = `req-f27-${seq}`;
  return {
    requestId: id,
    tenantId: TENANT,
    runId: `run-${id}`,
    traceId: `trace-${id}`,
    modelId: CERTIFIED_LOCAL,
    prompt: "bonjour",
    task: "chat",
    dataClass: "INTERNAL",
    ir: validIr(),
    artifactType: "DOCUMENT",
    ...over,
  };
}

function stageOf(r, name) {
  return r.stages.find((s) => s.stage === name);
}

/* ------------- F27-01..F27-05 the single bridge + governed path ---------- */

describe("F27-01 the bridge runs the governed inference path and composes the loop", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("returns a full result with inference + loop + classification", async () => {
    assert.equal(res.validatorVersion, GOVERNED_LOOP_INTEGRATION_VERSION);
    assert.equal(typeof res.inference, "object");
    assert.equal(typeof res.loop, "object");
    assert.equal(res.classification.loopComposition, "CONTRACT-PROVEN");
    assert.ok(GOVERNED_AI_PLANE_NATURES.includes(res.classification.aiPlane));
  });
  it("the seam model was actually reached through the gateway (inference OK)", async () => {
    assert.equal(res.inference.status, "OK");
    assert.equal(res.inference.aiGateway, "CALLED");
    assert.equal(p.provider.state.inferCalls.length, 1);
    assert.equal(res.classification.aiPlane, "RUNTIME-OBSERVED");
  });
});

describe("F27-02 the F26 loop is reached and composes every stage", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("IR / ARTIFACT / RENDERED / OBSERVATION / PROOF all execute", async () => {
    for (const s of ["IR", "ARTIFACT", "RENDERED", "OBSERVATION", "PROOF"]) {
      assert.equal(stageOf(res.loop, s).status, "EXECUTED", `${s} should execute`);
    }
    assert.equal(res.loop.ok, true);
  });
});

describe("F27-03 a seam model result feeds the loop's single validateAiResult", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("AI_RESULT is EXECUTED and the projected AiResult validates", async () => {
    assert.equal(stageOf(res.loop, "AI_RESULT").status, "EXECUTED");
    // reconstruct the projected AiResult the same way the bridge does and check
    // it is a genuine F16 contract (never a fabricated shape):
    const ai = {
      requestId: res.inference.inferenceId,
      traceId: res.inference.traceId,
      runId: res.inference.runId,
      provider: res.inference.provider,
      model: res.inference.modelId,
      modelVersion: UNKNOWN,
      mode: "LOCAL",
      status: "OK",
      output: res.inference.output,
      usage: res.inference.usage,
      latencyMs: res.inference.durationMs,
      confidence: null,
      warnings: [],
      provenance: makeProvenance({ provider: res.inference.provider, model: res.inference.modelId }),
    };
    assert.equal(validateAiResult(ai).ok, true);
  });
});

describe("F27-04 the bridge performs no network IO of its own", async () => {
  const had = "fetch" in globalThis;
  const real = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("bridge used the network");
  };
  try {
    const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
    it("still runs (all IO goes through the gateway seam, not fetch)", async () => {
      assert.equal(res.inference.status, "OK");
    });
  } finally {
    if (had) globalThis.fetch = real;
    else delete globalThis.fetch;
  }
});

describe("F27-05 the ExecutionProof is REUSED from the governed inference (no second proof)", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("the inference carries the single ExecutionProof shape", async () => {
    assert.ok(res.inference.proof, "a reused ExecutionProof must be present");
    assert.equal(res.inference.proof.runId, res.inference.runId);
    assert.equal(res.inference.proof.tenantId, TENANT);
    assert.ok(Array.isArray(res.inference.proof.eventTypes));
    assert.ok(res.inference.proof.eventTypes.includes("ai.inference.completed"));
  });
});

/* ------------------- F27-06..F27-10 context mapping (§7) ----------------- */

describe("F27-06 ContextSnapshot is mapped onto AIRequest.context as references only", async () => {
  const p = plane();
  await runGovernedDevelopmentLoop(p.deps, bridgeReq({ context: ctxInput() }));
  it("the seam provider received context carrying sourceId but NO raw payload", async () => {
    const req = p.provider.state.requests[0];
    assert.ok(Array.isArray(req.context), "AIRequest.context must be present");
    assert.deepEqual(req.context, [{ sourceId: "src-1" }]);
    const serialized = JSON.stringify(req.context);
    assert.ok(!serialized.includes("policy doc"), "raw context content must never be smuggled as a reference");
  });
});

describe("F27-07 the loop CONTEXT stage is composed via the single F18 builder", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ context: ctxInput() }));
  it("CONTEXT executes with a real snapshotId in the trace", async () => {
    const cs = stageOf(res.loop, "CONTEXT");
    assert.equal(cs.status, "EXECUTED");
    assert.match(cs.id, /^cs_[0-9a-f]{16}$/);
    assert.ok(res.loop.trace.includes(cs.id));
  });
});

describe("F27-08 the snapshot hash + tenant are preserved by the mapping", async () => {
  const input = ctxInput();
  const built = buildContextSnapshot(input);
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ context: input }));
  it("the recorded context content hash equals the single builder's hash", async () => {
    assert.equal(stageOf(res.loop, "CONTEXT").contentHash, built.snapshot.snapshotHash);
    assert.equal(res.loop.tenantId, TENANT);
  });
});

describe("F27-09 a cross-tenant context is refused at the bridge edge (§7 no cross-tenant)", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(
    p.deps,
    bridgeReq({ context: ctxInput({ policy: { policyId: "p", tenantId: "tenant-z", maxItems: 1, maxContentChars: 10, selectionOrder: "RECORD_ID_ASC" } }) }),
  );
  it("BRIDGE_TENANT_MISMATCH and NO governed authority is touched", async () => {
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BRIDGE_TENANT_MISMATCH"));
    assert.equal(res.classification.aiPlane, "DENIED");
    assert.equal(p.provider.state.inferCalls.length, 0, "a refused bridge never reaches the model");
    assert.equal(res.inference.aiGateway, "NOT_CALLED");
  });
});

describe("F27-10 no context => no AIRequest.context, loop CONTEXT NOT_PROVIDED", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("the seam request carries no context and the loop is honest", async () => {
    const req = p.provider.state.requests[0];
    assert.equal(req.context, undefined);
    assert.equal(stageOf(res.loop, "CONTEXT").status, "NOT_PROVIDED");
  });
});

/* ---------- F27-11..F27-16 fail-closed matrix (§12/§13) ------------------ */

describe("F27-11 (§12 MANDATORY) absent certified model => BLOCKED, provider.infer NOT CALLED", async () => {
  const p = plane({ statusAvailable: false, statusReason: "MODEL_NOT_INSTALLED" });
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("Governor/gateway block before the model; resource never occupied", async () => {
    assert.equal(res.inference.status, "BLOCKED");
    assert.equal(res.inference.error, "MODEL_NOT_INSTALLED");
    assert.equal(res.inference.aiGateway, "NOT_CALLED");
    assert.equal(p.provider.state.inferCalls.length, 0);
    assert.equal(p.provider.state.loadCalls.length, 0);
    assert.equal(p.governor.getState().activeCount, 0, "no slot is left occupied");
    assert.equal(res.classification.aiPlane, "BLOCKED");
    assert.equal(res.classification.realInferenceProven, false);
  });
  it("the loop honestly reports AI_RESULT NOT_PROVIDED (no fabricated result)", async () => {
    assert.equal(stageOf(res.loop, "AI_RESULT").status, "NOT_PROVIDED");
  });
});

describe("F27-12 (§13-A) provider unavailable => BLOCKED, never a fake success", async () => {
  const p = plane({ statusAvailable: false, statusReason: "OLLAMA_UNAVAILABLE" });
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("fail-closed BLOCKED and provider untouched", async () => {
    assert.equal(res.inference.status, "BLOCKED");
    assert.equal(res.classification.aiPlane, "BLOCKED");
    assert.equal(p.provider.state.inferCalls.length, 0);
    assert.equal(res.classification.realLocalModelInference, false);
  });
});

describe("F27-13 (§13-C) unknown / un-certified model => DENIED before the frontier", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq({ modelId: "ghost-model:9b" }));
  it("certification gate denies without ever asking the gateway", async () => {
    assert.equal(res.inference.status, "DENIED");
    assert.equal(res.inference.aiGateway, "NOT_CALLED");
    assert.equal(p.provider.state.inferCalls.length, 0);
    assert.equal(res.classification.aiPlane, "DENIED");
  });
});

describe("F27-14 (§13-F) invalid IR => NO ARTIFACT / RENDER (fail-closed downstream)", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ ir: { notAnIr: true } }));
  it("loop IR REFUSED, no artifact, no rendered, no external target", async () => {
    assert.equal(res.loop.ok, false);
    assert.equal(stageOf(res.loop, "IR").status, "REFUSED");
    assert.equal(res.loop.artifact, null);
    assert.equal(res.loop.rendered, null);
    assert.ok(res.loop.issues.some((i) => i.code === "LOOP_IR_INVALID"));
    // inference itself may be OK (seam) but the composition halts at IR:
    assert.equal(res.classification.aiPlane, "RUNTIME-OBSERVED");
  });
});

describe("F27-15 (§13-E) inference failure => BLOCKED with guaranteed release", async () => {
  const p = plane({ failInfer: "INFER_TIMEOUT" });
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("the model was reached once, failed, and the slot was released", async () => {
    assert.equal(res.inference.status, "BLOCKED");
    assert.equal(p.provider.state.inferCalls.length, 1, "reached the seam exactly once");
    assert.equal(p.governor.getState().activeCount, 0, "release is guaranteed on failure");
    assert.equal(res.classification.aiPlane, "BLOCKED");
    assert.equal(res.classification.realLocalModelInference, false);
  });
});

describe("F27-16 (§13-H) invalid render representation => NO rendered / NO external target", async () => {
  const res = await runGovernedDevelopmentLoop(
    plane().deps,
    bridgeReq({ render: { metadata: { bad: { nested: 1 } } } }),
  );
  it("loop RENDERED REFUSED, rendered null", async () => {
    assert.equal(res.loop.ok, false);
    assert.equal(stageOf(res.loop, "RENDERED").status, "REFUSED");
    assert.equal(res.loop.rendered, null);
    assert.ok(res.loop.issues.some((i) => i.code === "LOOP_RENDERED_INVALID"));
  });
});

/* ------------------- F27-17..F27-20 STOP vs CANCEL (§14) ----------------- */

describe("F27-17 STOP is the normal bounded termination", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("loop control STOP with OBSERVATION + PROOF executed", async () => {
    assert.equal(res.loop.control, "STOP");
    assert.equal(stageOf(res.loop, "PROOF").status, "EXECUTED");
  });
});

describe("F27-18 CANCEL aborts composition and stays distinct from STOP (§14)", async () => {
  const stop = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ requestId: "req-stop" }));
  const cancel = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ requestId: "req-cancel", control: "CANCEL" }));
  it("CANCEL yields no artifact and a different loopId; never a silent inference success", async () => {
    assert.equal(cancel.loop.control, "CANCEL");
    assert.equal(cancel.loop.artifact, null);
    assert.notEqual(stop.loop.loopId, cancel.loop.loopId);
    assert.equal(cancel.classification.realInferenceProven, false);
  });
});

describe("F27-19 an invalid control is refused by the loop (never defaulted to success)", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ control: "ABORT" }));
  it("loop refuses with LOOP_CONTROL_INVALID", async () => {
    assert.equal(res.loop.ok, false);
    assert.ok(res.loop.issues.some((i) => i.code === "LOOP_CONTROL_INVALID"));
  });
});

describe("F27-20 a malformed bridge request is refused before any authority runs", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq({ tenantId: "" }));
  it("BRIDGE_REQUEST_INVALID, no governed call, aiPlane DENIED", async () => {
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BRIDGE_REQUEST_INVALID"));
    assert.equal(res.classification.aiPlane, "DENIED");
    assert.equal(p.provider.state.inferCalls.length, 0);
  });
});

/* ------------- F27-21..F27-26 honesty (§15) + single authority ----------- */

describe("F27-21 a seam / simulated run is NEVER promoted to real inference", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("realInferenceProven + realLocalModelInference stay false even on inference OK", async () => {
    assert.equal(res.inference.status, "OK", "precondition: the seam produced a result");
    assert.equal(res.classification.realInferenceProven, false);
    assert.equal(res.classification.realLocalModelInference, false);
    assert.equal(res.loop.realInferenceProven, false);
    assert.equal(res.loop.nature, "CONTRACT_EXECUTED");
  });
});

describe("F27-22 the bridge never emits a RUNTIME_EXECUTED / REAL nature", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("nature is CONTRACT_EXECUTED, external flags all false", async () => {
    assert.notEqual(res.loop.nature, "REAL_EXTERNAL_EXECUTION");
    assert.equal(res.loop.external.provider, false);
    assert.equal(res.loop.external.network, false);
    assert.equal(res.loop.external.figma, false);
  });
});

describe("F27-23 the loop composition level is CONTRACT-PROVEN regardless of the seam", async () => {
  const okRes = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  const blocked = await runGovernedDevelopmentLoop(plane({ statusAvailable: false, statusReason: "MODEL_NOT_INSTALLED" }).deps, bridgeReq());
  it("both classify loopComposition as CONTRACT-PROVEN (never runtime-inflated)", async () => {
    assert.equal(okRes.classification.loopComposition, "CONTRACT-PROVEN");
    assert.equal(blocked.classification.loopComposition, "CONTRACT-PROVEN");
  });
});

describe("F27-24 the bridge reuses the single Observation / Proof vocabulary (no new type)", async () => {
  const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
  it("no parallel observation/proof authority is exported", async () => {
    const mod = readFileSync("services/api/src/development-loop.ts", "utf8");
    assert.ok(!/\b(interface|class)\s+(RuntimeObservation|LoopObservation|AIObservation|RuntimeExecutionProof|LoopExecutionProof)\b/.test(mod), "bridge declares no parallel observation/proof authority (§16)");
    assert.equal(typeof res.loop.stages.find((s) => s.stage === "OBSERVATION").stage, "string");
  });
});

describe("F27-25 the bridge creates no parallel Governor/Gateway/Provider/Registry", () => {
  const src = readFileSync("services/api/src/development-loop.ts", "utf8");
  it("no second authority is constructed or defined", () => {
    assert.ok(!/new\s+(ResourceGovernor|AIGateway|ModelRegistry|ModelReservationLedger|EventStore|RunRegistry|DataStore|OllamaProvider)\b/.test(src));
    assert.ok(!/\b(interface|class)\s+(KelyosIr|AiResult|Provenance|AIRequest|InferenceRequest|InferenceResult|ExecutionProof)\b/.test(src));
  });
});

describe("F27-26 the bridge never calls provider.infer / decide / admission directly", () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const src = strip(readFileSync("services/api/src/development-loop.ts", "utf8"));
  it("no direct frontier/admission coupling in code", () => {
    assert.ok(!/\.infer\s*\(/.test(src));
    assert.ok(!/decideAdmission\s*\(|\.decide\s*\(/.test(src));
    assert.ok(!/fetch\s*\(/.test(src));
  });
});

/* ------------------ F27-27..F27-32 invariants + determinism -------------- */

describe("F27-27 the bridge uses no clock / randomness (loop determinism preserved §20)", () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const src = strip(readFileSync("services/api/src/development-loop.ts", "utf8"));
  it("no Math.random / Date.now / new Date in the bridge", () => {
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(src));
  });
});

describe("F27-28 the projected AiResult provenance is clock-free (UNKNOWN, never fabricated)", async () => {
  const p = plane();
  await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  const req = p.provider.state.requests[0];
  it("the loop's IR/artifact provenance createdAt stays UNKNOWN (no clock leak §16)", async () => {
    assert.ok(req.requestId, "seam request recorded");
    const res = await runGovernedDevelopmentLoop(plane().deps, bridgeReq());
    assert.equal(res.loop.artifact.provenance.createdAt, UNKNOWN);
  });
});

describe("F27-29 the loop result is byte-deterministic for identical seam inputs (§16)", async () => {
  const a = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ requestId: "req-det", runId: "run-det", traceId: "trace-det" }));
  const b = await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ requestId: "req-det", runId: "run-det", traceId: "trace-det" }));
  it("identical loopId across runs (bridge does not inject nondeterminism)", async () => {
    assert.equal(a.loop.loopId, b.loop.loopId);
  });
});

describe("F27-30 the bridge output is a fresh envelope, inputs are not mutated", async () => {
  const ir = validIr();
  const before = JSON.stringify(ir);
  await runGovernedDevelopmentLoop(plane().deps, bridgeReq({ ir }));
  it("the input IR is byte-identical after the run", async () => {
    assert.equal(JSON.stringify(ir), before);
  });
});

describe("F27-31 the same InferenceRequest contract is reused (no RuntimeAIRequest etc §8)", () => {
  const src = readFileSync("services/api/src/development-loop.ts", "utf8");
  it("no parallel request type is declared", () => {
    assert.ok(!/\b(interface|type|class)\s+(RuntimeAIRequest|DevelopmentLoopRequest|VoiceAIRequest|BusinessAIRequest|RuntimeInferenceRequest)\b/.test(src));
  });
});

describe("F27-32 the prompt is never re-persisted by the bridge (§22)", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq({ prompt: "SECRET-PROMPT-TEXT" }));
  it("the proof/event stream does not carry the raw prompt", async () => {
    const evtTypes = res.inference.proof?.eventTypes ?? [];
    assert.ok(evtTypes.length > 0, "events journalled through the single EventStore");
    const rows = await p.store.listEvents({ tenantId: TENANT, traceId: res.inference.traceId, actorId: res.inference.inferenceId }, res.inference.runId);
    const dump = JSON.stringify(rows);
    assert.ok(!dump.includes("SECRET-PROMPT-TEXT"), "raw prompt must never be persisted (§22)");
  });
});

/* ---------------- F27-33..F27-36 single consumer + infra honesty --------- */

function listTs(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const pth = join(dir, e);
    if (statSync(pth).isDirectory()) out.push(...listTs(pth));
    else if (pth.endsWith(".ts")) out.push(pth);
  }
  return out;
}

describe("F27-33 the loop has exactly one sanctioned runtime consumer", () => {
  const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src", "packages/data/src", "packages/security/src"];
  it("only services/api/src/development-loop.ts consumes the loop", () => {
    const consumers = [];
    for (const root of roots) {
      for (const file of listTs(root)) {
        if (/runDevelopmentLoop|DevelopmentLoopInput|DevelopmentLoopResult|LOOP_STAGES|LOOP_VALIDATOR_VERSION/.test(readFileSync(file, "utf8"))) {
          consumers.push(file.replace(/\\/g, "/"));
        }
      }
    }
    assert.deepEqual(consumers, ["services/api/src/development-loop.ts"]);
  });
});

describe("F27-34 the bridge delegates admission to the single Governor (F08 gate)", async () => {
  const p = plane();
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("the gateway (which consults the Governor) was the only frontier used", async () => {
    assert.equal(p.gateway.calls, 1, "exactly one governed gateway request");
    assert.equal(res.inference.provider, "seam-f27", "the reused gateway frontier produced the result");
  });
});

describe("F27-35 (§10/§23) with NO installed model the headline is BLOCKED, not PASS", async () => {
  // This mirrors the MEASURED real-infrastructure state (Ollama reachable, 0
  // models installed): the honest outcome is a governed BLOCKED, and this test
  // asserts the bridge can NEVER turn that into a real-inference PASS.
  const p = plane({ statusAvailable: false, statusReason: "MODEL_NOT_INSTALLED" });
  const res = await runGovernedDevelopmentLoop(p.deps, bridgeReq());
  it("BLOCKED is preserved across every honesty channel", async () => {
    assert.equal(res.ok, false, "a BLOCKED inference never yields an ok bridge result");
    assert.equal(res.classification.aiPlane, "BLOCKED");
    assert.equal(res.classification.realLocalModelInference, false);
    assert.equal(res.loop.realInferenceProven, false);
    assert.equal(p.provider.state.inferCalls.length, 0);
  });
});

describe("F27-36 the additive InferenceRequest.context keeps every pre-F27 verdict stable (§7 additive)", () => {
  it("no context => unchanged verdict; bad context reference => fail-closed", () => {
    const base = { inferenceId: "i", tenantId: TENANT, runId: "r", traceId: "t", modelId: CERTIFIED_LOCAL, prompt: "p" };
    assert.equal(validateInferenceRequest(base).ok, true);
    assert.equal(validateInferenceRequest({ ...base, context: [{ sourceId: "s1" }] }).ok, true, "a well-formed reference is accepted");
    assert.equal(validateInferenceRequest({ ...base, context: [{ payload: "raw" }] }).ok, false, "a payload (no sourceId) is refused");
  });
});

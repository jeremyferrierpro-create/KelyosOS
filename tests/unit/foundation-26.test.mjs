// tests/unit/foundation-26.test.mjs
// FOUNDATION-26 — FULL DEVELOPMENT LOOP INTEGRATION.
// These tests prove the Development Loop COMPOSES the single existing
// authorities (buildContextSnapshot F18, validateIr F17, validateAiResult F16,
// buildArtifact/validateArtifact F22, renderArtifact/validateRenderedArtifact F23,
// hashContent F18, the one F16 Provenance, the tenantId convention, plus the F24
// Voice and F25 Business contracts as feeders) into ONE deterministic, fail-closed,
// traceable chain — WITHOUT any parallel authority, WITHOUT any runtime wiring and
// WITHOUT claiming a single real external execution (§8/§27/§31). Fixtures are
// synthetic and are NEVER counted as proof of real Ollama/Figma/STT/TTS/Vision/FS/
// network infrastructure.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  // the F26 compositor:
  runDevelopmentLoop,
  LOOP_STAGES,
  LOOP_STAGE_STATUS,
  LOOP_CONTROL_ACTIONS,
  LOOP_EXECUTION_NATURES,
  LOOP_ERROR_CODES,
  LOOP_VALIDATOR_VERSION,
  LOOP_SCHEMA_VERSION,
  // the SINGLE existing authorities the loop must reuse (never re-declare):
  buildContextSnapshot,
  hashContent,
  makeProvenance,
  validateAiResult,
  validateIr,
  buildArtifact,
  validateArtifact,
  renderArtifact,
  validateRenderedArtifact,
  UNKNOWN,
  ARTIFACT_TYPES,
  // F25 business + F24 voice contracts the loop must be able to feed from:
  buildBusinessParty,
  buildBusinessItem,
  buildCommercialDocument,
  buildVoiceInput,
  buildVoiceTranscription,
  buildVoiceResponse,
} from "../../packages/contracts/dist/index.js";

const SRC = "packages/contracts/src/loop.ts";
const srcText = () => readFileSync(SRC, "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function listTsFiles(dir) {
  const out = [];
  if (!readdirSync || !statSync) return out;
  try {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) out.push(...listTsFiles(p));
      else if (p.endsWith(".ts")) out.push(p);
    }
  } catch {
    /* dir absent */
  }
  return out;
}

/* ------------------------------- fixtures ------------------------------- */

const TENANT = "tenant-a";

function validIr(over = {}) {
  return {
    irId: "ir_f26_demo",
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

function baseInput(over = {}) {
  return {
    requestId: "req-1",
    tenantId: TENANT,
    runId: "run-1",
    traceId: "trace-1",
    ir: validIr(),
    artifactType: "DOCUMENT",
    ...over,
  };
}

function validAiResult(over = {}) {
  return {
    requestId: "req-1",
    traceId: "trace-1",
    runId: "run-1",
    provider: UNKNOWN,
    model: UNKNOWN,
    modelVersion: UNKNOWN,
    mode: "NONE",
    status: "OK",
    output: "hello world",
    usage: null,
    latencyMs: null,
    confidence: null,
    warnings: [],
    provenance: makeProvenance({}),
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

function okLoop(input) {
  const r = runDevelopmentLoop(input);
  assert.equal(r.ok, true, `expected ok loop, got issues ${JSON.stringify(r.issues)}`);
  return r;
}
function stageOf(r, name) {
  return r.stages.find((s) => s.stage === name);
}

/* ----------------------------- F26-01..F26-03 ---------------------------- */

describe("F26-01 a minimal Development Loop builds and terminates normally", () => {
  const r = okLoop(baseInput());
  it("produces a loopId, all STOP stages and a CONTRACT nature", () => {
    assert.match(r.loopId, /^loop_[0-9a-f]{16}$/);
    assert.equal(r.control, "STOP");
    assert.equal(r.nature, "CONTRACT_EXECUTED");
    assert.equal(r.validatorVersion, LOOP_VALIDATOR_VERSION);
    assert.equal(r.schemaVersion, LOOP_SCHEMA_VERSION);
    assert.equal(r.stages.map((s) => s.stage).join(","), LOOP_STAGES.join(","));
  });
});

describe("F26-02 a valid input composes the full contract chain", () => {
  const r = okLoop(baseInput());
  it("executes IR / ARTIFACT / RENDERED / OBSERVATION / PROOF", () => {
    for (const s of ["IR", "ARTIFACT", "RENDERED", "OBSERVATION", "PROOF"]) {
      assert.equal(stageOf(r, s).status, "EXECUTED", `${s} should execute`);
    }
  });
});

describe("F26-03 an invalid input is refused (fail-closed)", () => {
  it("a non-object input is rejected", () => {
    assert.equal(runDevelopmentLoop(null).ok, false);
    assert.equal(runDevelopmentLoop("x").issues[0].code, "LOOP_INPUT_INVALID");
  });
  it("a missing correlation token is rejected", () => {
    const r = runDevelopmentLoop({ tenantId: TENANT, ir: validIr(), artifactType: "DOCUMENT" });
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_CORRELATION_MISSING"));
  });
});

/* ----------------------------- F26-04..F26-06 context ------------------- */

describe("F26-04 a valid ContextSnapshot is composed via the F18 authority", () => {
  const r = okLoop(baseInput({ context: ctxInput() }));
  it("executes CONTEXT and records a real snapshotId in the trace", () => {
    const cs = stageOf(r, "CONTEXT");
    assert.equal(cs.status, "EXECUTED");
    assert.match(cs.id, /^cs_[0-9a-f]{16}$/);
    assert.ok(r.trace.includes(cs.id));
  });
});

describe("F26-05 an invalid context is refused (never silently skipped)", () => {
  it("a bad policy tenant surfaces LOOP_CONTEXT_INVALID", () => {
    const bad = ctxInput({ policy: { policyId: "p", tenantId: "   ", maxItems: 1, maxContentChars: 10, selectionOrder: "RECORD_ID_ASC" } });
    const r = runDevelopmentLoop(baseInput({ context: bad }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_CONTEXT_INVALID"));
    assert.equal(r.artifact, null, "no artifact after a context failure");
  });
});

describe("F26-06 the AI request is correctly wired to the context/loop tenant", () => {
  it("a matching request executes AI_REQUEST", () => {
    const r = okLoop(baseInput({ context: ctxInput(), aiRequest: { tenantId: TENANT, requestId: "req-1" } }));
    assert.equal(stageOf(r, "AI_REQUEST").status, "EXECUTED");
  });
  it("a cross-tenant request is refused", () => {
    const r = runDevelopmentLoop(baseInput({ aiRequest: { tenantId: "tenant-z", requestId: "req-1" } }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_AI_REQUEST_MISMATCH"));
  });
});

/* ----------------------------- F26-07 ai result ------------------------- */

describe("F26-07 an AiResult is accepted only per its own contract", () => {
  it("a valid AiResult executes AI_RESULT", () => {
    const r = okLoop(baseInput({ aiResult: validAiResult() }));
    assert.equal(stageOf(r, "AI_RESULT").status, "EXECUTED");
  });
  it("an invalid AiResult is refused by validateAiResult", () => {
    const r = runDevelopmentLoop(baseInput({ aiResult: { mode: "MAGIC" } }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_AI_RESULT_INVALID"));
  });
});

/* ----------------------------- F26-08..F26-10 IR ------------------------ */

describe("F26-08 a valid specialized IR passes through the loop", () => {
  const r = okLoop(baseInput());
  it("executes IR with the irId", () => {
    assert.equal(stageOf(r, "IR").status, "EXECUTED");
    assert.equal(stageOf(r, "IR").id, "ir_f26_demo");
  });
});

describe("F26-09 an invalid IR is refused (the single validateIr root)", () => {
  const r = runDevelopmentLoop(baseInput({ ir: { notAnIr: true } }));
  it("surfaces LOOP_IR_INVALID and produces no artifact", () => {
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_IR_INVALID"));
    assert.equal(r.artifact, null);
  });
});

describe("F26-10 the loop composes the REAL validateIr, it never bypasses it", () => {
  it("an IR rejected by validateIr cannot yield an artifact (composition not bypass)", () => {
    const ir = validIr({ irVersion: "99" }); // unsupported schema version
    assert.equal(validateIr(ir).ok, false, "precondition: validateIr must reject");
    const r = runDevelopmentLoop(baseInput({ ir }));
    assert.equal(r.ok, false);
    assert.equal(r.artifact, null);
  });
  it("an artifact's sourceIrId is READ from the validated IR", () => {
    const r = okLoop(baseInput());
    assert.equal(r.artifact.sourceIrId, "ir_f26_demo");
  });
});

/* ----------------------------- F26-11..F26-13 IR branches --------------- */

for (const irType of ["DOCUMENT", "DESIGN", "GRAPH"]) {
  describe(`F26-11/12/13 the ${irType} IR branch composes in the loop (one IR root)`, () => {
    const r = okLoop(baseInput({ ir: validIr({ irType }), artifactType: "JSON" }));
    it(`produces an artifact whose sourceIrType is ${irType}`, () => {
      assert.equal(r.ok, true);
      assert.equal(r.artifact.sourceIrType, irType);
      assert.ok(ARTIFACT_SOURCE_IR_TYPES.includes(irType));
    });
  });
}
import { ARTIFACT_SOURCE_IR_TYPES } from "../../packages/contracts/dist/index.js";

/* ----------------------------- F26-14 business -------------------------- */

describe("F26-14 F25 business contracts feed the loop (no BusinessIR)", () => {
  const party = buildBusinessParty({ tenantId: TENANT, partyType: "ORGANIZATION", displayName: "Acme" });
  const item = buildBusinessItem({ tenantId: TENANT, itemType: "PRODUCT", label: "Widget", reference: "W-1", unit: "unit" });
  it("business party + item build and their ids become IR sources", () => {
    assert.equal(party.ok, true);
    assert.equal(item.ok, true);
    const ir = validIr({ sourceIds: [party.value.partyId, item.value.itemId] });
    const r = okLoop(baseInput({ ir }));
    assert.equal(stageOf(r, "IR").id, "ir_f26_demo");
    // CommercialDocument (§19 example requirement) builds from the same contracts.
    const doc = buildCommercialDocument(party.value, [{ item: item.value, quantity: 2 }], { documentType: "ORDER" });
    assert.equal(doc.ok, true);
  });
});

/* ----------------------------- F26-15/16 voice -------------------------- */

describe("F26-15 F24 VoiceInput -> VoiceTranscription feeds the loop", () => {
  const vIn = buildVoiceInput({ format: "reference", language: "en", payload: { ref: "audio-1" } });
  const vTr = buildVoiceTranscription(vIn.value, { text: "hello world", language: "en" });
  it("a voice-derived AiResult composes in the loop (no real STT)", () => {
    assert.equal(vTr.ok, true);
    const r = okLoop(baseInput({ aiResult: validAiResult({ output: vTr.value.text }) }));
    assert.equal(stageOf(r, "AI_RESULT").status, "EXECUTED");
    assert.equal(r.external.stt, false);
  });
});

describe("F26-16 AiResult -> VoiceResponse composes (no real TTS)", () => {
  const ar = validAiResult();
  const vr = buildVoiceResponse(ar, { text: "ok", language: "en" });
  it("the loop's result contract feeds F24 VoiceResponse", () => {
    assert.equal(vr.ok, true);
    assert.equal(vr.value.sourceResultId, ar.requestId);
    const r = okLoop(baseInput({ aiResult: ar }));
    assert.equal(r.external.tts, false);
    assert.equal(r.realInferenceProven, false);
  });
});

/* ----------------------------- F26-17..F26-20 chain --------------------- */

describe("F26-17 IR -> Artifact uses the single F22 authority", () => {
  const r = okLoop(baseInput());
  it("the artifact traces the IR and re-validates", () => {
    assert.ok(r.artifact.artifactId.startsWith("artifact_"));
    assert.equal(validateArtifact(r.artifact, r.artifact ? validIr() : null).ok, true);
  });
});

describe("F26-18 an invalid artifact destination is refused (never produced)", () => {
  const r = runDevelopmentLoop(baseInput({ artifactType: "NOT_A_TARGET" }));
  it("LOOP_TARGET_TYPE_UNSUPPORTED and no artifact", () => {
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_TARGET_TYPE_UNSUPPORTED"));
    assert.equal(r.artifact, null);
  });
});

describe("F26-19 Artifact -> RenderedArtifact uses the single F23 authority", () => {
  const r = okLoop(baseInput());
  it("the rendered artifact preserves the artifactId and validates", () => {
    assert.ok(r.rendered.renderedArtifactId.startsWith("rendered_"));
    assert.equal(r.rendered.artifactId, r.artifact.artifactId);
    assert.equal(validateRenderedArtifact(r.rendered).ok, true);
  });
});

describe("F26-20 an invalid rendered representation is refused", () => {
  const r = runDevelopmentLoop(baseInput({ render: { metadata: { bad: { nested: 1 } } } }));
  it("a bad render metadata surfaces LOOP_RENDERED_INVALID (fail-closed)", () => {
    assert.equal(r.ok, false);
    assert.equal(stageOf(r, "RENDERED").status, "REFUSED");
    assert.ok(r.issues.some((i) => i.code === "LOOP_RENDERED_INVALID"));
    assert.equal(r.rendered, null);
  });
});

/* ----------------------------- F26-21..F26-23 traceability -------------- */

describe("F26-21 the full chain is traceable source -> context -> ... -> rendered", () => {
  const r = okLoop(baseInput({ context: ctxInput(), aiRequest: { tenantId: TENANT, requestId: "req-1" }, aiResult: validAiResult() }));
  it("the trace is ordered and every id really exists", () => {
    const [snap, irId, artId, rendId] = r.trace;
    assert.match(snap, /^cs_/);
    assert.equal(irId, "ir_f26_demo");
    assert.equal(artId, r.artifact.artifactId);
    assert.equal(rendId, r.rendered.renderedArtifactId);
    assert.equal(r.correlation.snapshotId, snap);
  });
});

describe("F26-22 provenance is conserved through the chain", () => {
  const r = okLoop(baseInput());
  it("the IR, artifact and rendered stages all carry a conserved provenance", () => {
    assert.ok(stageOf(r, "IR").provenance, "IR stage must record the source provenance");
    assert.ok(stageOf(r, "ARTIFACT").provenance, "artifact stage must record provenance");
    assert.ok(stageOf(r, "RENDERED").provenance, "rendered stage must conserve provenance");
    // the renderer CONSERVES the artifact provenance (never a new lineage):
    assert.equal(r.rendered.provenance.createdAt, r.artifact.provenance.createdAt);
    assert.equal(r.rendered.provenance.provider, r.artifact.provenance.provider);
  });
});

describe("F26-23 UNKNOWN is preserved; absence is never fabricated", () => {
  it("no aiResult provided => AI_RESULT honestly NOT_PROVIDED (never assumed)", () => {
    const r = okLoop(baseInput());
    assert.equal(stageOf(r, "AI_RESULT").status, "NOT_PROVIDED");
    assert.equal(r.nature, "CONTRACT_EXECUTED");
  });
  it("clock-free: an artifact createdAt stays UNKNOWN", () => {
    const r = okLoop(baseInput());
    assert.equal(r.artifact.provenance.createdAt, UNKNOWN);
  });
});

/* ----------------------------- F26-24..F26-25 determinism --------------- */

describe("F26-24 the loop is idempotent (same input => same output)", () => {
  const a = runDevelopmentLoop(baseInput({ context: ctxInput() }));
  const b = runDevelopmentLoop(baseInput({ context: ctxInput() }));
  it("byte-identical results", () => {
    assert.equal(a.loopId, b.loopId);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  });
});

describe("F26-25 the loop is deterministic and key-order independent", () => {
  const irA = { irId: "ir_x", irVersion: "1", irType: "DOCUMENT", sourceIds: ["s"], provider: UNKNOWN, model: UNKNOWN, modelVersion: UNKNOWN, createdAt: UNKNOWN, confidence: null, validationStatus: "UNVALIDATED", provenance: makeProvenance({}), payload: { a: 1, b: 2 } };
  const irB = { payload: { b: 2, a: 1 }, validationStatus: "UNVALIDATED", provenance: makeProvenance({}), confidence: null, createdAt: UNKNOWN, modelVersion: UNKNOWN, model: UNKNOWN, provider: UNKNOWN, sourceIds: ["s"], irType: "DOCUMENT", irVersion: "1", irId: "ir_x" };
  it("re-ordered keys yield the same loopId", () => {
    const a = runDevelopmentLoop(baseInput({ ir: irA }));
    const b = runDevelopmentLoop(baseInput({ ir: irB }));
    assert.equal(a.loopId, b.loopId);
  });
});

/* ----------------------------- F26-26..F26-27 immutability -------------- */

describe("F26-26 the loop never mutates its inputs", () => {
  const ir = validIr();
  const before = JSON.stringify(ir);
  okLoop(baseInput({ ir }));
  it("the input IR is byte-identical after the run", () => {
    assert.equal(JSON.stringify(ir), before);
  });
});

describe("F26-27 the loop output is fully immutable", () => {
  const r = okLoop(baseInput());
  it("mutating any level of the result throws", () => {
    assert.throws(() => { r.control = "CANCEL"; });
    assert.throws(() => { r.stages.push(stageOf(r, "INPUT")); });
    assert.throws(() => { r.artifact.artifactId = "x"; });
  });
});

/* ----------------------------- F26-28..F26-32 purity -------------------- */

describe("F26-28 the loop reads no system clock", () => {
  it("a poisoned Date.now/performance.now cannot affect the loopId", () => {
    const realNow = Date.now;
    const realPerf = performance.now;
    Date.now = () => { throw new Error("clock used"); };
    performance.now = () => { throw new Error("clock used"); };
    try {
      const r = okLoop(baseInput());
      assert.match(r.loopId, /^loop_/);
    } finally {
      Date.now = realNow;
      performance.now = realPerf;
    }
    assert.ok(!/Date\.now|performance\.now|new Date\(/.test(strip(srcText())), "loop.ts must not reference a clock");
  });
});

describe("F26-29 the loop uses no randomness", () => {
  it("a poisoned Math.random / randomUUID cannot affect the loopId", () => {
    const realRandom = Math.random;
    Math.random = () => { throw new Error("random used"); };
    try {
      const r = okLoop(baseInput());
      assert.match(r.loopId, /^loop_/);
    } finally {
      Math.random = realRandom;
    }
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues/.test(strip(srcText())));
  });
});

describe("F26-30 the loop uses no network", () => {
  it("a poisoned fetch is never invoked and the loop still runs", () => {
    const had = "fetch" in globalThis;
    const real = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("network used"); };
    try {
      assert.equal(okLoop(baseInput()).ok, true);
    } finally {
      if (had) globalThis.fetch = real; else delete globalThis.fetch;
    }
    assert.ok(!/fetch\s*\(|WebSocket|XMLHttpRequest|node:net|axios/.test(strip(srcText())));
  });
});

describe("F26-31 the loop uses no filesystem", () => {
  it("loop.ts has no fs/path/os/process.env reference", () => {
    const s = strip(srcText());
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|process\.env/.test(s));
  });
});

describe("F26-32 the loop makes no direct provider call", () => {
  it("loop.ts references no ollama/openai/gateway call surface", () => {
    const s = strip(srcText());
    assert.ok(!/ollama|openai|anthropic|gemini|AIGateway|decideAdmission|runControlledInference|11434/i.test(s));
  });
});

/* ----------------------------- F26-33..F26-36 single authority ---------- */

describe("F26-33 no second Governor", () => {
  it("loop.ts declares no governor/admission authority", () => {
    const s = strip(srcText());
    assert.ok(!/export (function|class|const)\s+\w*(Governor|Admission|decideAdmission)\w*/.test(s));
    assert.ok(!/\binterface\s+\w*Governor\b/.test(s));
  });
});

describe("F26-34 no second Validator", () => {
  it("loop.ts imports the single validateIr/validateArtifact rather than defining them", () => {
    const s = strip(srcText());
    assert.ok(!/export (function|const)\s+(validateIr|validateArtifact|validateRenderedArtifact|validateAiResult)\b/.test(s));
    assert.match(s, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s);
  });
});

describe("F26-35 no second IR authority", () => {
  it("loop.ts defines no IR_TYPES/KelyosIr and no BusinessIR", () => {
    const s = strip(srcText());
    assert.ok(!/export const IR_TYPES/.test(s));
    assert.ok(!/\binterface\s+KelyosIr\b/.test(s));
    assert.ok(!/\bBusinessIR\b/.test(s));
  });
});

describe("F26-36 no second Artifact authority", () => {
  it("loop.ts imports buildArtifact/validateArtifact/renderArtifact, defines none", () => {
    const s = strip(srcText());
    assert.ok(!/export function (buildArtifact|renderArtifact)\b/.test(s));
    assert.ok(!/export function validateArtifact\b/.test(s));
    assert.match(s, /import\s*\{[^}]*buildArtifact[^}]*\}\s*from\s*"\.\/artifact\.js"/s);
  });
});

/* ----------------------------- F26-37..F26-38 STOP/CANCEL --------------- */

describe("F26-37 STOP is represented as the normal bounded termination", () => {
  const r = okLoop(baseInput());
  it("control STOP with OBSERVATION + PROOF executed", () => {
    assert.equal(r.control, "STOP");
    assert.equal(LOOP_CONTROL_ACTIONS.includes("STOP"), true);
    assert.equal(stageOf(r, "OBSERVATION").status, "EXECUTED");
    assert.equal(stageOf(r, "PROOF").status, "EXECUTED");
  });
});

describe("F26-38 CANCEL stays distinct from STOP", () => {
  const stop = runDevelopmentLoop(baseInput());
  const cancel = runDevelopmentLoop(baseInput({ control: "CANCEL" }));
  it("CANCEL aborts composition (no artifact) and is a valid outcome", () => {
    assert.equal(cancel.ok, true);
    assert.equal(cancel.control, "CANCEL");
    assert.equal(cancel.artifact, null);
    assert.equal(stageOf(cancel, "IR").status, "SKIPPED");
    assert.notEqual(stop.loopId, cancel.loopId);
  });
});

/* ----------------------------- F26-39..F26-40 fail-closed --------------- */

describe("F26-39 a stage failure is fail-closed", () => {
  // A snapshot whose tenant differs from the loop tenant is a genuine mid-chain
  // failure the loop must refuse rather than compose across tenants.
  const r = runDevelopmentLoop(baseInput({ tenantId: "tenant-z", context: ctxInput() }));
  it("a cross-tenant context yields ok:false and a structured LOOP_ code", () => {
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "LOOP_TENANT_MISMATCH"));
    assert.equal(stageOf(r, "CONTEXT").status, "REFUSED");
    assert.equal(r.artifact, null);
  });
});

describe("F26-40 no silent progression after a validation failure", () => {
  const r = runDevelopmentLoop(baseInput({ ir: { notAnIr: true } }));
  it("the chain halts at IR: no ARTIFACT/RENDERED/OBSERVATION/PROOF stage", () => {
    assert.equal(stageOf(r, "IR").status, "REFUSED");
    assert.equal(r.stages.some((s) => s.stage === "ARTIFACT" && s.status === "EXECUTED"), false);
    assert.equal(r.rendered, null);
  });
});

/* ----------------------------- F26-41..F26-44 no false proof ------------ */

describe("F26-41 a fixture is explicitly distinguished from real inference", () => {
  const r = okLoop(baseInput({ aiResult: validAiResult() }));
  it("realInferenceProven is false even with an AiResult present", () => {
    assert.equal(r.realInferenceProven, false);
    assert.equal(r.nature, "CONTRACT_EXECUTED");
    assert.equal(LOOP_EXECUTION_NATURES.includes("REAL_EXTERNAL_EXECUTION"), true);
    assert.equal(r.stages.some((s) => s.stage === "AI_RESULT" && s.status === "EXECUTED"), true);
  });
});

describe("F26-42 no claim of real Figma integration", () => {
  const r = okLoop(baseInput({ ir: validIr({ irType: "DESIGN" }), artifactType: "FIGMA" }));
  it("external.figma stays false; nature stays CONTRACT_EXECUTED", () => {
    assert.equal(r.external.figma, false);
    assert.equal(r.artifact.artifactType, "FIGMA");
    assert.equal(r.nature, "CONTRACT_EXECUTED");
  });
});

describe("F26-43 no claim of real STT/TTS integration", () => {
  const vIn = buildVoiceInput({ format: "reference", language: "en", payload: { ref: "a" } });
  const vTr = buildVoiceTranscription(vIn.value, { text: "hi", language: "en" });
  const r = okLoop(baseInput({ aiResult: validAiResult({ output: vTr.value.text }) }));
  it("external.stt/tts are false; a voice fixture is not real audio", () => {
    assert.equal(r.external.stt, false);
    assert.equal(r.external.tts, false);
    assert.equal(r.realInferenceProven, false);
  });
});

describe("F26-44 no claim of real Vision integration", () => {
  const r = okLoop(baseInput({ ir: validIr({ irType: "DESIGN" }) }));
  it("external.vision is false even for a DESIGN branch", () => {
    assert.equal(r.external.vision, false);
    assert.equal(r.external.provider, false);
  });
});

/* ----------------------------- F26-45 no new runtime -------------------- */

describe("F26-45 the loop has exactly one sanctioned runtime consumer (introduced by F27)", () => {
  it("only the F27 governed bridge consumes the loop (never scattered across runtime)", () => {
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src", "packages/data/src", "packages/security/src"];
    // FOUNDATION-26 asserted the loop had NO runtime consumer (contracts-only).
    // FOUNDATION-27 explicitly introduces exactly ONE sanctioned consumer: the
    // governed development-loop bridge (services/api/src/development-loop.ts).
    // This is NOT a weakening: the scan still forbids the loop from being wired
    // into a Governor/Gateway/provider path or scattered across multiple runtime
    // files; a second consumer would re-add to `consumers` and fail (guard 14ad).
    const SANCTIONED = "services/api/src/development-loop.ts";
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/runDevelopmentLoop|DevelopmentLoopInput|DevelopmentLoopResult|LOOP_STAGES|LOOP_VALIDATOR_VERSION/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [SANCTIONED]);
  });
});

/* ----------------------------- F26-46 authorities intact ---------------- */

describe("F26-46 the reused authorities remain exported and unchanged", () => {
  it("loop.ts imports exactly the single-authority modules it composes", () => {
    const imps = [...new Set([...strip(srcText()).matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(imps, ["./artifact.js", "./context.js", "./intelligence.js", "./renderer.js", "./validator.js"]);
  });
  it("LOOP metadata constants are the declared single set", () => {
    assert.equal(LOOP_ERROR_CODES.includes("LOOP_IR_INVALID"), true);
    assert.equal(LOOP_STAGE_STATUS.includes("NOT_PROVIDED"), true);
    assert.equal(LOOP_STAGES[0], "INPUT");
    assert.equal(LOOP_STAGES[LOOP_STAGES.length - 1], "PROOF");
    assert.equal(typeof buildArtifact, "function");
    assert.equal(typeof validateIr, "function");
  });
});

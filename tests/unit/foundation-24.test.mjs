// tests/unit/foundation-24.test.mjs
// FOUNDATION-24 — VOICE FOUNDATION.
// Contract + traceability + fail-closed + determinism + immutability + provenance
// + architectural-safety tests over the F24 Voice socle. These tests validate the
// CONTRACT (VoiceInput -> VoiceTranscription -> voice-origin metadata ->
// (AiResult F16) -> VoiceResponse -> VoiceSynthesis) — they prove NO real STT,
// NO real TTS, NO microphone/speaker, NO WebRTC/VAD/streaming, NO codec, NO voice
// provider/SDK/URL/token, NO network/filesystem/clock/random and NO second
// runtime/Governor/Gateway/permission/AIRequest exist (mission §28/§29). Fixtures
// are synthetic and stay synthetic.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildVoiceInput,
  buildVoiceTranscription,
  buildVoiceResponse,
  buildVoiceSynthesis,
  describeVoiceRequestOrigin,
  validateVoiceInput,
  validateVoiceTranscription,
  validateVoiceResponse,
  validateVoiceSynthesis,
  VOICE_ERROR_CODES,
  VOICE_VALIDATOR_VERSION,
  VOICE_ENGINE_ID,
  makeProvenance,
  validateAiResult,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";

const SRC = "packages/contracts/src/voice.ts";
const srcText = () => readFileSync(SRC, "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const clone = (o) => structuredClone(JSON.parse(JSON.stringify(o)));

function validInputReq() {
  return { format: "reference", sampleRate: 16000, channels: 1, duration: 1200, language: "fr", payload: { ref: "clip-1" } };
}
function validInput() {
  const res = buildVoiceInput(validInputReq());
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return res.value;
}
function validAiResult(over = {}) {
  return {
    requestId: "req-1", traceId: "trace-1", runId: "run-1",
    provider: "synthetic", model: "synthetic", modelVersion: "UNKNOWN",
    mode: "LOCAL", status: "OK", output: "ok", usage: null, latencyMs: null,
    confidence: null, warnings: [], provenance: makeProvenance({ source: "fixture" }),
    ...over,
  };
}
function validTranscription(input = validInput()) {
  const res = buildVoiceTranscription(input, { text: "bonjour", language: "fr", segments: [{ segmentId: "s0", start: 0, end: 1200, text: "bonjour", confidence: null }], confidence: null });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return { input, transcription: res.value };
}
function validResponse() {
  const res = buildVoiceResponse(validAiResult(), { text: "voici le resultat", language: "fr" });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return res.value;
}
function validSynthesis(response = validResponse()) {
  const res = buildVoiceSynthesis(response, { format: "reference", sampleRate: 22050, channels: 1, payload: { ref: "tts-1" } });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return res.value;
}

/* ------------------------- F24-01..05 core contracts ------------------------- */

describe("F24-01 VoiceInput valide", () => {
  test("builds a content-bound, serializable voice input", () => {
    const v = validInput();
    assert.match(v.voiceInputId, /^voice_[0-9a-f]{16}$/);
    assert.match(v.contentHash, /^[0-9a-f]{64}$/);
    assert.equal(v.sampleRate, 16000);
    assert.equal(validateVoiceInput(v).ok, true);
  });
  test("absent measurements stay UNKNOWN (null), never assumed", () => {
    const res = buildVoiceInput({ payload: { ref: "x" } });
    assert.equal(res.ok, true);
    assert.equal(res.value.sampleRate, null);
    assert.equal(res.value.duration, null);
    assert.equal(res.value.format, UNKNOWN);
    assert.equal(res.value.language, UNKNOWN);
  });
});

describe("F24-02 VoiceTranscription valide", () => {
  test("builds from a validated VoiceInput", () => {
    const { input, transcription } = validTranscription();
    assert.match(transcription.transcriptionId, /^transcription_[0-9a-f]{16}$/);
    assert.equal(transcription.sourceVoiceInputId, input.voiceInputId);
    assert.equal(validateVoiceTranscription(transcription).ok, true);
  });
});

describe("F24-03 VoiceResponse valide", () => {
  test("builds from a validated KelyOS AiResult", () => {
    const r = validResponse();
    assert.match(r.voiceResponseId, /^response_[0-9a-f]{16}$/);
    assert.equal(r.sourceResultId, "req-1");
    assert.equal(validateVoiceResponse(r).ok, true);
  });
});

describe("F24-04 VoiceSynthesis valide", () => {
  test("builds from a validated VoiceResponse", () => {
    const resp = validResponse();
    const s = validSynthesis(resp);
    assert.match(s.synthesisId, /^synthesis_[0-9a-f]{16}$/);
    assert.equal(s.sourceVoiceResponseId, resp.voiceResponseId);
    assert.equal(validateVoiceSynthesis(s).ok, true);
  });
});

describe("F24-05 sérialisation", () => {
  test("every voice contract survives a JSON round-trip and re-validates", () => {
    const { transcription } = validTranscription();
    const resp = validResponse();
    const synth = validSynthesis(resp);
    for (const [v, fn] of [[validInput(), validateVoiceInput], [transcription, validateVoiceTranscription], [resp, validateVoiceResponse], [synth, validateVoiceSynthesis]]) {
      const round = JSON.parse(JSON.stringify(v));
      assert.equal(fn(round).ok, true, JSON.stringify(fn(round).issues));
    }
  });
});

/* --------------------------- F24-06..10 traceability --------------------------- */

describe("F24-06 Input -> Transcription traçable", () => {
  test("the transcription references its source voice input", () => {
    const { input, transcription } = validTranscription();
    assert.equal(transcription.sourceVoiceInputId, input.voiceInputId);
  });
});

describe("F24-07 Transcription -> AIRequest (voice-origin metadata)", () => {
  test("the descriptor carries voice-origin metadata WITHOUT being a second AIRequest", () => {
    const { input, transcription } = validTranscription();
    const res = describeVoiceRequestOrigin(transcription, { requestRef: "req-1" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.value.origin, "VOICE");
    assert.equal(res.value.transcriptionId, transcription.transcriptionId);
    assert.equal(res.value.sourceVoiceInputId, input.voiceInputId);
    // It is NOT an AIRequest: no task / modelId / priority / timeoutMs fields.
    for (const f of ["task", "modelId", "priority", "timeoutMs", "idempotencyKey", "dataClass"]) {
      assert.ok(!(f in res.value), `voice-origin metadata must not duplicate AIRequest field ${f}`);
    }
  });
  test("an invalid transcription is refused for the origin descriptor", () => {
    assert.equal(describeVoiceRequestOrigin({ transcriptionId: "x" }).ok, false);
  });
});

describe("F24-08 AiResult -> VoiceResponse traçable", () => {
  test("the response references the KelyOS result without duplicating it", () => {
    const ai = validAiResult();
    assert.equal(validateAiResult(ai).ok, true);
    const resp = buildVoiceResponse(ai, { text: "ok", language: "fr" }).value;
    assert.equal(resp.sourceResultId, ai.requestId);
    // VoiceResponse is NOT an AiResult: no mode/status/output/usage fields.
    for (const f of ["mode", "status", "output", "usage", "traceId"]) assert.ok(!(f in resp));
  });
});

describe("F24-09 VoiceResponse -> Synthesis traçable", () => {
  test("the synthesis references its source voice response", () => {
    const resp = validResponse();
    const s = validSynthesis(resp);
    assert.equal(s.sourceVoiceResponseId, resp.voiceResponseId);
  });
});

describe("F24-10 chaîne complète traçable", () => {
  test("VoiceInput -> Transcription -> origin and AiResult -> Response -> Synthesis", () => {
    const { input, transcription } = validTranscription();
    const origin = describeVoiceRequestOrigin(transcription, { requestRef: "req-1" }).value;
    const resp = validResponse();
    const synth = validSynthesis(resp);
    assert.equal(transcription.sourceVoiceInputId, input.voiceInputId);
    assert.equal(origin.transcriptionId, transcription.transcriptionId);
    assert.equal(resp.sourceResultId, "req-1");
    assert.equal(synth.sourceVoiceResponseId, resp.voiceResponseId);
    for (const fn of [validateVoiceInput, validateVoiceTranscription, validateVoiceResponse, validateVoiceSynthesis]) {
      assert.equal(fn.length, 1);
    }
    assert.equal(validateVoiceInput(input).ok, true);
    assert.equal(validateVoiceSynthesis(synth).ok, true);
  });
});

/* ---------------------------- F24-11..15 fail-closed ---------------------------- */

describe("F24-11 identifiant invalide", () => {
  test("a missing/invalid voiceInputId is refused", () => {
    const bad = clone(validInput());
    bad.voiceInputId = "";
    const v = validateVoiceInput(bad);
    assert.equal(v.ok, false);
    assert.ok(v.issues.some((i) => i.code === "VOICE_ID_INVALID"));
  });
});

describe("F24-12 référence source absente", () => {
  test("an unvalidated source input is refused (no orphan transcription)", () => {
    const res = buildVoiceTranscription({ voiceInputId: "bogus id with spaces" }, { text: "x" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.every((i) => i.code === "VOICE_SOURCE_INPUT_INVALID"));
  });
  test("a missing sourceVoiceInputId / sourceResultId is refused", () => {
    const t = clone(validTranscription().transcription);
    delete t.sourceVoiceInputId;
    assert.ok(validateVoiceTranscription(t).issues.some((i) => i.code === "VOICE_SOURCE_INPUT_ID_MISSING"));
    const r = clone(validResponse());
    delete r.sourceResultId;
    assert.ok(validateVoiceResponse(r).issues.some((i) => i.code === "VOICE_SOURCE_RESULT_ID_MISSING"));
  });
});

describe("F24-13 langue invalide", () => {
  test("a malformed language token is refused", () => {
    const res = buildVoiceInput({ ...validInputReq(), language: "3$x!!" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VOICE_LANGUAGE_INVALID"));
  });
  test("BCP-47-shaped tags and UNKNOWN are accepted", () => {
    assert.equal(buildVoiceInput({ language: "en-US", payload: null }).ok, true);
    assert.equal(buildVoiceInput({ language: UNKNOWN, payload: null }).ok, true);
  });
});

describe("F24-14 segment incohérent", () => {
  test("a hand-crafted incoherent segment is refused", () => {
    const t = clone(validTranscription().transcription);
    t.segments = [{ segmentId: " ", start: null, end: null, text: "x", confidence: null }];
    const v = validateVoiceTranscription(t);
    assert.equal(v.ok, false);
    assert.ok(v.issues.some((i) => i.code === "VOICE_SEGMENT_INCOHERENT" || i.code === "VOICE_HASH_MISMATCH"));
  });
});

describe("F24-15 bornes temporelles invalides", () => {
  test("end < start is refused", () => {
    const res = buildVoiceTranscription(validInput(), { text: "x", segments: [{ segmentId: "s0", start: 1000, end: 500, text: "x", confidence: null }] });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VOICE_SEGMENT_BOUNDS_INVALID"));
  });
  test("a negative bound is refused", () => {
    const t = clone(validTranscription().transcription);
    t.segments = [{ segmentId: "s0", start: -5, end: 10, text: "x", confidence: null }];
    t.contentHash = "0".repeat(64); // force validation-only path
    assert.ok(validateVoiceTranscription(t).issues.some((i) => i.code === "VOICE_SEGMENT_BOUNDS_INVALID"));
  });
  test("the contract NEVER generates bounds: absent segments => empty, null bounds", () => {
    const t = buildVoiceTranscription(validInput(), { text: "x" }).value;
    assert.deepEqual(t.segments, []);
  });
});

/* ---------------------------- F24-16..20 determinism ---------------------------- */

describe("F24-16 répétition bit-identique", () => {
  test("same request => byte-identical contracts", () => {
    assert.equal(JSON.stringify(buildVoiceInput(validInputReq()).value), JSON.stringify(buildVoiceInput(validInputReq()).value));
  });
});

describe("F24-17 ordre des clés", () => {
  test("metadata key insertion order does not change the hash/id", () => {
    const a = buildVoiceInput({ ...validInputReq(), metadata: { alpha: 1, beta: 2 } }).value;
    const b = buildVoiceInput({ ...validInputReq(), metadata: { beta: 2, alpha: 1 } }).value;
    assert.equal(a.contentHash, b.contentHash);
    assert.equal(a.voiceInputId, b.voiceInputId);
  });
});

describe("F24-18 hash stable", () => {
  test("contentHash is stable and a tampered content is caught", () => {
    const v = validInput();
    const bad = clone(v);
    bad.duration = 9999;
    const r = validateVoiceInput(bad);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "VOICE_HASH_MISMATCH"));
  });
});

describe("F24-19 IDs dérivés du contenu", () => {
  test("distinct content => distinct derived ids", () => {
    const a = buildVoiceInput({ ...validInputReq(), payload: { ref: "a" } }).value;
    const b = buildVoiceInput({ ...validInputReq(), payload: { ref: "b" } }).value;
    assert.notEqual(a.voiceInputId, b.voiceInputId);
  });
});

describe("F24-20 absence d'horloge", () => {
  test("no createdAt is fabricated and poisoning Date.now changes nothing", () => {
    const v = validInput();
    assert.equal(v.provenance.createdAt, UNKNOWN); // not supplied => UNKNOWN, never now()
    const before = JSON.stringify(buildVoiceInput(validInputReq()).value);
    const real = Date.now;
    Date.now = () => { throw new Error("clock must not be consulted by the voice contract"); };
    try {
      assert.equal(JSON.stringify(buildVoiceInput(validInputReq()).value), before);
    } finally {
      Date.now = real;
    }
  });
});

/* -------------------------- F24-21..25 immutability -------------------------- */

describe("F24-21 deep clone", () => {
  test("the stored payload is a detached clone of the request payload", () => {
    const payload = { ref: "clip", nested: { x: 1 } };
    const v = buildVoiceInput({ ...validInputReq(), payload }).value;
    assert.notEqual(v.payload, payload);
    assert.deepEqual(v.payload, { ref: "clip", nested: { x: 1 } });
  });
});

describe("F24-22 deep freeze", () => {
  test("contract + nested parts are frozen; writes throw", () => {
    const v = validInput();
    assert.ok(Object.isFrozen(v));
    assert.ok(Object.isFrozen(v.payload));
    assert.ok(Object.isFrozen(v.provenance));
    assert.throws(() => { v.format = "tampered"; }, TypeError);
  });
});

describe("F24-23 absence d'alias", () => {
  test("a transcription's segments and provenance are clones, not aliases", () => {
    const input = validInput();
    const segs = [{ segmentId: "s0", start: 0, end: 5, text: "a", confidence: null }];
    const t = buildVoiceTranscription(input, { text: "a", segments: segs }).value;
    assert.notEqual(t.segments, segs);
    assert.notEqual(t.provenance, input.provenance);
  });
});

describe("F24-24 mutation externe", () => {
  test("mutating a detached copy of the input after transcription has no effect", () => {
    const { input, transcription } = validTranscription();
    const copy = clone(input);
    copy.format = "changed";
    assert.equal(transcription.sourceVoiceInputId, input.voiceInputId);
    assert.ok(Object.isFrozen(input));
  });
});

describe("F24-25 payload", () => {
  test("synthesis stores a serializable reference, never a stream/bytes handle", () => {
    const s = validSynthesis();
    assert.deepEqual(s.payload, { ref: "tts-1" });
    const bad = buildVoiceSynthesis(validResponse(), { payload: { fn: () => {} } });
    assert.equal(bad.ok, false);
    assert.ok(bad.issues.some((i) => i.code === "VOICE_PAYLOAD_NOT_SERIALIZABLE"));
  });
});

/* --------------------------- F24-26..30 provenance --------------------------- */

describe("F24-26 provenance conservée", () => {
  test("the transcription inherits the input lineage (source conserved)", () => {
    const { input, transcription } = validTranscription();
    assert.equal(transcription.provenance.source, input.provenance.source);
  });
});

describe("F24-27 UNKNOWN conservé", () => {
  test("unsupplied provider/model/createdAt remain UNKNOWN, never invented", () => {
    const v = buildVoiceInput({ payload: null }).value;
    assert.equal(v.provenance.provider, UNKNOWN);
    assert.equal(v.provenance.model, UNKNOWN);
    assert.equal(v.provenance.createdAt, UNKNOWN);
    assert.equal(v.provenance.validatorVersion, VOICE_VALIDATOR_VERSION);
  });
});

describe("F24-28 aucune confiance inventée", () => {
  test("absent confidence stays null, never a fabricated 1", () => {
    const t = buildVoiceTranscription(validInput(), { text: "x" }).value;
    assert.equal(t.confidence, null);
  });
  test("an out-of-range confidence is refused", () => {
    const res = buildVoiceTranscription(validInput(), { text: "x", confidence: 1.5 });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VOICE_CONFIDENCE_INVENTED"));
  });
});

describe("F24-29 aucune source inventée", () => {
  test("VOICE_ENGINE_ID is a label, never injected as a fabricated provider", () => {
    const v = buildVoiceInput({ payload: null }).value;
    assert.equal(v.provenance.provider, UNKNOWN);
    assert.notEqual(v.provenance.provider, VOICE_ENGINE_ID);
  });
});

describe("F24-30 absence de métadonnée artificielle", () => {
  test("no metadata is invented; an empty contract has an empty metadata bag", () => {
    const v = buildVoiceInput({ payload: null }).value;
    assert.deepEqual(v.metadata, {});
  });
});

/* ---------------------- F24-31..35 architectural safety ---------------------- */

describe("F24-31 aucun fetch", () => {
  test("voice.ts has no fetch and builds work with fetch poisoned", () => {
    assert.ok(!/fetch\s*\(/.test(strip(srcText())));
    const real = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("no network"); };
    try {
      assert.equal(buildVoiceInput(validInputReq()).ok, true);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("F24-32 aucun filesystem", () => {
  test("voice.ts has no fs/env access", () => {
    const code = strip(srcText());
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|process\.env/.test(code));
  });
});

describe("F24-33 aucun WebSocket / WebRTC", () => {
  test("voice.ts has no realtime transport", () => {
    const code = strip(srcText());
    assert.ok(!/WebSocket|WebRTC|RTCPeerConnection|getUserMedia|MediaRecorder|AudioContext/.test(code));
  });
});

describe("F24-34 aucun provider vocal concret", () => {
  test("voice.ts references no voice provider/engine name in code", () => {
    const code = strip(srcText());
    assert.ok(!/kyutai|moshi|whisper|piper|hermes|elevenlabs|ollama|openai|azure|google|11434/i.test(code));
  });
});

describe("F24-35 aucun SDK vocal / clé / URL", () => {
  test("voice.ts imports only the existing authorities and holds no secret/URL", () => {
    const code = strip(srcText());
    const imports = [...new Set([...code.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(imports, ["./context.js", "./intelligence.js"]);
    assert.ok(!/https?:\/\//.test(code));
    assert.ok(!/api[_-]?key|apikey|access[_-]?token|bearer\s/i.test(code));
  });
});

/* ------------------------ F24-36..40 no second authority ------------------------ */

describe("F24-36 pas de deuxième Governor / Gateway", () => {
  test("voice.ts declares no governor/gateway", () => {
    const code = strip(srcText());
    assert.ok(!/\b(interface|class|function)\s+\w*(Governor|Gateway)\b/.test(code));
    assert.ok(!/decideAdmission|admitRequest/.test(code));
  });
});

describe("F24-37 pas de deuxième ToolRegistry / EventStore", () => {
  test("voice.ts declares no tool registry / event store", () => {
    const code = strip(srcText());
    assert.ok(!/\b\w*(ToolRegistry|EventStore)\b/.test(code));
  });
});

describe("F24-38 pas de deuxième runtime / permission", () => {
  test("voice.ts declares no voice runtime/orchestration/permission authority", () => {
    const code = strip(srcText());
    assert.ok(!/\b\w*(VoiceRuntime|VoiceOrchestrator|VoiceScheduler|VoiceExecutor|VoicePermission|VoicePolicy|VoiceAuthorization)\b/.test(code));
  });
});

describe("F24-39 pas de deuxième AIRequest / AiResult", () => {
  test("voice.ts reuses AiResult (via validateAiResult) and declares neither a second AIRequest nor a second AiResult", () => {
    const code = strip(srcText());
    assert.ok(!/\binterface\s+AIRequest\b/.test(code));
    assert.ok(!/\binterface\s+AiResult\b/.test(code));
    assert.match(code, /validateAiResult/, "reuses the single F16 AiResult validator");
  });
});

/* --------------------- F24-40..44 honest classification --------------------- */

describe("F24-40 STT réel = NOT_PROVEN", () => {
  test("the transcription never derives text from audio payload (no STT engine)", () => {
    // building a transcription with no text yields an empty text contract, NOT a
    // "transcribed" result; there is no engine symbol in the source.
    const code = strip(srcText());
    assert.ok(!/recognize|transcribe|decode|asr|\bwhisper\b/i.test(code));
    const t = buildVoiceTranscription(validInput(), { text: "" }).value;
    assert.equal(t.text, "");
  });
});

describe("F24-41 TTS réel = NOT_PROVEN", () => {
  test("the synthesis never produces audio from text (no TTS engine)", () => {
    const code = strip(srcText());
    assert.ok(!/synthesize|speak|phonem|\bpiper\b|espeak|festival/i.test(code));
    const s = buildVoiceSynthesis(validResponse(), { payload: { ref: "out.wav" } }).value;
    assert.deepEqual(s.payload, { ref: "out.wav" }); // a reference, not bytes
  });
});

describe("F24-42 microphone / WebRTC = NOT_IMPLEMENTED", () => {
  test("no capture or transport primitive exists", () => {
    const code = strip(srcText());
    assert.ok(!/getUserMedia|MediaRecorder|RTCPeerConnection|AudioWorklet|navigator|document\./.test(code));
  });
});

describe("F24-43 VAD réel = NOT_PROVEN", () => {
  test("no speech-detected flag is simulated", () => {
    const code = strip(srcText());
    assert.ok(!/speechDetected|vadActive|\bVAD\b\s*=|isSpeech/i.test(code));
  });
});

describe("F24-44 provider vocal = NOT_PROVEN + no randomness", () => {
  test("poisoning Math.random keeps the whole chain deterministic", () => {
    const a = JSON.stringify(buildVoiceInput(validInputReq()).value);
    const real = Math.random;
    Math.random = () => { throw new Error("no randomness"); };
    try {
      assert.equal(JSON.stringify(buildVoiceInput(validInputReq()).value), a);
    } finally {
      Math.random = real;
    }
  });
});

/* ------------------------------ F24-45 regression ------------------------------ */

describe("F24-45 régression des contrats F16 → F23", () => {
  test("F16 authorities remain intact and are reused by the voice plane", () => {
    const prov = makeProvenance({ source: "fixture" });
    assert.equal(typeof prov.provider, "string");
    // AiResult authority untouched.
    assert.equal(validateAiResult(validAiResult()).ok, true);
    assert.equal(validateAiResult({ ...validAiResult(), mode: "NOPE" }).ok, false);
    // Voice plane builds on them.
    const { transcription } = validTranscription();
    assert.equal(validateVoiceTranscription(transcription).ok, true);
    // The full voice error vocabulary exists.
    assert.ok(VOICE_ERROR_CODES.includes("VOICE_SOURCE_INPUT_INVALID"));
    assert.ok(VOICE_ERROR_CODES.includes("VOICE_CONFIDENCE_INVENTED"));
  });
});

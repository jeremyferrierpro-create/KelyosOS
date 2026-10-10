// @kelyos/contracts/voice — FOUNDATION-24 VOICE FOUNDATION.
//
// OBJECTIF UNIQUE (§2 mission) : établir le SOCLE contractuel Voice — les
// contrats représentant (1) une entrée vocale, (2) un résultat STT,
// (3) l'origine vocale d'une requête IA, (4) une réponse à vocaliser,
// (5) une sortie TTS — plus la traçabilité
// VoiceInput -> VoiceTranscription -> (AIRequest) -> AiResult -> VoiceResponse
// -> VoiceSynthesis. C'est une INTERFACE, pas un runtime (§4).
//
// AUTORITÉS RÉUTILISÉES, JAMAIS DUPILIQUÉES (§8/§9/§11/§12/§13) :
//   - Provenance / makeProvenance / validateProvenance / isSerializable /
//     UNKNOWN  (intelligence.ts, F16) — l'UNIQUE provenance ;
//   - hashContent (context.ts, F18) — l'UNIQUE hash canonique ;
//   - AiResult / validateAiResult (intelligence.ts, F16) — l'UNIQUE résultat IA
//     source d'une VoiceResponse.
// F24 n'introduit AUCUN second AIRequest, AUCUN second AiResult, AUCUNE seconde
// Provenance, AUCUN second hash, AUCUN second validation globale, AUCUN second
// Governor / Gateway / runtime / permission system (§8/§13/§20/§21).
//
// FRONTIÈRE (§2/§19/§25) : AUCUN STT réel, AUCUN TTS réel, AUCUN microphone,
// AUCUN haut-parleur, AUCUN WebRTC, AUCUN VAD réel, AUCUN streaming audio réel,
// AUCUN codec audio (wav/mp3/opus/ogg/flac n'est JAMAIS une dépendance
// obligatoire — `format` est un label descriptif libre), AUCUN fournisseur vocal
// (Kyutai/Moshi/Whisper/Piper/Hermes/OpenAI/Google/Azure/ElevenLabs…), AUCUN
// SDK, AUCUNE clé API, AUCUNE URL, AUCUN fetch, AUCUN WebSocket, AUCUN filesystem,
// AUCUNE horloge (les timestamps audio sont FOURNIS par la source, jamais générés
// ici — §16), AUCUN hasard. Les `builders` assemblent des ENVELOPPES de contrat
// déterministes ; ils ne transcrivent ni ne synthétisent rien (§2).
//
// Une donnée non mesurée reste UNKNOWN (§7/§11/§16) : confidence absente =>
// null, jamais 1 ; source absente => UNKNOWN, jamais inventée.

import type { AiResult, Provenance } from "./intelligence.js";
import { UNKNOWN, isSerializable, makeProvenance, validateProvenance, validateAiResult } from "./intelligence.js";
import { hashContent } from "./context.js";

/** Version stamp of the Voice specialization layer (…f16.1 intelligence,
 *  f24.1 voice). Proofs record WHICH layer decided. */
export const VOICE_VALIDATOR_VERSION = "f24.1" as const;

/** Inert self-label of the local deterministic VOICE CONTRACT layer. It is a
 *  NAME, never a provider/model and never an invocation (§19). */
export const VOICE_ENGINE_ID = "kelyos-contract-voice" as const;

/** The origin discriminant carried by the voice->AI-request metadata. This is
 *  the additive "voice-origin metadata" the mission prefers (§8) OVER creating a
 *  second VoiceAIRequest authority. */
export const VOICE_ORIGINS = ["VOICE"] as const;
export type VoiceOrigin = (typeof VOICE_ORIGINS)[number];

/* ----------------------------- error codes ----------------------------- */

/** Structured, machine-readable codes (§13). Tests match on codes, never on
 *  message text. Offending VALUES are never re-interpolated into messages. */
export const VOICE_ERROR_CODES = [
  "VOICE_NOT_OBJECT",
  "VOICE_ID_MISSING",
  "VOICE_ID_INVALID",
  "VOICE_FORMAT_INVALID",
  "VOICE_SAMPLERATE_INVALID",
  "VOICE_CHANNELS_INVALID",
  "VOICE_DURATION_INVALID",
  "VOICE_LANGUAGE_INVALID",
  "VOICE_PAYLOAD_NOT_SERIALIZABLE",
  "VOICE_METADATA_INVALID",
  "VOICE_PROVENANCE_INVALID",
  "VOICE_HASH_INVALID",
  "VOICE_HASH_MISMATCH",
  "VOICE_NOT_SERIALIZABLE",
  "VOICE_REQUEST_INVALID",
  "VOICE_SOURCE_INPUT_ID_MISSING",
  "VOICE_TEXT_INVALID",
  "VOICE_SEGMENTS_INVALID",
  "VOICE_SEGMENT_INVALID",
  "VOICE_SEGMENT_INCOHERENT",
  "VOICE_SEGMENT_BOUNDS_INVALID",
  "VOICE_CONFIDENCE_INVENTED",
  "VOICE_SOURCE_RESULT_ID_MISSING",
  "VOICE_SOURCE_RESPONSE_ID_MISSING",
  "VOICE_ORIGIN_INVALID",
  "VOICE_SOURCE_INPUT_INVALID",
  "VOICE_SOURCE_RESULT_INVALID",
  "VOICE_SOURCE_RESPONSE_INVALID",
  "VOICE_SOURCE_TRANSCRIPTION_INVALID",
] as const;
export type VoiceErrorCode = (typeof VOICE_ERROR_CODES)[number];

export type VoiceIssueCode = VoiceErrorCode;

/** Issue: { code, path, message } — the SINGLE structured format, identical to
 *  the F16..F23 convention (§13). */
export interface VoiceIssue {
  code: VoiceIssueCode;
  path: string;
  message: string;
}

export interface VoiceValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly VoiceIssue[];
  validatorVersion: string;
}

export type VoiceBuildResult<T> =
  | { ok: true; value: T; issues: readonly [] }
  | { ok: false; value: null; issues: readonly VoiceIssue[] };

/* ------------------------------ contracts ------------------------------ */

/** Optional rendering metadata bag (JSON primitives only; key order irrelevant). */
export type VoiceMetadata = Record<string, string | number | boolean | null>;

/** Abstract audio segment with OPTIONAL, caller-provided time bounds. The
 *  contract NEVER generates `start`/`end` — they come from the source/STT or
 *  stay UNKNOWN (null) (§16). */
export interface VoiceSegment {
  segmentId: string;
  start: number | null;
  end: number | null;
  text: string;
  confidence: number | null;
}

/** §6 — an abstract voice INPUT. It carries a serializable REFERENCE/descriptor
 *  (`payload`), never a mandatory binary codec. No network/fs/clock/random. */
export interface VoiceInput {
  /** Content-derived identity `voice_<hash[0..16]>` (never Date/random). */
  voiceInputId: string;
  /** Free descriptive format LABEL (e.g. "pcm-s16le", "reference"); UNKNOWN
   *  allowed. NEVER an enumerated mandatory codec dependency (§6). */
  format: string;
  /** Measured sample rate, or null => UNKNOWN (never assumed). */
  sampleRate: number | null;
  channels: number | null;
  /** Content DURATION (ms), or null => UNKNOWN. Never the system clock (§16). */
  duration: number | null;
  language: string;
  /** Serializable audio reference or descriptor — not required to be bytes. */
  payload: unknown;
  provenance: Provenance;
  metadata: VoiceMetadata;
  /** hashContent over the canonical input core — the ONE F18 hash reused. */
  contentHash: string;
}

/** §7 — the STT RESULT representation. It references its source VoiceInput and
 *  conserves lineage. It does NOT perform transcription. */
export interface VoiceTranscription {
  transcriptionId: string;
  /** Read from the VALIDATED source VoiceInput (never from the request) (§7). */
  sourceVoiceInputId: string;
  text: string;
  language: string;
  segments: readonly VoiceSegment[];
  /** Measured confidence, or null => UNKNOWN. NEVER an invented default (§7). */
  confidence: number | null;
  provenance: Provenance;
  metadata: VoiceMetadata;
  contentHash: string;
}

/** §9 — a response destined to be vocalized. It references the KelyOS AiResult
 *  source WITHOUT being a second AiResult. */
export interface VoiceResponse {
  voiceResponseId: string;
  /** Read from the source AiResult.requestId (never fabricated) (§9). */
  sourceResultId: string;
  text: string;
  language: string;
  provenance: Provenance;
  metadata: VoiceMetadata;
  contentHash: string;
}

/** §10 — the TTS OUTPUT representation. It describes the result; it implements
 *  NO engine / model / codec / streaming / device / provider. */
export interface VoiceSynthesis {
  synthesisId: string;
  /** Read from the VALIDATED source VoiceResponse (never from the request). */
  sourceVoiceResponseId: string;
  format: string;
  sampleRate: number | null;
  channels: number | null;
  /** Serializable synthesis reference/descriptor (a REF, not real audio). */
  payload: unknown;
  provenance: Provenance;
  metadata: VoiceMetadata;
  contentHash: string;
}

/** §8 — the additive "voice-origin metadata" a SINGLE existing AIRequest would
 *  carry. It is a pure descriptor, NOT a second AIRequest authority. Its
 *  `origin` is the discriminant; the request correlation id is an opaque token. */
export interface VoiceRequestOrigin {
  voiceRequestOriginId: string;
  origin: VoiceOrigin;
  sourceVoiceInputId: string;
  transcriptionId: string;
  text: string;
  language: string;
  /** Optional opaque correlation id toward an existing AIRequest (never an
   *  AIRequest object, never a second request authority) (§8). */
  requestRef: string | null;
  contentHash: string;
}

/* --------------------------- build requests ---------------------------- */

export interface VoiceInputRequest {
  format?: string;
  sampleRate?: number | null;
  channels?: number | null;
  duration?: number | null;
  language?: string;
  payload?: unknown;
  provenance?: Partial<Provenance>;
  metadata?: VoiceMetadata;
}

export interface VoiceTranscriptionRequest {
  text?: string;
  language?: string;
  segments?: readonly VoiceSegment[];
  confidence?: number | null;
  provenance?: Partial<Provenance>;
  metadata?: VoiceMetadata;
}

export interface VoiceResponseRequest {
  text?: string;
  language?: string;
  provenance?: Partial<Provenance>;
  metadata?: VoiceMetadata;
}

export interface VoiceSynthesisRequest {
  format?: string;
  sampleRate?: number | null;
  channels?: number | null;
  payload?: unknown;
  provenance?: Partial<Provenance>;
  metadata?: VoiceMetadata;
}

export interface VoiceRequestOriginRequest {
  requestRef?: string | null;
}

/* ---------------------------- small helpers ---------------------------- */

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function isIdToken(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}

/** language: a BCP-47-shaped token, or the UNKNOWN sentinel. Anything else is
 *  refused (fail-closed, no invented locale). */
function isLanguageToken(v: unknown): boolean {
  if (v === UNKNOWN) return true;
  return typeof v === "string" && /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(v);
}

function isNumOrNull(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "number" && Number.isFinite(v));
}

/** 0..1 measured confidence, or null => UNKNOWN. NEVER an invented value (§7). */
function isConfidence(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1);
}

function metadataProblem(m: unknown): string | null {
  if (m === undefined) return null;
  if (!m || typeof m !== "object" || Array.isArray(m)) return "metadata must be a plain object";
  for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
    if (v === null) continue;
    if (typeof v === "string" || typeof v === "boolean") continue;
    if (typeof v === "number" && Number.isFinite(v)) continue;
    return `metadata.${k} must be a finite number, string, boolean or null`;
  }
  return null;
}

/** Inherit + conserve provenance lineage, stamping the voice layer. The clock is
 *  NEVER read: createdAt is whatever the source/request carried (else UNKNOWN).
 *  provider/model/source are NEVER invented (makeProvenance leaves UNKNOWN). */
function lineageProvenance(upstream: Provenance | undefined, override: Partial<Provenance> | undefined): Provenance {
  return makeProvenance({
    ...(upstream ?? {}),
    ...(override ?? {}),
    validatorVersion: override?.validatorVersion ?? VOICE_VALIDATOR_VERSION,
  });
}

/* ------------------------------- builders ------------------------------ */

/**
 * Assemble a deterministic, immutable VoiceInput envelope (§6). It performs NO
 * capture, NO codec, NO IO — it normalizes + hashes + freezes the provided
 * reference/descriptor. Absent measurements stay UNKNOWN (null).
 */
export function buildVoiceInput(request: VoiceInputRequest = {}): VoiceBuildResult<VoiceInput> {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return { ok: false, value: null, issues: [{ code: "VOICE_REQUEST_INVALID", path: "request", message: "voice input request must be an object" }] };
  }
  const issues: VoiceIssue[] = [];

  const format = isStr(request.format) ? (request.format as string) : UNKNOWN;
  if (!isStr(format)) issues.push({ code: "VOICE_FORMAT_INVALID", path: "format", message: "format must be a non-empty label or UNKNOWN" });

  const sampleRate = request.sampleRate === undefined ? null : request.sampleRate;
  if (!(sampleRate === null || (typeof sampleRate === "number" && Number.isFinite(sampleRate) && sampleRate > 0))) {
    issues.push({ code: "VOICE_SAMPLERATE_INVALID", path: "sampleRate", message: "sampleRate must be a positive finite number or null (UNKNOWN)" });
  }
  const channels = request.channels === undefined ? null : request.channels;
  if (!(channels === null || (typeof channels === "number" && Number.isInteger(channels) && channels >= 1))) {
    issues.push({ code: "VOICE_CHANNELS_INVALID", path: "channels", message: "channels must be a positive integer or null (UNKNOWN)" });
  }
  const duration = request.duration === undefined ? null : request.duration;
  if (!(duration === null || (typeof duration === "number" && Number.isFinite(duration) && duration >= 0))) {
    issues.push({ code: "VOICE_DURATION_INVALID", path: "duration", message: "duration must be a non-negative finite number or null (UNKNOWN)" });
  }

  const language = isStr(request.language) ? (request.language as string) : UNKNOWN;
  if (!isLanguageToken(language)) issues.push({ code: "VOICE_LANGUAGE_INVALID", path: "language", message: "language must be a BCP-47-shaped token or UNKNOWN" });

  const payload = request.payload === undefined ? null : request.payload;
  if (!isSerializable(payload)) issues.push({ code: "VOICE_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "voice input payload must be serializable (a reference/descriptor, never a stream/handle)" });

  const metadata = request.metadata ?? {};
  const mp = metadataProblem(metadata);
  if (mp) issues.push({ code: "VOICE_METADATA_INVALID", path: "metadata", message: mp });

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(undefined, request.provenance);
  const contentHash = hashContent({ format, sampleRate, channels, duration, language, payload, metadata });
  const input: VoiceInput = {
    voiceInputId: `voice_${contentHash.slice(0, 16)}`,
    format,
    sampleRate: sampleRate as number | null,
    channels: channels as number | null,
    duration: duration as number | null,
    language,
    payload: deepFreeze(structuredClone(payload)),
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as VoiceMetadata,
    contentHash,
  };

  const check = validateVoiceInput(input);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(input), issues: [] };
}

/**
 * Assemble a deterministic VoiceTranscription from a VALIDATED VoiceInput (§7).
 * Reads sourceVoiceInputId FROM the validated input (never the request). It does
 * NOT transcribe; it represents a provided text/segments result. Absent
 * confidence stays null — never invented (§7).
 */
export function buildVoiceTranscription(input: unknown, request: VoiceTranscriptionRequest = {}): VoiceBuildResult<VoiceTranscription> {
  const gate = validateVoiceInput(input);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "VOICE_SOURCE_INPUT_INVALID" as const, path: String(i.path), message: `source VoiceInput rejected by validateVoiceInput: ${String(i.code)}` })) };
  }
  const source = input as VoiceInput;
  const issues: VoiceIssue[] = [];

  const text = typeof request.text === "string" ? request.text : "";
  if (typeof request.text !== "string") issues.push({ code: "VOICE_TEXT_INVALID", path: "text", message: "transcription text must be a string (empty is valid; a missing measurement is not text)" });

  const language = isStr(request.language) ? (request.language as string) : source.language;
  if (!isLanguageToken(language)) issues.push({ code: "VOICE_LANGUAGE_INVALID", path: "language", message: "language must be a BCP-47-shaped token or UNKNOWN" });

  const segments = normaliseSegments(request.segments);
  if (segments.problem) issues.push({ code: segments.problem, path: "segments", message: segments.message ?? "invalid segments" });

  const confidence = request.confidence === undefined ? null : request.confidence;
  if (!isConfidence(confidence)) issues.push({ code: "VOICE_CONFIDENCE_INVENTED", path: "confidence", message: "confidence must be 0..1 or null; NEVER an invented default" });

  const metadata = request.metadata ?? {};
  const mp = metadataProblem(metadata);
  if (mp) issues.push({ code: "VOICE_METADATA_INVALID", path: "metadata", message: mp });

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(source.provenance, request.provenance);
  const cleanSegments = segments.value.map((s) => ({ segmentId: s.segmentId, start: s.start ?? null, end: s.end ?? null, text: s.text, confidence: s.confidence ?? null }));
  const contentHash = hashContent({ sourceVoiceInputId: source.voiceInputId, text, language, segments: cleanSegments, confidence, metadata });
  const transcription: VoiceTranscription = {
    transcriptionId: `transcription_${contentHash.slice(0, 16)}`,
    sourceVoiceInputId: source.voiceInputId,
    text,
    language,
    segments: deepFreeze(cleanSegments) as readonly VoiceSegment[],
    confidence: confidence as number | null,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as VoiceMetadata,
    contentHash,
  };

  const check = validateVoiceTranscription(transcription);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(transcription), issues: [] };
}

/**
 * Assemble a deterministic VoiceResponse from a VALIDATED KelyOS AiResult (§9).
 * Reads sourceResultId FROM the validated AiResult (never the request). It
 * references the model result without duplicating the AiResult authority.
 */
export function buildVoiceResponse(result: unknown, request: VoiceResponseRequest = {}): VoiceBuildResult<VoiceResponse> {
  const gate = validateAiResult(result);
  if (!gate.ok) {
    return { ok: false, value: null, issues: [{ code: "VOICE_SOURCE_RESULT_INVALID", path: "result", message: `source AiResult rejected by validateAiResult: ${String(gate.errors[0] ?? "unknown")}` }] };
  }
  const source = result as AiResult;
  const issues: VoiceIssue[] = [];

  const text = typeof request.text === "string" ? request.text : "";
  if (typeof request.text !== "string") issues.push({ code: "VOICE_TEXT_INVALID", path: "text", message: "response text must be a string" });

  const language = isStr(request.language) ? (request.language as string) : UNKNOWN;
  if (!isLanguageToken(language)) issues.push({ code: "VOICE_LANGUAGE_INVALID", path: "language", message: "language must be a BCP-47-shaped token or UNKNOWN" });

  const metadata = request.metadata ?? {};
  const mp = metadataProblem(metadata);
  if (mp) issues.push({ code: "VOICE_METADATA_INVALID", path: "metadata", message: mp });

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(source.provenance, request.provenance);
  const sourceResultId = source.requestId;
  const contentHash = hashContent({ sourceResultId, text, language, metadata });
  const response: VoiceResponse = {
    voiceResponseId: `response_${contentHash.slice(0, 16)}`,
    sourceResultId,
    text,
    language,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as VoiceMetadata,
    contentHash,
  };

  const check = validateVoiceResponse(response);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(response), issues: [] };
}

/**
 * Assemble a deterministic VoiceSynthesis from a VALIDATED VoiceResponse (§10).
 * Reads sourceVoiceResponseId FROM the validated response. It describes the TTS
 * result; it runs NO engine / codec / device / provider.
 */
export function buildVoiceSynthesis(response: unknown, request: VoiceSynthesisRequest = {}): VoiceBuildResult<VoiceSynthesis> {
  const gate = validateVoiceResponse(response);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "VOICE_SOURCE_RESPONSE_INVALID" as const, path: String(i.path), message: `source VoiceResponse rejected by validateVoiceResponse: ${String(i.code)}` })) };
  }
  const source = response as VoiceResponse;
  const issues: VoiceIssue[] = [];

  const format = isStr(request.format) ? (request.format as string) : UNKNOWN;
  if (!isStr(format)) issues.push({ code: "VOICE_FORMAT_INVALID", path: "format", message: "format must be a non-empty label or UNKNOWN" });

  const sampleRate = request.sampleRate === undefined ? null : request.sampleRate;
  if (!(sampleRate === null || (typeof sampleRate === "number" && Number.isFinite(sampleRate) && sampleRate > 0))) {
    issues.push({ code: "VOICE_SAMPLERATE_INVALID", path: "sampleRate", message: "sampleRate must be a positive finite number or null (UNKNOWN)" });
  }
  const channels = request.channels === undefined ? null : request.channels;
  if (!(channels === null || (typeof channels === "number" && Number.isInteger(channels) && channels >= 1))) {
    issues.push({ code: "VOICE_CHANNELS_INVALID", path: "channels", message: "channels must be a positive integer or null (UNKNOWN)" });
  }

  const payload = request.payload === undefined ? null : request.payload;
  if (!isSerializable(payload)) issues.push({ code: "VOICE_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "synthesis payload must be a serializable reference/descriptor, never a stream/handle/bytes buffer" });

  const metadata = request.metadata ?? {};
  const mp = metadataProblem(metadata);
  if (mp) issues.push({ code: "VOICE_METADATA_INVALID", path: "metadata", message: mp });

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(source.provenance, request.provenance);
  const contentHash = hashContent({ sourceVoiceResponseId: source.voiceResponseId, format, sampleRate, channels, payload, metadata });
  const synthesis: VoiceSynthesis = {
    synthesisId: `synthesis_${contentHash.slice(0, 16)}`,
    sourceVoiceResponseId: source.voiceResponseId,
    format,
    sampleRate: sampleRate as number | null,
    channels: channels as number | null,
    payload: deepFreeze(structuredClone(payload)),
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as VoiceMetadata,
    contentHash,
  };

  const check = validateVoiceSynthesis(synthesis);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(synthesis), issues: [] };
}

/**
 * Produce the additive voice-origin metadata (§8) that a SINGLE existing
 * AIRequest (priority "voice-interactive") would carry. It reads the lineage
 * FROM a validated VoiceTranscription and is a PURE descriptor — it is NOT a
 * second AIRequest and performs NO request/dispatch (§8/§19/§20).
 */
export function describeVoiceRequestOrigin(transcription: unknown, request: VoiceRequestOriginRequest = {}): VoiceBuildResult<VoiceRequestOrigin> {
  const gate = validateVoiceTranscription(transcription);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "VOICE_SOURCE_TRANSCRIPTION_INVALID" as const, path: String(i.path), message: `source VoiceTranscription rejected by validateVoiceTranscription: ${String(i.code)}` })) };
  }
  const source = transcription as VoiceTranscription;
  const origin = "VOICE" as VoiceOrigin;
  const requestRef = request.requestRef === undefined ? null : request.requestRef;
  if (!(requestRef === null || isIdToken(requestRef))) {
    return { ok: false, value: null, issues: [{ code: "VOICE_ORIGIN_INVALID", path: "requestRef", message: "requestRef must be a non-empty token or null" }] };
  }
  const contentHash = hashContent({ origin, sourceVoiceInputId: source.sourceVoiceInputId, transcriptionId: source.transcriptionId, text: source.text, language: source.language, requestRef });
  const descriptor: VoiceRequestOrigin = {
    voiceRequestOriginId: `voiceorigin_${contentHash.slice(0, 16)}`,
    origin,
    sourceVoiceInputId: source.sourceVoiceInputId,
    transcriptionId: source.transcriptionId,
    text: source.text,
    language: source.language,
    requestRef,
    contentHash,
  };
  return { ok: true, value: deepFreeze(Object.freeze(descriptor)), issues: [] };
}

/* ------------------------------ validation ----------------------------- */

/** Fail-closed validation of a VoiceInput contract (§13). */
export function validateVoiceInput(input: unknown): VoiceValidationResult {
  const issues: VoiceIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return build([{ code: "VOICE_NOT_OBJECT", path: "$", message: "a voice input must be a non-null, non-array object" }]);
  }
  const v = input as Partial<VoiceInput>;
  if (!isIdToken(v.voiceInputId)) issues.push({ code: "VOICE_ID_INVALID", path: "voiceInputId", message: "voiceInputId must be a non-empty token" });
  if (!isStr(v.format)) issues.push({ code: "VOICE_FORMAT_INVALID", path: "format", message: "format is required (UNKNOWN is a valid declared value, absence is not)" });
  if (!(v.sampleRate === null || (typeof v.sampleRate === "number" && Number.isFinite(v.sampleRate) && v.sampleRate > 0))) issues.push({ code: "VOICE_SAMPLERATE_INVALID", path: "sampleRate", message: "sampleRate must be a positive number or null" });
  if (!(v.channels === null || (typeof v.channels === "number" && Number.isInteger(v.channels) && v.channels >= 1))) issues.push({ code: "VOICE_CHANNELS_INVALID", path: "channels", message: "channels must be a positive integer or null" });
  if (!(v.duration === null || (typeof v.duration === "number" && Number.isFinite(v.duration) && v.duration >= 0))) issues.push({ code: "VOICE_DURATION_INVALID", path: "duration", message: "duration must be a non-negative number or null (never the system clock)" });
  if (!isLanguageToken(v.language)) issues.push({ code: "VOICE_LANGUAGE_INVALID", path: "language", message: "language must be a BCP-47-shaped token or UNKNOWN" });
  if (v.payload === undefined) issues.push({ code: "VOICE_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "payload is required (may be null, never an absent/streamed handle)" });
  else if (!isSerializable(v.payload)) issues.push({ code: "VOICE_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "payload must be serializable" });
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ format: v.format, sampleRate: v.sampleRate, channels: v.channels, duration: v.duration, language: v.language, payload: v.payload, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a VoiceTranscription contract (§7/§13). */
export function validateVoiceTranscription(input: unknown): VoiceValidationResult {
  const issues: VoiceIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return build([{ code: "VOICE_NOT_OBJECT", path: "$", message: "a voice transcription must be a non-null, non-array object" }]);
  }
  const v = input as Partial<VoiceTranscription>;
  if (!isIdToken(v.transcriptionId)) issues.push({ code: "VOICE_ID_INVALID", path: "transcriptionId", message: "transcriptionId must be a non-empty token" });
  if (!isIdToken(v.sourceVoiceInputId)) issues.push({ code: "VOICE_SOURCE_INPUT_ID_MISSING", path: "sourceVoiceInputId", message: "sourceVoiceInputId is required (a transcription must trace to its VoiceInput, §7)" });
  if (typeof v.text !== "string") issues.push({ code: "VOICE_TEXT_INVALID", path: "text", message: "text must be a string" });
  if (!isLanguageToken(v.language)) issues.push({ code: "VOICE_LANGUAGE_INVALID", path: "language", message: "language must be a BCP-47-shaped token or UNKNOWN" });
  pushSegments(issues, v.segments);
  if (!isConfidence(v.confidence)) issues.push({ code: "VOICE_CONFIDENCE_INVENTED", path: "confidence", message: "confidence must be 0..1 or null (never an invented default)" });
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ sourceVoiceInputId: v.sourceVoiceInputId, text: v.text, language: v.language, segments: (v.segments ?? []).map(normaliseSegmentForHash), confidence: v.confidence ?? null, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a VoiceResponse contract (§9/§13). */
export function validateVoiceResponse(input: unknown): VoiceValidationResult {
  const issues: VoiceIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return build([{ code: "VOICE_NOT_OBJECT", path: "$", message: "a voice response must be a non-null, non-array object" }]);
  }
  const v = input as Partial<VoiceResponse>;
  if (!isIdToken(v.voiceResponseId)) issues.push({ code: "VOICE_ID_INVALID", path: "voiceResponseId", message: "voiceResponseId must be a non-empty token" });
  if (!isIdToken(v.sourceResultId)) issues.push({ code: "VOICE_SOURCE_RESULT_ID_MISSING", path: "sourceResultId", message: "sourceResultId is required (a response must trace to its KelyOS result, §9)" });
  if (typeof v.text !== "string") issues.push({ code: "VOICE_TEXT_INVALID", path: "text", message: "text must be a string" });
  if (!isLanguageToken(v.language)) issues.push({ code: "VOICE_LANGUAGE_INVALID", path: "language", message: "language must be a BCP-47-shaped token or UNKNOWN" });
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () => hashableCore({ sourceResultId: v.sourceResultId, text: v.text, language: v.language, metadata: v.metadata }));
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a VoiceSynthesis contract (§10/§13). */
export function validateVoiceSynthesis(input: unknown): VoiceValidationResult {
  const issues: VoiceIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return build([{ code: "VOICE_NOT_OBJECT", path: "$", message: "a voice synthesis must be a non-null, non-array object" }]);
  }
  const v = input as Partial<VoiceSynthesis>;
  if (!isIdToken(v.synthesisId)) issues.push({ code: "VOICE_ID_INVALID", path: "synthesisId", message: "synthesisId must be a non-empty token" });
  if (!isIdToken(v.sourceVoiceResponseId)) issues.push({ code: "VOICE_SOURCE_RESPONSE_ID_MISSING", path: "sourceVoiceResponseId", message: "sourceVoiceResponseId is required (a synthesis must trace to its VoiceResponse, §10)" });
  if (!isStr(v.format)) issues.push({ code: "VOICE_FORMAT_INVALID", path: "format", message: "format is required (UNKNOWN is valid, absence is not)" });
  if (!(v.sampleRate === null || (typeof v.sampleRate === "number" && Number.isFinite(v.sampleRate) && v.sampleRate > 0))) issues.push({ code: "VOICE_SAMPLERATE_INVALID", path: "sampleRate", message: "sampleRate must be a positive number or null" });
  if (!(v.channels === null || (typeof v.channels === "number" && Number.isInteger(v.channels) && v.channels >= 1))) issues.push({ code: "VOICE_CHANNELS_INVALID", path: "channels", message: "channels must be a positive integer or null" });
  if (v.payload === undefined) issues.push({ code: "VOICE_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "payload is required (may be null, never absent/streamed)" });
  else if (!isSerializable(v.payload)) issues.push({ code: "VOICE_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "payload must be a serializable reference/descriptor, never bytes/stream" });
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ sourceVoiceResponseId: v.sourceVoiceResponseId, format: v.format, sampleRate: v.sampleRate, channels: v.channels, payload: v.payload, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/* ------------------------------- shared ------------------------------- */

function pushMetadata(issues: VoiceIssue[], m: unknown): void {
  const mp = metadataProblem(m);
  if (mp) issues.push({ code: "VOICE_METADATA_INVALID", path: "metadata", message: mp });
}

function pushProvenance(issues: VoiceIssue[], p: unknown): void {
  if (!p) {
    issues.push({ code: "VOICE_PROVENANCE_INVALID", path: "provenance", message: "provenance is REQUIRED (F16 single authority)" });
    return;
  }
  const pv = validateProvenance(p);
  if (!pv.ok) issues.push({ code: "VOICE_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${String(pv.errors[0])}` });
}

function pushHash(issues: VoiceIssue[], hash: unknown, core: () => Record<string, unknown>): void {
  if (!isStr(hash) || !/^[0-9a-f]{64}$/.test(hash)) {
    issues.push({ code: "VOICE_HASH_INVALID", path: "contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
    return;
  }
  try {
    if (hashContent(core()) !== hash) issues.push({ code: "VOICE_HASH_MISMATCH", path: "contentHash", message: "contentHash does not bind the canonical voice content" });
  } catch {
    issues.push({ code: "VOICE_NOT_SERIALIZABLE", path: "$", message: "voice contract contains a value that cannot be canonicalized deterministically" });
  }
}

function pushWholeSerializable(issues: VoiceIssue[], v: unknown): void {
  if (!isSerializable(v)) issues.push({ code: "VOICE_NOT_SERIALIZABLE", path: "$", message: "the voice contract contains a value that cannot survive JSON persistence (undefined/function/symbol/bigint or a cycle)" });
}

function pushSegments(issues: VoiceIssue[], segs: unknown): void {
  if (segs === undefined || segs === null) return; // absence => empty (no invented segments)
  if (!Array.isArray(segs)) {
    issues.push({ code: "VOICE_SEGMENTS_INVALID", path: "segments", message: "segments must be an array" });
    return;
  }
  for (let i = 0; i < segs.length; i += 1) {
    const s = segs[i] as Partial<VoiceSegment> | undefined;
    const p = `segments(${i})`;
    if (!s || typeof s !== "object" || Array.isArray(s)) {
      issues.push({ code: "VOICE_SEGMENT_INVALID", path: p, message: "each segment must be an object" });
      continue;
    }
    if (!isIdToken(s.segmentId)) issues.push({ code: "VOICE_SEGMENT_INCOHERENT", path: `${p}.segmentId`, message: "segmentId must be a non-empty token" });
    if (typeof s.text !== "string") issues.push({ code: "VOICE_SEGMENT_INVALID", path: `${p}.text`, message: "segment text must be a string" });
    const startOk = s.start === null || s.start === undefined || (typeof s.start === "number" && Number.isFinite(s.start) && s.start >= 0);
    const endOk = s.end === null || s.end === undefined || (typeof s.end === "number" && Number.isFinite(s.end) && s.end >= 0);
    if (!startOk || !endOk) {
      issues.push({ code: "VOICE_SEGMENT_BOUNDS_INVALID", path: `${p}.start/end`, message: "segment time bounds must be non-negative numbers or null (UNKNOWN); never generated by the contract (§16)" });
    } else if (typeof s.start === "number" && typeof s.end === "number" && s.end < s.start) {
      issues.push({ code: "VOICE_SEGMENT_BOUNDS_INVALID", path: `${p}.end`, message: "segment end must be >= start when both are provided" });
    }
    if (!isConfidence(s.confidence)) issues.push({ code: "VOICE_SEGMENT_INVALID", path: `${p}.confidence`, message: "segment confidence must be 0..1 or null" });
  }
}

function normaliseSegments(segs: readonly VoiceSegment[] | undefined): { value: VoiceSegment[]; problem: VoiceIssueCode | null; message?: string } {
  if (segs === undefined || segs === null) return { value: [], problem: null };
  if (!Array.isArray(segs)) return { value: [], problem: "VOICE_SEGMENTS_INVALID", message: "segments must be an array" };
  const value: VoiceSegment[] = [];
  for (let i = 0; i < segs.length; i += 1) {
    const s = segs[i] as Partial<VoiceSegment>;
    value.push({
      segmentId: isIdToken(s?.segmentId) ? (s.segmentId as string) : `segment_${i}`,
      start: s?.start ?? null,
      end: s?.end ?? null,
      text: typeof s?.text === "string" ? s.text : "",
      confidence: s?.confidence ?? null,
    });
  }
  return { value, problem: null };
}

function normaliseSegmentForHash(s: unknown) {
  const seg = (s ?? {}) as Partial<VoiceSegment>;
  return { segmentId: seg.segmentId, start: seg.start ?? null, end: seg.end ?? null, text: seg.text ?? "", confidence: seg.confidence ?? null };
}

/** Canonical core: null-normalised, key-sorted by hashContent. Provenance is
 *  EXCLUDED (mirrors the F22/F23 convention). */
function hashableCore(core: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(core)) out[k] = v === undefined ? null : v;
  return out;
}

function build(issues: readonly VoiceIssue[]): VoiceValidationResult {
  return Object.freeze({
    ok: issues.length === 0,
    errors: issues.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly VoiceIssue[],
    validatorVersion: VOICE_VALIDATOR_VERSION,
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

// @kelyos/contracts/intelligence — FOUNDATION-16 INTELLIGENCE CONTRACT.
// The deterministic interface between the governed runtime (Governor -> Gateway
// -> Provider) and the FUTURE KelyOS intelligence subsystems (Vision / RAG /
// Agents ...). This file DEFINES the seams; it implements NONE of those
// subsystems. It is PURE: no IO, no network, no model, no LLM. Every contract
// here is serializable and validated deterministically, fail-closed.
//
// Responsibility separation the mission requires (§16): a model result
// (AiResult), an intermediate-representation root (KelyosIr) and the forensic
// ExecutionProof (defined in index.ts) are DISTINCT objects with distinct jobs.
// An AiResult is never an ExecutionProof and never a business result.
//
// Nothing is ever invented (§2/§18): an unknown field carries the stable
// sentinel "UNKNOWN" (strings) or null (numbers/confidence), never a guess.
// These types are imported by index.ts via a one-way `export *` (type-only
// imports back into index.ts are erased at compile time, so there is NO runtime
// cycle and no duplicate authority).

import type { InferenceUsage, ValidationResult } from "./index.js";

/** The version tag stamped on every intelligence-plane validator result. A
 *  stable string so a proof records WHICH validator version accepted it. */
export const INTELLIGENCE_VALIDATOR_VERSION = "f16.1" as const;

/** Stable sentinel for a string field whose real value is not known. Callers
 *  must use this instead of "" or a fabricated value (never invent). */
export const UNKNOWN = "UNKNOWN" as const;

/** Serve-mode vocabulary actually produced for a result. Mirrors the Governor
 *  decision surface; never widened by a caller hint. */
export const AI_RESULT_MODES = [
  "LOCAL",
  "EXTERNAL",
  "DEFERRED",
  "DENIED",
  "NONE",
] as const;
export type AiResultMode = (typeof AI_RESULT_MODES)[number];

/** Coarse outcome of a governed model call. Distinct from the run status and
 *  from the business outcome (ApplicationResult in index.ts). */
export const AI_RESULT_STATUSES = ["OK", "PARTIAL", "REFUSED", "ERROR"] as const;
export type AiResultStatus = (typeof AI_RESULT_STATUSES)[number];

/** Root IR type tag. Only the generic ROOTS live here — a full Vision/Document
 *  IR is intentionally NOT built in F16 (mission §17). Adding a concrete IR is
 *  an additive payload for one of these irTypes, never a second IR authority.
 *  FOUNDATION-19 (additive): "DOCUMENT" — the concrete payload contract lives
 *  in document.ts and validates THROUGH validateIr, never beside it.
 *  FOUNDATION-20 (additive): "DESIGN" — the concrete payload contract lives in
 *  design.ts and validates THROUGH validateIr, never beside it.
 *  FOUNDATION-21 (additive): "GRAPH" — the concrete payload contract lives in
 *  graph.ts and validates THROUGH validateIr, never beside it.
 *  FOUNDATION-41 (additive): "PROJECT" — the concrete payload contract lives in
 *  project.ts and validates THROUGH validateIr, never beside it. It is the one
 *  additive concept of the first vertical slice, NOT a parallel IR authority. */
export const IR_TYPES = [
  "TEXT",
  "EMBEDDING",
  "STRUCTURED",
  "TOOL_CALL",
  "OTHER",
  "DOCUMENT",
  "DESIGN",
  "GRAPH",
  "PROJECT",
] as const;
export type IrType = (typeof IR_TYPES)[number];

/** Deterministic validation state of an IR node. The Validator is the ONLY
 *  producer of VALID/INVALID; an LLM is never its own validator (§19). */
export const IR_VALIDATION_STATUSES = [
  "UNVALIDATED",
  "VALIDATED",
  "REJECTED",
] as const;
export type IrValidationStatus = (typeof IR_VALIDATION_STATUSES)[number];

// -- FOUNDATION-17 (additive) ---------------------------------------------------
// Explicit IR schema versioning. The durable identity/version/coherence POLICY
// lives in validator.ts (Validator Foundation), which composes — never replaces
// — validateKelyosIr, so there stays exactly ONE structural authority.

/** Schema versions the IR contract explicitly recognizes. Any other
 *  `irVersion` value is an unknown schema, never validated by assumption. */
export const SUPPORTED_IR_SCHEMA_VERSIONS: readonly string[] = ["1"];

/** Minimal, provider-agnostic provenance (§18). Attach it to any produced
 *  artifact so its lineage is reconstructable without calling a model. */
export interface Provenance {
  source: string;
  provider: string;
  model: string;
  modelVersion: string;
  promptVersion: string;
  irVersion: string;
  validatorVersion: string;
  createdAt: string;
  /** 0..1 measured confidence, or null => UNKNOWN. Never a fabricated score. */
  confidence: number | null;
}

/** Governed model result handed back to the runtime (§16). This is the MODEL
 *  result, not the business result and not the ExecutionProof: it carries no
 *  run/event forensic rows, only the model's normalized output + lineage. */
export interface AiResult {
  requestId: string;
  traceId: string;
  runId: string;
  provider: string;
  model: string;
  modelVersion: string;
  mode: AiResultMode;
  status: AiResultStatus;
  /** Opaque, serializable model output (text/embedding/vector). Never a secret. */
  output: unknown;
  usage: InferenceUsage | null;
  /** Measured latency in ms, or null => UNKNOWN. */
  latencyMs: number | null;
  /** Model self-reported or validator-computed confidence 0..1; null => UNKNOWN. */
  confidence: number | null;
  warnings: string[];
  provenance: Provenance;
}

/** The root intermediate-representation contract (§17). Provider-agnostic and
 *  serializable so a Vision/RAG/Agent subsystem can later attach a concrete
 *  `payload` WITHOUT a new authority. F16 defines only this root envelope. */
export interface KelyosIr {
  /** FOUNDATION-17 (additive): instance identifier, distinguishes two IR roots
   *  carrying identical content. Required by the Validator Foundation policy,
   *  optional in the base contract so pre-F17 roots stay structurally valid. */
  irId?: string;
  irVersion: string;
  irType: IrType;
  /** Identifiers of the sources this IR was derived from (traceability). */
  sourceIds: string[];
  provider: string;
  model: string;
  modelVersion: string;
  createdAt: string;
  /** 0..1 or null => UNKNOWN. */
  confidence: number | null;
  validationStatus: IrValidationStatus;
  /** FOUNDATION-17 (additive): explicit lineage. Absent stays absent and an
   *  UNKNOWN value stays UNKNOWN — the Validator Foundation checks the field
   *  by contract when present, and never invents or defaults it. */
  provenance?: Provenance;
  /** Concrete, serializable representation for this irType. */
  payload: unknown;
}

// -- deterministic validation helpers ---------------------------------------

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}
function isStrOrNull(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  return typeof v === "number";
}
function isConfidence(v: unknown): boolean {
  return v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1);
}
function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}
/** Serializable = survives an EXPLICIT structural walk. JSON.stringify alone
 *  silently DROPS functions/undefined, so it cannot be trusted here: a value
 *  that would vanish in a persisted IR must be REJECTED (fail-closed).
 *  Exported (F17) so the Validator Foundation shares ONE authority for it. */
export function isSerializable(v: unknown, seen: Set<object> = new Set()): boolean {
  if (v === undefined || v === null) return v === null;
  const t = typeof v;
  if (t === "function" || t === "symbol" || t === "bigint") return false;
  if (t !== "object") return true;
  const o = v as object;
  if (seen.has(o)) return false; // cycle: not JSON-serializable
  seen.add(o);
  if (Array.isArray(o)) return o.every((x) => isSerializable(x, seen));
  return Object.values(o).every((x) => isSerializable(x, seen));
}

function ok(errors: string[], warnings?: string[]): ValidationResult {
  return {
    ok: errors.length === 0,
    errors,
    ...(warnings && warnings.length ? { warnings } : {}),
    validatorVersion: INTELLIGENCE_VALIDATOR_VERSION,
  };
}

/** Build a Provenance with UNKNOWN sentinels for anything not supplied. This
 *  never fabricates a value: absent fields become "UNKNOWN"/null explicitly. */
export function makeProvenance(
  partial: Partial<Provenance> & { createdAt?: string },
): Provenance {
  return {
    source: isStr(partial.source) ? partial.source : UNKNOWN,
    provider: isStr(partial.provider) ? partial.provider : UNKNOWN,
    model: isStr(partial.model) ? partial.model : UNKNOWN,
    modelVersion: isStr(partial.modelVersion) ? partial.modelVersion : UNKNOWN,
    promptVersion: isStr(partial.promptVersion) ? partial.promptVersion : UNKNOWN,
    irVersion: isStr(partial.irVersion) ? partial.irVersion : UNKNOWN,
    validatorVersion: isStr(partial.validatorVersion) ? partial.validatorVersion : INTELLIGENCE_VALIDATOR_VERSION,
    createdAt: isStr(partial.createdAt) ? partial.createdAt : UNKNOWN,
    confidence: isConfidence(partial.confidence) ? partial.confidence ?? null : null,
  };
}

/** Fail-closed structural validation of a Provenance. Pure, deterministic. */
export function validateProvenance(p: unknown): ValidationResult {
  const errors: string[] = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    return ok(["INVALID_PROVENANCE: Provenance must be an object"]);
  }
  const x = p as Partial<Provenance>;
  for (const f of [
    "source",
    "provider",
    "model",
    "modelVersion",
    "promptVersion",
    "irVersion",
    "validatorVersion",
    "createdAt",
  ] as const) {
    if (!isStr(x[f])) errors.push(`INVALID_PROVENANCE: ${f} is required (use "UNKNOWN" if unknown)`);
  }
  if (!isConfidence(x.confidence)) errors.push("INVALID_PROVENANCE: confidence must be 0..1 or null");
  return ok(errors);
}

/** Fail-closed structural validation of an AiResult (model result). */
export function validateAiResult(r: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    return ok(["INVALID_AI_RESULT: AiResult must be an object"]);
  }
  const x = r as Partial<AiResult>;
  if (!isStr(x.requestId)) errors.push("INVALID_AI_RESULT: requestId is required");
  if (!isStr(x.traceId)) errors.push("INVALID_AI_RESULT: traceId is required");
  if (!isStr(x.runId)) errors.push("INVALID_AI_RESULT: runId is required");
  if (!isStr(x.provider)) errors.push("INVALID_AI_RESULT: provider is required");
  if (!isStr(x.model)) errors.push("INVALID_AI_RESULT: model is required");
  if (!x.mode || !AI_RESULT_MODES.includes(x.mode))
    errors.push(`INVALID_AI_RESULT: mode must be one of ${AI_RESULT_MODES.join(",")}`);
  if (!x.status || !AI_RESULT_STATUSES.includes(x.status))
    errors.push(`INVALID_AI_RESULT: status must be one of ${AI_RESULT_STATUSES.join(",")}`);
  if (x.usage !== null && (!x.usage || typeof x.usage !== "object"))
    errors.push("INVALID_AI_RESULT: usage must be an InferenceUsage or null");
  if (x.latencyMs !== null && !(typeof x.latencyMs === "number" && x.latencyMs >= 0))
    errors.push("INVALID_AI_RESULT: latencyMs must be a non-negative number or null");
  if (!isConfidence(x.confidence)) errors.push("INVALID_AI_RESULT: confidence must be 0..1 or null");
  if (!isStringArray(x.warnings)) errors.push("INVALID_AI_RESULT: warnings must be a string[]");
  if (!isSerializable(x.output)) errors.push("INVALID_AI_RESULT: output must be serializable");
  const prov = validateProvenance(x.provenance);
  errors.push(...prov.errors);
  // A REFUSED/ERROR result legitimately has no output: record it as a warning,
  // never a silent failure of the contract.
  if ((x.status === "REFUSED" || x.status === "ERROR") && (x.output === null || x.output === undefined)) {
    warnings.push("AI_RESULT_NO_OUTPUT: status implies no model output");
  }
  return ok(errors, warnings);
}

/** Fail-closed structural validation of a KelyosIr root. Provider-agnostic and
 *  LLM-free: it only checks the envelope is well-formed and serializable. */
export function validateKelyosIr(ir: unknown): ValidationResult {
  const errors: string[] = [];
  if (!ir || typeof ir !== "object" || Array.isArray(ir)) {
    return ok(["INVALID_IR: KelyosIr must be an object"]);
  }
  const x = ir as Partial<KelyosIr>;
  if (!isStr(x.irVersion)) errors.push("INVALID_IR: irVersion is required");
  if (!x.irType || !IR_TYPES.includes(x.irType))
    errors.push(`INVALID_IR: irType must be one of ${IR_TYPES.join(",")}`);
  if (!isStringArray(x.sourceIds)) errors.push("INVALID_IR: sourceIds must be a string[]");
  if (!isStr(x.provider)) errors.push("INVALID_IR: provider is required");
  if (!isStr(x.model)) errors.push("INVALID_IR: model is required");
  if (!isStr(x.createdAt)) errors.push("INVALID_IR: createdAt is required");
  if (!x.validationStatus || !IR_VALIDATION_STATUSES.includes(x.validationStatus))
    errors.push(`INVALID_IR: validationStatus must be one of ${IR_VALIDATION_STATUSES.join(",")}`);
  if (!isConfidence(x.confidence)) errors.push("INVALID_IR: confidence must be 0..1 or null");
  if (!isStrOrNull(x.confidence)) errors.push("INVALID_IR: confidence must be a number or null");
  if (!isSerializable(x.payload)) errors.push("INVALID_IR: payload must be serializable");
  return ok(errors);
}

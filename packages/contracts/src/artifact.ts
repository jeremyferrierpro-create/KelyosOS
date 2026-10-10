// @kelyos/contracts/artifact — FOUNDATION-22 ARTIFACT ENGINE FOUNDATION.
//
// OBJECTIF UNIQUE (§3 mission) : établir le SOCLE CONTRACTUEL, déterministe et
// testable de l'Artifact Engine — SOURCE / IR → ARTIFACT CONTRACT → ADAPTER /
// RENDERER CONTRACT — SANS connexion externe et SANS câblage runtime.
//
// FRONTIÈRE D'AUTORITÉ (§4) : KelyosIr reste la SEULE autorité structurelle.
// L'Artifact Engine n'est JAMAIS une nouvelle source de vérité. Un artifact est
// une REPRÉSENTATION DE SORTIE dérivée d'un IR VALIDÉ ; il ne mute pas l'IR, ne
// décide jamais qu'un élément est valide, ne corrige jamais silencieusement un
// IR invalide. Chemin obligatoire :
//
//   IR validé (validateIr, F17)  →  Artifact specification  →  (futur) Adapter /
//   Renderer  →  Artifact. Et JAMAIS LLM → Figma / Mermaid / HTML / SVG / fs.
//
// CE QUE F22 N'EST PAS (§11/§12/§17/§27) : pas de Figma (aucun token, appel,
// MCP, SDK, fetch), pas de filesystem, pas de réseau, pas d'horloge, pas
// d'aléa, pas de provider IA, PAS de renderer réel, PAS d'adapter externe réel,
// PAS de second Validator, PAS de seconde racine IR. Les types FIGMA/…/JSON ne
// sont que des DISCRIMINANTS DE DESTINATION (§6) ; aucune exécution n'est
// introduite. ArtifactRenderer / ArtifactAdapter ne sont que des INTERFACES
// minimales à signature déterministe, volontairement NON IMPLÉMENTÉES ici.
//
// Déterminisme (§13/§15/§16) : le hash canonique unique F18 (hashContent) lie
// l'artifact à son contenu ; artifactId = `artifact_<hash[0..16]>` dérivé du
// contenu, jamais de Date.now/random/process/machine. Provenance (§8) : UNIQUE
// mécanisme F16 réutilisé ; UNKNOWN conservé ; createdAt absent ⇒ UNKNOWN.

import type { KelyosIr, IrType, Provenance } from "./intelligence.js";
import {
  IR_TYPES,
  UNKNOWN,
  isSerializable,
  makeProvenance,
  validateProvenance,
} from "./intelligence.js";
import { validateIr, type IrIssue } from "./validator.js";
import { hashContent } from "./context.js";

/** Version stamp of the artifact specialization layer (f16.1 base, f17.1
 *  validator, f19.1 document, f20.1 design, f21.1 graph, f22.1 artifact). */
export const ARTIFACT_VALIDATOR_VERSION = "f22.1" as const;

/** Self-reported identity of the local deterministic artifact builder. Used
 *  ONLY to echo into an UNKNOWN provenance field — never a fabricated value. */
export const ARTIFACT_ENGINE_PROVIDER = "kelyos-core" as const;
export const ARTIFACT_ENGINE_MODEL = "artifact-build-v1" as const;

/** Artifact destination/type discriminant (§6). A DECLARATION of a future
 *  output target — NOT a renderer, NOT an adapter, NOT an integration. These
 *  nine strings make ONE artifact contract, not nine engines (§20). If a future
 *  phase introduces another taxonomie, it is additive, never a second root. */
export const ARTIFACT_TYPES = [
  "FIGMA",
  "FIGJAM",
  "MERMAID",
  "PLANTUML",
  "SVG",
  "HTML",
  "CSS",
  "JSON",
  "DOCUMENT",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/** Explicit artifact schema versioning (§5/§6), mirroring the F17 IR policy.
 *  Any other `artifactVersion` is an unknown schema, never validated by
 *  assumption (fail-closed, §9/§22). */
export const SUPPORTED_ARTIFACT_SCHEMA_VERSIONS: readonly string[] = ["1"];

/** IR source types an artifact may legitimately be derived from today (§20):
 *  the three concrete IRs established by F19/F20/F21. `sourceIrType` MUST be a
 *  valid IrType; the demonstration surface is DOCUMENT / DESIGN / GRAPH. The
 *  set is deliberately NOT widened arbitrarily — adding a source is additive. */
export const ARTIFACT_SOURCE_IR_TYPES: readonly IrType[] = ["DOCUMENT", "DESIGN", "GRAPH", "PROJECT"];

/* ----------------------------- error codes ----------------------------- */

/** Structured, machine-readable codes (§18). Tests match on codes, never on
 *  message text. The offending VALUE is never re-interpolated into a message. */
export const ARTIFACT_ERROR_CODES = [
  "ART_NOT_OBJECT",
  "ART_ID_MISSING",
  "ART_ID_INVALID",
  "ART_TYPE_MISSING",
  "ART_TYPE_UNSUPPORTED",
  "ART_VERSION_MISSING",
  "ART_SCHEMA_VERSION_UNSUPPORTED",
  "ART_SOURCE_IR_ID_MISSING",
  "ART_SOURCE_IR_TYPE_MISSING",
  "ART_SOURCE_IR_TYPE_UNSUPPORTED",
  "ART_SOURCE_IR_TYPE_INCOHERENT",
  "ART_SOURCE_IR_ID_INCOHERENT",
  "ART_PAYLOAD_INVALID",
  "ART_PAYLOAD_NOT_SERIALIZABLE",
  "ART_METADATA_INVALID",
  "ART_METADATA_NOT_SERIALIZABLE",
  "ART_PROVENANCE_INVALID",
  "ART_HASH_INVALID",
  "ART_HASH_MISMATCH",
  "ART_NOT_SERIALIZABLE",
  "ART_SOURCE_IR_INVALID",
  "ART_REQUEST_INVALID",
] as const;
export type ArtifactErrorCode = (typeof ARTIFACT_ERROR_CODES)[number];

export type ArtifactIssueCode = ArtifactErrorCode | IrIssue["code"];

/** Issue: { code, path, message } — the SINGLE structured format, identical to
 *  the F17/F19/F20/F21 convention (§18). */
export interface ArtifactIssue {
  code: ArtifactIssueCode;
  path: string;
  message: string;
}

export interface ArtifactValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly ArtifactIssue[];
  validatorVersion: string;
}

/* ------------------------------ contracts ------------------------------ */

/** Serializable, canonical-hashable metadata bag (§5). Only JSON primitives
 *  survive — an object/function/symbol/bigint/undefined value is refused,
 *  never coerced. Key ORDER is irrelevant: hashContent sorts keys (§15). */
export type ArtifactMetadata = Readonly<Record<string, string | number | boolean | null>>;

/** THE central Artifact Contract (§5). Serializable, deterministic, provider-
 *  agnostic, Figma-agnostic, filesystem-agnostic, network-agnostic, clock- and
 *  random-independent. It REFERENCES a single source IR by id+type; it is NOT a
 *  KelyosIr and NOT a second IR root (§4/§20). */
export interface Artifact {
  /** Deterministic, content-derived identity `artifact_<hash[0..16]>` (§16). */
  artifactId: string;
  /** Destination discriminant — a declaration, never an execution (§6). */
  artifactType: ArtifactType;
  /** Explicit artifact schema version (§5). */
  artifactVersion: string;
  /** The IR this artifact was derived from — mandatory traceability (§7/§19). */
  sourceIrId: string;
  sourceIrType: IrType;
  /** The serializable representation carried toward a future renderer. In F22
   *  it is the source IR payload echoed (deep-cloned), never a rendered bytes
   *  string (§12/§17). */
  payload: unknown;
  /** The SINGLE F16 provenance authority, reused — never a second mechanism (§8). */
  provenance: Provenance;
  metadata: ArtifactMetadata;
  /** hashContent over the canonical artifact core — the ONE F18 hash reused;
   *  no second hash authority (§13/§16). */
  contentHash: string;
}

/* --------------------------- request / input --------------------------- */

/** What a caller supplies to build an artifact. The IR is passed AS THE SOURCE
 *  OF TRUTH for identity/type (§7): `sourceIrId`/`sourceIrType` are READ from
 *  the validated IR, never trusted from the request — so an UNKNOWN/absent
 *  source can never be forged into a known one. */
export interface ArtifactBuildRequest {
  /** The candidate source IR. It is validated THROUGH validateIr (F17) before
   *  any artifact is produced; an invalid IR is a hard refusal (§9/§22). */
  ir: unknown;
  artifactType: ArtifactType;
  /** Optional explicit serialized representation. Absent ⇒ the IR payload is
   *  echoed (deep-cloned) as the artifact payload. Never a rendered output. */
  payload?: unknown;
  /** Optional metadata bag (JSON primitives only). */
  metadata?: ArtifactMetadata;
  /** Optional provenance override; absent ⇒ inherited from the IR provenance,
   *  else makeProvenance (all UNKNOWN except validatorVersion). Clock NEVER
   *  called: absent createdAt stays UNKNOWN (§8). */
  provenance?: Provenance;
  /** Caller-provided observation time; absent ⇒ UNKNOWN downstream (§8). */
  createdAt?: string;
}

/* ---------------------------- small helpers ---------------------------- */

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/** Id token: non-empty, no embedded whitespace (same discipline as F17 irId). */
function isIdToken(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}

/** Metadata bag check shared by builder + validator. Values must be JSON
 *  primitives; NaN/Infinity and any object/array/function are refused (§5). */
function metadataProblem(m: unknown): string | null {
  if (!m || typeof m !== "object" || Array.isArray(m)) return "metadata must be a plain object";
  for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
    if (v === null) continue;
    if (typeof v === "string" || typeof v === "boolean") continue;
    if (typeof v === "number" && Number.isFinite(v)) continue;
    return `metadata.${k} must be a finite number, string, boolean or null`;
  }
  return null;
}

/** Canonical object bound into contentHash — constructed IDENTICALLY by the
 *  builder and the validator so the hash never depends on key-presence tricks.
 *  A payload of `undefined` binds as null; metadata defaults to {}. */
function hashableArtifactCore(a: {
  artifactType: unknown;
  artifactVersion: unknown;
  sourceIrId: unknown;
  sourceIrType: unknown;
  payload: unknown;
  metadata: unknown;
}) {
  return {
    artifactType: a.artifactType,
    artifactVersion: a.artifactVersion,
    sourceIrId: a.sourceIrId,
    sourceIrType: a.sourceIrType,
    payload: a.payload === undefined ? null : a.payload,
    metadata: a.metadata ?? {},
  };
}

/* --------------------------- artifact builder -------------------------- */

export type ArtifactBuildResult =
  | { ok: true; artifact: Artifact; issues: readonly [] }
  | { ok: false; artifact: null; issues: readonly ArtifactIssue[] };

/**
 * Validated IR → Artifact specification (§3/§9). This is the SOLE boundary
 * that proves the Artifact Engine never bypasses the Validator:
 *
 *   validateIr(request.ir)      ← F17 single root authority (COMPOSED, §9)
 *        ↓ (ok only)
 *   build artifact contract     ← read sourceIrId/sourceIrType FROM the IR (§7)
 *        ↓
 *   validateArtifactContract()  ← artifact-layer checks, re-binds the hash
 *
 * An invalid IR (or one without a traceable identity) is a structured refusal;
 * nothing is silently repaired, and the source IR is NEVER mutated (the payload
 * is deep-cloned; the result is deep-frozen end-to-end, §14).
 */
export function buildArtifact(request: unknown): ArtifactBuildResult {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return { ok: false, artifact: null, issues: [{ code: "ART_REQUEST_INVALID", path: "request", message: "an ArtifactBuildRequest object is required" }] };
  }
  const req = request as Partial<ArtifactBuildRequest>;
  const issues: ArtifactIssue[] = [];

  // 1. destination discriminant must be a declared, supported type (§6).
  if (!isStr(req.artifactType) || !(ARTIFACT_TYPES as readonly string[]).includes(req.artifactType)) {
    issues.push({ code: "ART_TYPE_UNSUPPORTED", path: "artifactType", message: `artifactType must be one of ${ARTIFACT_TYPES.join(",")}` });
  }

  // 2. the source IR is validated THROUGH the single F17 authority — this is
  //    the mandatory gate: no artifact from an unvalidated/invalid IR (§9).
  const root = validateIr(req.ir);
  if (!root.ok) {
    // Compose the root issues verbatim so the caller sees WHICH invariant the
    // IR violated (identity missing, base structure, version, provenance…).
    for (const i of root.issues) issues.push({ code: i.code, path: i.path, message: i.message });
    issues.push({ code: "ART_SOURCE_IR_INVALID", path: "ir", message: "an artifact can only be produced from an IR that passes validateIr (never a second validator, never a bypass)" });
    return { ok: false, artifact: null, issues };
  }
  if (issues.length > 0) return { ok: false, artifact: null, issues };

  const ir = req.ir as KelyosIr;

  // 3. traceability: source identity/type are READ from the validated IR, so
  //    an UNKNOWN/absent source can never become a known one (§7). validateIr
  //    (requireIdentity) already guarantees a concrete irId token.
  if (!isIdToken(ir.irId)) {
    issues.push({ code: "ART_SOURCE_IR_ID_MISSING", path: "ir.irId", message: "the source IR carries no traceable irId — an orphan artifact is refused" });
    return { ok: false, artifact: null, issues };
  }
  if (!ir.irType || !(IR_TYPES as readonly string[]).includes(ir.irType)) {
    issues.push({ code: "ART_SOURCE_IR_TYPE_UNSUPPORTED", path: "ir.irType", message: `sourceIrType must be a valid IrType, got "${String(ir.irType)}"` });
    return { ok: false, artifact: null, issues };
  }

  // 4. representation payload: explicit if supplied, else echo the IR payload
  //    (deep-cloned — the artifact never aliases the IR, §14).
  const payload = req.payload !== undefined ? req.payload : structuredClone(ir.payload ?? null);
  if (!isSerializable(payload)) {
    issues.push({ code: "ART_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "artifact payload contains a non-deterministic representation" });
  }
  const metadata = req.metadata ?? {};
  const mp = metadataProblem(metadata);
  if (mp) issues.push({ code: "ART_METADATA_INVALID", path: "metadata", message: mp });
  if (!isSerializable(metadata)) {
    issues.push({ code: "ART_METADATA_NOT_SERIALIZABLE", path: "metadata", message: "artifact metadata contains a non-deterministic representation" });
  }
  if (issues.length > 0) return { ok: false, artifact: null, issues };

  // 5. provenance: reuse the SINGLE F16 mechanism. Inherit the IR provenance
  //    when present, else an explicit all-UNKNOWN makeProvenance. createdAt is
  //    NEVER read from a clock — absent stays UNKNOWN (§8).
  const baseProvenance = req.provenance ?? ir.provenance ?? makeProvenance({});
  const provCheck = validateProvenance(baseProvenance);
  if (!provCheck.ok) {
    issues.push({ code: "ART_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${provCheck.errors[0]}` });
    return { ok: false, artifact: null, issues };
  }
  const providedCreatedAt = req.createdAt ?? (isStr(baseProvenance.createdAt) ? baseProvenance.createdAt : UNKNOWN);
  const provenance: Provenance = {
    ...structuredClone(baseProvenance),
    provider: baseProvenance.provider === UNKNOWN ? ARTIFACT_ENGINE_PROVIDER : baseProvenance.provider,
    model: baseProvenance.model === UNKNOWN ? ARTIFACT_ENGINE_MODEL : baseProvenance.model,
    modelVersion: baseProvenance.modelVersion === UNKNOWN ? ARTIFACT_VALIDATOR_VERSION : baseProvenance.modelVersion,
    validatorVersion: ARTIFACT_VALIDATOR_VERSION,
    createdAt: providedCreatedAt,
  };

  // 6. canonical assembly — deterministic content-bound identity, immutable.
  const artifactVersion = "1";
  const sourceIrId = ir.irId as string;
  const sourceIrType = ir.irType;
  const contentHash = hashContent(
    hashableArtifactCore({ artifactType: req.artifactType, artifactVersion, sourceIrId, sourceIrType, payload, metadata }),
  );
  const artifact: Artifact = {
    artifactId: `artifact_${contentHash.slice(0, 16)}`,
    artifactType: req.artifactType as ArtifactType,
    artifactVersion,
    sourceIrId,
    sourceIrType,
    payload: deepFreeze(payload),
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as ArtifactMetadata,
    contentHash,
  };

  // 7. re-validate the produced artifact against its OWN contract — the build
  //    is not trusted by assumption (binding, not trust). Fail-closed.
  const check = validateArtifactContract(artifact, ir);
  if (!check.ok) return { ok: false, artifact: null, issues: check.issues };

  return { ok: true, artifact: deepFreeze(artifact), issues: [] };
}

/* ------------------------------ validation ----------------------------- */

/**
 * Validate an Artifact against the artifact CONTRACT (§5/§9/§18). When a
 * `sourceIr` is supplied it ALSO cross-checks traceability: the artifact must
 * point at exactly that IR's id and type (§7/§19) — a forged or incoherent
 * sourceIrType/sourceIrId is refused. This NEVER replaces validateIr: it is a
 * distinct, narrower layer over the artifact representation only, composing the
 * single root authority when a full boundary check is required (§9).
 */
export function validateArtifact(input: unknown, sourceIr?: unknown): ArtifactValidationResult {
  return validateArtifactContract(input, sourceIr);
}

function validateArtifactContract(input: unknown, sourceIr?: unknown): ArtifactValidationResult {
  const issues: ArtifactIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    issues.push({ code: "ART_NOT_OBJECT", path: "$", message: "an artifact must be a non-null, non-array object" });
    return build(issues);
  }
  const a = input as Partial<Artifact>;

  // identity (§16)
  if (a.artifactId === undefined || a.artifactId === null || a.artifactId === "") {
    issues.push({ code: "ART_ID_MISSING", path: "artifactId", message: "artifactId is required (content-derived, never assumed)" });
  } else if (!isIdToken(a.artifactId)) {
    issues.push({ code: "ART_ID_INVALID", path: "artifactId", message: "artifactId must be a non-empty token without whitespace" });
  }

  // destination discriminant (§6). Read as unknown: the input is untyped, so
  // an empty string is a runtime possibility even though the type forbids it.
  const rawType = a.artifactType as unknown;
  if (rawType === undefined || rawType === null || rawType === "") {
    issues.push({ code: "ART_TYPE_MISSING", path: "artifactType", message: "artifactType is required" });
  } else if (!(ARTIFACT_TYPES as readonly string[]).includes(rawType as string)) {
    issues.push({ code: "ART_TYPE_UNSUPPORTED", path: "artifactType", message: `artifactType must be one of ${ARTIFACT_TYPES.join(",")}` });
  }

  // schema version (§5)
  if (a.artifactVersion === undefined || a.artifactVersion === null || a.artifactVersion === "") {
    issues.push({ code: "ART_VERSION_MISSING", path: "artifactVersion", message: "artifactVersion is required" });
  } else if (!SUPPORTED_ARTIFACT_SCHEMA_VERSIONS.includes(a.artifactVersion)) {
    issues.push({ code: "ART_SCHEMA_VERSION_UNSUPPORTED", path: "artifactVersion", message: `artifact schema version "${String(a.artifactVersion)}" is not in [${SUPPORTED_ARTIFACT_SCHEMA_VERSIONS.join(", ")}]` });
  }

  // source traceability (§7/§19)
  if (!isStr(a.sourceIrId) || !isIdToken(a.sourceIrId)) {
    issues.push({ code: "ART_SOURCE_IR_ID_MISSING", path: "sourceIrId", message: "sourceIrId is required and must be a traceable token (an orphan artifact is refused)" });
  }
  const rawSourceIrType = a.sourceIrType as unknown;
  if (rawSourceIrType === undefined || rawSourceIrType === null || rawSourceIrType === "") {
    issues.push({ code: "ART_SOURCE_IR_TYPE_MISSING", path: "sourceIrType", message: "sourceIrType is required" });
  } else if (!(IR_TYPES as readonly string[]).includes(rawSourceIrType as string)) {
    issues.push({ code: "ART_SOURCE_IR_TYPE_UNSUPPORTED", path: "sourceIrType", message: `sourceIrType must be a valid IrType, got "${String(rawSourceIrType)}"` });
  }

  // payload (§5) — present + serializable
  if (a.payload === undefined) {
    issues.push({ code: "ART_PAYLOAD_INVALID", path: "payload", message: "payload is required (a representation may be null, but never absent)" });
  } else if (!isSerializable(a.payload)) {
    issues.push({ code: "ART_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
  }

  // metadata (§5)
  const mp = metadataProblem(a.metadata);
  if (mp) issues.push({ code: "ART_METADATA_INVALID", path: "metadata", message: mp });
  else if (!isSerializable(a.metadata)) {
    issues.push({ code: "ART_METADATA_NOT_SERIALIZABLE", path: "metadata", message: "metadata contains a non-deterministic representation" });
  }

  // provenance (§8) — reuse the single F16 authority
  if (!a.provenance) {
    issues.push({ code: "ART_PROVENANCE_INVALID", path: "provenance", message: "provenance is REQUIRED (F16 single authority); unknown values stay UNKNOWN" });
  } else {
    const pv = validateProvenance(a.provenance);
    if (!pv.ok) issues.push({ code: "ART_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${pv.errors[0]}` });
  }

  // content hash binding (§13/§16) — recompute, never trust
  if (!isStr(a.contentHash) || !/^[0-9a-f]{64}$/.test(a.contentHash)) {
    issues.push({ code: "ART_HASH_INVALID", path: "contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
  } else {
    try {
      const recomputed = hashContent(
        hashableArtifactCore({
          artifactType: a.artifactType,
          artifactVersion: a.artifactVersion,
          sourceIrId: a.sourceIrId,
          sourceIrType: a.sourceIrType,
          payload: a.payload,
          metadata: a.metadata,
        }),
      );
      if (recomputed !== a.contentHash) {
        issues.push({ code: "ART_HASH_MISMATCH", path: "contentHash", message: "contentHash does not bind the canonical {artifactType, artifactVersion, sourceIrId, sourceIrType, payload, metadata} content" });
      }
    } catch {
      issues.push({ code: "ART_NOT_SERIALIZABLE", path: "$", message: "artifact contains a value that cannot be canonicalized deterministically" });
    }
  }

  // whole-artifact serializability (fail-closed, mirrors F17 root check)
  if (!isSerializable(input)) {
    issues.push({ code: "ART_NOT_SERIALIZABLE", path: "$", message: "the artifact contains a value that cannot survive JSON persistence (undefined/function/symbol/bigint or a cycle)" });
  }

  // traceability cross-check against the ACTUAL source IR when provided (§7/§19):
  // the artifact must point at exactly this IR's identity and type. An
  // incoherent or forged binding is a structured refusal, and an UNKNOWN/absent
  // source id can never be reconciled into a known one.
  if (sourceIr && typeof sourceIr === "object" && !Array.isArray(sourceIr)) {
    const ir = sourceIr as Partial<KelyosIr>;
    if (isIdToken(ir.irId) && a.sourceIrId !== undefined && a.sourceIrId !== ir.irId) {
      issues.push({ code: "ART_SOURCE_IR_ID_INCOHERENT", path: "sourceIrId", message: "sourceIrId does not match the provided source IR identity" });
    }
    if (ir.irType !== undefined && a.sourceIrType !== undefined && a.sourceIrType !== ir.irType) {
      issues.push({ code: "ART_SOURCE_IR_TYPE_INCOHERENT", path: "sourceIrType", message: `sourceIrType "${String(a.sourceIrType)}" contradicts the source IR irType "${String(ir.irType)}"` });
    }
  }

  return build(issues);
}

/* --------------------- renderer / adapter interfaces ------------------- */
/* Declared ONLY as minimal, deterministic CONTRACTS (§12). F22 provides NO    */
/* implementation: no rendering, no bytes, no Figma/Mermaid call, no IO. A     */
/* future phase supplies concrete renderers/adapters BEHIND the Validator.      */

/** A pure, deterministic render request handed to a FUTURE renderer. */
export interface ArtifactRenderRequest {
  readonly artifact: Artifact;
}
/** A pure, deterministic render result a FUTURE renderer would return. */
export interface ArtifactRenderResult {
  readonly ok: boolean;
  /** Rendered content is a plain string in a later phase; NEVER produced here. */
  readonly content: string;
  readonly errors: readonly string[];
}
/** Contract of a deterministic renderer (materialization of an artifact into a
 *  target format). NOT IMPLEMENTED in F22 (§12/§17). */
export interface ArtifactRenderer {
  readonly artifactType: ArtifactType;
  readonly render: (request: ArtifactRenderRequest) => ArtifactRenderResult;
}
/** Contract of an adapter (translation of an artifact toward an external target
 *  — future Figma/FigJam/Mermaid). NOT IMPLEMENTED in F22 (§10/§11/§12). */
export interface ArtifactAdapter {
  readonly artifactType: ArtifactType;
  readonly adapt: (request: ArtifactRenderRequest) => ArtifactRenderResult;
}

/* ------------------------------- builder ------------------------------- */

function build(issues: readonly ArtifactIssue[]): ArtifactValidationResult {
  const okNow = issues.length === 0;
  return Object.freeze({
    ok: okNow,
    errors: issues.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly ArtifactIssue[],
    validatorVersion: ARTIFACT_VALIDATOR_VERSION,
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

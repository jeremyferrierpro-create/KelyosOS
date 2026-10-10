// @kelyos/contracts/renderer — FOUNDATION-23 RENDERER / ADAPTER FOUNDATION.
//
// OBJECTIF UNIQUE (§2 mission) : établir le SOCLE contractuel Renderer/Adapter
// décrivant, de manière déterministe, comment un Artifact VALIDÉ est transformé
// vers une cible, SANS intégration externe réelle :
//
//   VALIDATED ARTIFACT  →  RENDERER CONTRACT  →  RenderedArtifact
//                       →  ADAPTER CONTRACT   →  (futur) External Target
//
// AUTORITÉ (§5) : l'Artifact (F22) reste l'unique autorité de représentation de
// sortie ; `validateIr` (F17) reste l'unique autorité structurelle ; `hashContent`
// (F18) l'unique hash ; `Provenance` (F16) l'unique provenance. F23 n'en crée
// AUCUNE seconde. Un Renderer ne reçoit qu'un Artifact DÉJÀ validé : il compose
// `validateArtifact` (couche artifact F22), jamais il ne remplace `validateIr`,
// et il ne produit aucune validation de cible externe (§14).
//
// FRONTIÈRE (§11/§25) : AUCUN renderer graphique réel, AUCUN adapter externe,
// AUCUN Figma (ni token, ni SDK, ni MCP, ni fetch), AUCUN filesystem, AUCUN
// réseau, AUCUNE horloge, AUCUN aléa, AUCUN provider IA, AUCUN câblage runtime.
// `renderArtifact` est le RENDU CONTRACTUEL DE RÉFÉRENCE : il assemble une
// représentation déterministe (un descripteur sérialisable du contenu), PAS des
// octets Mermaid/SVG/HTML/CSS/Figma. La matérialisation réelle vers une cible
// est explicitement BLOCKED / NOT_PROVEN (phase future).
//
// `targetType` réutilise le VOCABULAIRE `ARTIFACT_TYPES` (F22) : un seul
// discriminant, pas une seconde taxonomie (§12/§13). Les contrats Renderer et
// Adapter sont volontairement SÉPARÉS (§3.3) et tous deux de simples contrats
// (l'Adapter n'a AUCUNE implémentation en F23, §10).

import type { Artifact, ArtifactMetadata, ArtifactType } from "./artifact.js";
import { ARTIFACT_TYPES, validateArtifact } from "./artifact.js";
import type { IrType, Provenance } from "./intelligence.js";
import {
  IR_TYPES,
  UNKNOWN,
  isSerializable,
  validateProvenance,
} from "./intelligence.js";
import { hashContent } from "./context.js";

/** Version stamp of the renderer specialization layer (…f22.1 artifact,
 *  f23.1 renderer). Proofs record WHICH layer decided. */
export const RENDERED_VALIDATOR_VERSION = "f23.1" as const;

/** Self-reported identity of the local deterministic CONTRACT renderer. Used
 *  only as the default rendererId/rendererVersion — never a fabricated value
 *  and never a provider/model invocation (§15). */
export const RENDERER_ENGINE_ID = "kelyos-contract-renderer" as const;
export const RENDERER_ENGINE_VERSION = RENDERED_VALIDATOR_VERSION;

/** The RenderedArtifact schema version the contract imposes. Any other value
 *  is an unknown schema, never validated by assumption (fail-closed, §23-33). */
export const SUPPORTED_RENDERED_SCHEMA_VERSIONS: readonly string[] = ["1"];

/* ----------------------------- error codes ----------------------------- */

/** Structured, machine-readable codes (§14/§18). Tests match on codes, never on
 *  message text. Offending VALUES are never re-interpolated into messages. */
export const RENDERED_ERROR_CODES = [
  "RENDERED_NOT_OBJECT",
  "RENDERED_ID_MISSING",
  "RENDERED_ID_INVALID",
  "RENDERED_VERSION_MISSING",
  "RENDERED_SCHEMA_VERSION_UNSUPPORTED",
  "RENDER_ARTIFACT_ID_MISSING",
  "RENDER_ARTIFACT_ID_INVALID",
  "RENDER_SOURCE_IR_ID_MISSING",
  "RENDER_SOURCE_IR_TYPE_INVALID",
  "RENDER_TARGET_TYPE_MISSING",
  "RENDER_TARGET_TYPE_UNSUPPORTED",
  "RENDER_TARGET_VERSION_MISSING",
  "RENDER_RENDERER_ID_MISSING",
  "RENDER_RENDERER_VERSION_MISSING",
  "RENDER_PAYLOAD_INVALID",
  "RENDER_PAYLOAD_NOT_SERIALIZABLE",
  "RENDER_METADATA_INVALID",
  "RENDER_PROVENANCE_INVALID",
  "RENDER_HASH_INVALID",
  "RENDER_HASH_MISMATCH",
  "RENDER_NOT_SERIALIZABLE",
  "RENDER_SOURCE_ARTIFACT_INVALID",
  "RENDER_OPTIONS_INVALID",
] as const;
export type RenderedErrorCode = (typeof RENDERED_ERROR_CODES)[number];

export type RenderedIssueCode = RenderedErrorCode;

/** Issue: { code, path, message } — the SINGLE structured format, identical to
 *  the F17/F19/F20/F21/F22 convention (§18). */
export interface RenderedIssue {
  code: RenderedIssueCode;
  path: string;
  message: string;
}

export interface RenderedValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly RenderedIssue[];
  validatorVersion: string;
}

/* ------------------------------ contracts ------------------------------ */

/** THE unique Rendered Artifact contract (§7). Serializable, deterministic,
 *  traceable (RenderedArtifact → Artifact → IR), immutable, provider/network/
 *  Figma/filesystem/clock/random-independent. It REFERENCES exactly one validated
 *  Artifact; it is NOT an Artifact, NOT a KelyosIr and NOT a second authority. */
export interface RenderedArtifact {
  /** Content-derived identity `rendered_<hash[0..16]>` (never Date/random, §16-F22 lineage). */
  renderedArtifactId: string;
  /** Rendered schema version the contract imposes ("1"). */
  renderedArtifactVersion: string;
  /** The artifact this representation was rendered FROM (preserved, §6). */
  artifactId: string;
  /** Source-IR identity PRESERVED from the artifact (never recomputed, §6). */
  sourceIrId: string;
  sourceIrType: IrType;
  /** Target discriminant — a declaration, reused from ARTIFACT_TYPES (§12). */
  targetType: ArtifactType;
  /** Caller-declared version of the target the representation is shaped for. */
  targetVersion: string;
  /** Identity + version of the renderer contract that produced this (§6/§13). */
  rendererId: string;
  rendererVersion: string;
  /** Deterministic target representation (a serializable descriptor of the
   *  artifact content) — NEVER rendered markup/bytes (§11/§25). */
  payload: unknown;
  /** The SINGLE F16 provenance authority, CONSERVED from the artifact (§8/§12). */
  provenance: Provenance;
  /** Rendering metadata (JSON primitives only). */
  metadata: ArtifactMetadata;
  /** hashContent over the canonical rendered core — the ONE F18 hash reused;
   *  no second hash authority (§5/§8). */
  contentHash: string;
}

/* ------------------------- renderer contract (§6) ----------------------- */

export interface RenderArtifactOptions {
  /** Destination discriminant; defaults to the artifact's own artifactType. */
  targetType?: ArtifactType;
  /** Target schema version the caller is shaping for; absent => UNKNOWN. */
  targetVersion?: string;
  /** Renderer identity; absent => the contract renderer self-identity. */
  rendererId?: string;
  /** Renderer version; absent => RENDERER_ENGINE_VERSION. */
  rendererVersion?: string;
  /** Explicit representation payload; absent => the artifact payload is echoed
   *  (deep-cloned). Never a rendered format (§11). */
  payload?: unknown;
  /** Rendering metadata bag (JSON primitives only). */
  metadata?: ArtifactMetadata;
}

export type RenderArtifactResult =
  | { ok: true; rendered: RenderedArtifact; issues: readonly [] }
  | { ok: false; rendered: null; issues: readonly RenderedIssue[] };

/** The Renderer CONTRACT (§6). Transforms a VALIDATED Artifact into a
 *  RenderedArtifact. It is NOT a validator (it only composes the artifact-layer
 *  `validateArtifact`) and it performs NO IO. */
export interface ArtifactRendererContract {
  readonly rendererId: string;
  readonly rendererVersion: string;
  readonly targetType: ArtifactType;
  readonly render: (artifact: unknown) => RenderArtifactResult;
}

/* ------------------------- adapter contract (§10) ----------------------- */

/** A PURE, deterministic target-binding descriptor. It records WHICH adapter
 *  targets WHICH RenderedArtifact — it is NOT an external action: no fetch, no
 *  token, no upload, no filesystem, no Figma call (§10/§11/§25). */
export interface TargetBindingDescriptor {
  readonly bindingId: string;
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly targetType: ArtifactType;
  readonly renderedArtifactId: string;
  readonly artifactId: string;
  readonly sourceIrId: string;
  readonly contentHash: string;
}

export type AdapterBindResult =
  | { ok: true; binding: TargetBindingDescriptor; issues: readonly [] }
  | { ok: false; binding: null; issues: readonly RenderedIssue[] };

/** The Adapter CONTRACT (§10) — the frontier between a KelyOS representation
 *  and an external target. F23 provides the CONTRACT ONLY: NO concrete Figma /
 *  FigJam / Mermaid / SVG / HTML adapter is implemented (§3.2/§10/§25). */
export interface ArtifactAdapterContract {
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly targetType: ArtifactType;
  readonly adapt: (rendered: unknown) => AdapterBindResult;
}

/* ---------------------------- small helpers ---------------------------- */

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function isIdToken(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}

/** Metadata bag check (shared shape with F22): JSON primitives only; NaN/
 *  Infinity/object/array/function are refused, never coerced. */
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

/** Canonical object bound into contentHash — constructed IDENTICALLY by the
 *  renderer and the validator so the hash never depends on key-presence tricks.
 *  Mirrors the F22 convention: provenance is deliberately EXCLUDED. */
function hashableRenderedCore(a: {
  artifactId: unknown;
  sourceIrId: unknown;
  sourceIrType: unknown;
  targetType: unknown;
  targetVersion: unknown;
  rendererId: unknown;
  rendererVersion: unknown;
  payload: unknown;
  metadata: unknown;
}) {
  return {
    artifactId: a.artifactId,
    sourceIrId: a.sourceIrId,
    sourceIrType: a.sourceIrType,
    targetType: a.targetType,
    targetVersion: a.targetVersion,
    rendererId: a.rendererId,
    rendererVersion: a.rendererVersion,
    payload: a.payload === undefined ? null : a.payload,
    metadata: a.metadata ?? {},
  };
}

/* ------------------------------ renderer ------------------------------- */

/**
 * The deterministic CONTRACT renderer (§2/§6). It is the reference realisation
 * of `ArtifactRendererContract` — it assembles an immutable, content-bound
 * RenderedArtifact from a VALIDATED Artifact. It:
 *   1. refuses an invalid Artifact (composes `validateArtifact`, the F22
 *      artifact-layer gate — NEVER a re-declared validateIr, §5/§14);
 *   2. PRESERVES artifactId / sourceIrId / sourceIrType from the artifact (§6);
 *   3. CONSERVES the artifact provenance deep-cloned (never mutates it) (§8);
 *   4. NEVER mutates the input (payload deep-cloned; output deep-frozen) (§9);
 *   5. binds a canonical `contentHash` (single F18 hash) and derives
 *      `rendered_<hash[0..16]>` — no clock, no random, no timestamp (§14-F23).
 * It produces a deterministic target REPRESENTATION, not rendered bytes (§11).
 */
export function renderArtifact(artifact: unknown, options: RenderArtifactOptions = {}): RenderArtifactResult {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return { ok: false, rendered: null, issues: [{ code: "RENDER_OPTIONS_INVALID", path: "options", message: "render options must be an object" }] };
  }

  // 1. the renderer accepts ONLY a validated artifact (artifact-layer gate).
  const gate = validateArtifact(artifact);
  if (!gate.ok) {
    const issues: RenderedIssue[] = gate.issues.map((i) => ({ code: "RENDER_SOURCE_ARTIFACT_INVALID" as const, path: String(i.path), message: `source artifact rejected by validateArtifact: ${String(i.code)}` }));
    return { ok: false, rendered: null, issues };
  }
  const a = artifact as Artifact;

  const issues: RenderedIssue[] = [];

  // 2. explicit target discriminant (§12): reused ARTIFACT_TYPES vocabulary.
  const targetType = options.targetType ?? a.artifactType;
  if (!isStr(targetType) || !(ARTIFACT_TYPES as readonly string[]).includes(targetType)) {
    issues.push({ code: "RENDER_TARGET_TYPE_UNSUPPORTED", path: "targetType", message: `targetType must be one of ${ARTIFACT_TYPES.join(",")}` });
  }

  // 3. deterministic representation payload: explicit if supplied, else echo the
  //    artifact payload DEEP-CLONED (never an alias; never rendered bytes, §9/§11).
  const payload = options.payload !== undefined ? options.payload : structuredClone(a.payload ?? null);
  if (!isSerializable(payload)) {
    issues.push({ code: "RENDER_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "rendered payload contains a non-deterministic representation" });
  }

  // 4. metadata (JSON primitives only).
  const metadata = options.metadata ?? {};
  const mp = metadataProblem(metadata);
  if (mp) issues.push({ code: "RENDER_METADATA_INVALID", path: "metadata", message: mp });

  if (issues.length > 0) return { ok: false, rendered: null, issues };

  // 5. CONSERVE provenance: deep-clone the artifact provenance verbatim. The
  //    clock is NEVER consulted; createdAt is whatever the artifact carried
  //    (already UNKNOWN when absent) — never a fabricated timestamp (§8/§14-F23).
  const provenance = structuredClone(a.provenance);

  const targetVersion = isStr(options.targetVersion) ? (options.targetVersion as string) : UNKNOWN;
  const rendererId = isStr(options.rendererId) ? (options.rendererId as string) : RENDERER_ENGINE_ID;
  const rendererVersion = isStr(options.rendererVersion) ? (options.rendererVersion as string) : RENDERER_ENGINE_VERSION;
  const renderedArtifactVersion = "1";

  // 6. canonical, content-bound, immutable assembly.
  const contentHash = hashContent(
    hashableRenderedCore({ artifactId: a.artifactId, sourceIrId: a.sourceIrId, sourceIrType: a.sourceIrType, targetType, targetVersion, rendererId, rendererVersion, payload, metadata }),
  );
  const rendered: RenderedArtifact = {
    renderedArtifactId: `rendered_${contentHash.slice(0, 16)}`,
    renderedArtifactVersion,
    artifactId: a.artifactId,
    sourceIrId: a.sourceIrId,
    sourceIrType: a.sourceIrType,
    targetType: targetType as ArtifactType,
    targetVersion,
    rendererId,
    rendererVersion,
    payload: deepFreeze(payload),
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as ArtifactMetadata,
    contentHash,
  };

  // 7. binding, not trust: re-validate the produced rendered artifact.
  const check = validateRenderedArtifact(rendered);
  if (!check.ok) return { ok: false, rendered: null, issues: check.issues };

  return { ok: true, rendered: deepFreeze(rendered), issues: [] };
}

/** A factory for the reference `ArtifactRendererContract` instance (§6). Pure,
 *  deterministic, side-effect-free — it selects a target, it does NOT render to
 *  any external format (§11/§25). */
export function makeReferenceRenderer(targetType: ArtifactType, identity: { rendererId?: string; rendererVersion?: string } = {}): ArtifactRendererContract {
  const rendererId = identity.rendererId ?? RENDERER_ENGINE_ID;
  const rendererVersion = identity.rendererVersion ?? RENDERER_ENGINE_VERSION;
  return Object.freeze({
    rendererId,
    rendererVersion,
    targetType,
    render: (artifact: unknown): RenderArtifactResult => renderArtifact(artifact, { targetType, rendererId, rendererVersion }),
  });
}

/* ------------------------------ validation ----------------------------- */

/**
 * Validate a RenderedArtifact against its CONTRACT (§7/§14). This is the
 * RENDERER-OUTPUT validation layer — DISTINCT from IR validation (validateIr),
 * Artifact validation (validateArtifact) and External-target validation (never
 * performed here, §14). It never re-declares those authorities.
 */
export function validateRenderedArtifact(input: unknown): RenderedValidationResult {
  const issues: RenderedIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    issues.push({ code: "RENDERED_NOT_OBJECT", path: "$", message: "a rendered artifact must be a non-null, non-array object" });
    return build(issues);
  }
  const r = input as Partial<RenderedArtifact>;

  if (r.renderedArtifactId === undefined || r.renderedArtifactId === null || r.renderedArtifactId === "") {
    issues.push({ code: "RENDERED_ID_MISSING", path: "renderedArtifactId", message: "renderedArtifactId is required (content-derived, never assumed)" });
  } else if (!isIdToken(r.renderedArtifactId)) {
    issues.push({ code: "RENDERED_ID_INVALID", path: "renderedArtifactId", message: "renderedArtifactId must be a non-empty token without whitespace" });
  }

  const rawVersion = r.renderedArtifactVersion as unknown;
  if (rawVersion === undefined || rawVersion === null || rawVersion === "") {
    issues.push({ code: "RENDERED_VERSION_MISSING", path: "renderedArtifactVersion", message: "renderedArtifactVersion is required" });
  } else if (!SUPPORTED_RENDERED_SCHEMA_VERSIONS.includes(rawVersion as string)) {
    issues.push({ code: "RENDERED_SCHEMA_VERSION_UNSUPPORTED", path: "renderedArtifactVersion", message: `rendered schema version "${String(rawVersion)}" is not in [${SUPPORTED_RENDERED_SCHEMA_VERSIONS.join(", ")}]` });
  }

  if (!isIdToken(r.artifactId)) {
    issues.push({ code: "RENDER_ARTIFACT_ID_MISSING", path: "artifactId", message: "artifactId is required and must be a traceable token" });
  }
  if (!isStr(r.sourceIrId) || !isIdToken(r.sourceIrId)) {
    issues.push({ code: "RENDER_SOURCE_IR_ID_MISSING", path: "sourceIrId", message: "sourceIrId is required (RenderedArtifact must trace to an IR, §7/§30)" });
  }
  const rawSourceIrType = r.sourceIrType as unknown;
  if (rawSourceIrType === undefined || rawSourceIrType === null || !(IR_TYPES as readonly string[]).includes(rawSourceIrType as string)) {
    issues.push({ code: "RENDER_SOURCE_IR_TYPE_INVALID", path: "sourceIrType", message: `sourceIrType must be a valid IrType, got "${String(rawSourceIrType)}"` });
  }

  const rawTarget = r.targetType as unknown;
  if (rawTarget === undefined || rawTarget === null || rawTarget === "") {
    issues.push({ code: "RENDER_TARGET_TYPE_MISSING", path: "targetType", message: "targetType is required" });
  } else if (!(ARTIFACT_TYPES as readonly string[]).includes(rawTarget as string)) {
    issues.push({ code: "RENDER_TARGET_TYPE_UNSUPPORTED", path: "targetType", message: `targetType must be one of ${ARTIFACT_TYPES.join(",")}` });
  }

  if (!isStr(r.targetVersion)) issues.push({ code: "RENDER_TARGET_VERSION_MISSING", path: "targetVersion", message: "targetVersion is required (UNKNOWN is a valid declared value, absence is not)" });
  if (!isStr(r.rendererId)) issues.push({ code: "RENDER_RENDERER_ID_MISSING", path: "rendererId", message: "rendererId is required" });
  if (!isStr(r.rendererVersion)) issues.push({ code: "RENDER_RENDERER_VERSION_MISSING", path: "rendererVersion", message: "rendererVersion is required" });

  if (r.payload === undefined) {
    issues.push({ code: "RENDER_PAYLOAD_INVALID", path: "payload", message: "payload is required (a representation may be null, never absent)" });
  } else if (!isSerializable(r.payload)) {
    issues.push({ code: "RENDER_PAYLOAD_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
  }

  const mp = metadataProblem(r.metadata);
  if (mp) issues.push({ code: "RENDER_METADATA_INVALID", path: "metadata", message: mp });

  if (!r.provenance) {
    issues.push({ code: "RENDER_PROVENANCE_INVALID", path: "provenance", message: "provenance is REQUIRED and conserved from the artifact (F16 single authority)" });
  } else {
    const pv = validateProvenance(r.provenance);
    if (!pv.ok) issues.push({ code: "RENDER_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${pv.errors[0]}` });
  }

  if (!isStr(r.contentHash) || !/^[0-9a-f]{64}$/.test(r.contentHash)) {
    issues.push({ code: "RENDER_HASH_INVALID", path: "contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
  } else {
    try {
      const recomputed = hashContent(
        hashableRenderedCore({
          artifactId: r.artifactId,
          sourceIrId: r.sourceIrId,
          sourceIrType: r.sourceIrType,
          targetType: r.targetType,
          targetVersion: r.targetVersion,
          rendererId: r.rendererId,
          rendererVersion: r.rendererVersion,
          payload: r.payload,
          metadata: r.metadata,
        }),
      );
      if (recomputed !== r.contentHash) {
        issues.push({ code: "RENDER_HASH_MISMATCH", path: "contentHash", message: "contentHash does not bind the canonical rendered content" });
      }
    } catch {
      issues.push({ code: "RENDER_NOT_SERIALIZABLE", path: "$", message: "rendered artifact contains a value that cannot be canonicalized deterministically" });
    }
  }

  if (!isSerializable(input)) {
    issues.push({ code: "RENDER_NOT_SERIALIZABLE", path: "$", message: "the rendered artifact contains a value that cannot survive JSON persistence (undefined/function/symbol/bigint or a cycle)" });
  }

  return build(issues);
}

/* --------------------------- adapter binding --------------------------- */

/**
 * A PURE, deterministic target-binding descriptor (§10/§31). It records the
 * RenderedArtifact → Adapter → Target traceability contract. It performs NO
 * external action: no `adapt`, no fetch, no token, no upload, no filesystem,
 * no Figma. An `ArtifactAdapterContract` (a later phase) would consume a
 * RenderedArtifact and USE this binding; producing the binding here is NOT an
 * adapter implementation, only the deterministic front-door of its contract.
 */
export function describeTargetBinding(rendered: unknown, identity: { adapterId?: string; adapterVersion?: string } = {}): AdapterBindResult {
  const check = validateRenderedArtifact(rendered);
  if (!check.ok) {
    return { ok: false, binding: null, issues: check.issues };
  }
  const r = rendered as RenderedArtifact;
  const adapterId = isStr(identity.adapterId) ? (identity.adapterId as string) : UNKNOWN;
  const adapterVersion = isStr(identity.adapterVersion) ? (identity.adapterVersion as string) : UNKNOWN;
  const contentHash = hashContent({ adapterId, adapterVersion, targetType: r.targetType, renderedArtifactId: r.renderedArtifactId, artifactId: r.artifactId, sourceIrId: r.sourceIrId });
  const binding: TargetBindingDescriptor = Object.freeze({
    bindingId: `binding_${contentHash.slice(0, 16)}`,
    adapterId,
    adapterVersion,
    targetType: r.targetType,
    renderedArtifactId: r.renderedArtifactId,
    artifactId: r.artifactId,
    sourceIrId: r.sourceIrId,
    contentHash,
  });
  return { ok: true, binding, issues: [] };
}

/* ------------------------------- builder ------------------------------- */

function build(issues: readonly RenderedIssue[]): RenderedValidationResult {
  return Object.freeze({
    ok: issues.length === 0,
    errors: issues.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly RenderedIssue[],
    validatorVersion: RENDERED_VALIDATOR_VERSION,
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

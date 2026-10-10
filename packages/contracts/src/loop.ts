// @kelyos/contracts/loop — FOUNDATION-26 FULL DEVELOPMENT LOOP COMPOSITION.
//
// THE SINGLE OBJECTIVE (§3): prove that the FOUNDATION contracts built from F16
// to F25 COMPOSE into one coherent, governed, traceable, validated, deterministic
// development chain — WITHOUT creating any parallel authority and WITHOUT
// falsifying which external capability actually ran.
//
//   SOURCE / INPUT
//     -> CONTEXT      (buildContextSnapshot  F18 — reused, never re-declared)
//     -> AI REQUEST   (correlated, never re-validated here)
//     -> AI RESULT    (validateAiResult       F16 — reused)
//     -> SPECIALIZED IR (validateIr           F17 — the ONE IR validation root)
//     -> ARTIFACT     (buildArtifact          F22 — the ONE artifact authority)
//     -> RENDERED     (renderArtifact         F23 — the ONE rendered contract)
//     -> OBSERVATION / PROOF (loop-local envelope, no parallel proof engine)
//
// THIS IS A COMPOSITOR, NOT AN EXECUTOR (§7). It assembles and validates the
// existing contracts in order and fail-closed; it runs NO model, NO gateway, NO
// renderer, NO Figma, NO provider, NO filesystem, NO network, NO clock, NO
// randomness. Every stage that would require real external infrastructure is
// reported honestly as CONTRACT_EXECUTED, never as REAL_EXTERNAL_EXECUTION, and
// `realInferenceProven` is a compile-time literal `false`. A fixture is never a
// proof (§8): the loop can only ever claim the CONTRACT level.
//
// NO PARALLEL AUTHORITY (§22): it reuses validateIr / validateArtifact /
// validateRenderedArtifact / validateAiResult / buildContextSnapshot /
// buildArtifact / renderArtifact / hashContent / the single F16 Provenance and
// the existing tenantId convention. It re-declares NONE of them, defines no
// second IR root, no second Governor/Gateway/Validator/Context/Artifact, no new
// BusinessIR, and no runtime. STOP and CANCEL are loop CONTROL OUTCOMES aligned
// to the existing STEP/observational vocabulary (index.ts), never a step state
// and never a CANCELLED conversion.

import { buildContextSnapshot, hashContent, type ContextBuildInput } from "./context.js";
import { validateAiResult, UNKNOWN, type Provenance } from "./intelligence.js";
import { validateIr } from "./validator.js";
import { buildArtifact, validateArtifact, ARTIFACT_TYPES, type Artifact, type ArtifactType } from "./artifact.js";
import { renderArtifact, validateRenderedArtifact, type RenderedArtifact, type RenderArtifactOptions } from "./renderer.js";

/* ------------------------------- constants ------------------------------- */

/** Which loop-composition validator accepted a result. Stable string (§14). */
export const LOOP_VALIDATOR_VERSION = "f26.1" as const;

/** Inert self-identity of the local compositor. NEVER a provider/model — it is
 *  only echoed so a proof records WHICH compositor assembled the chain. */
export const LOOP_ENGINE_ID = "kelyos-contract-loop" as const;

export const LOOP_SCHEMA_VERSION = "1" as const;
export const SUPPORTED_LOOP_SCHEMA_VERSIONS: readonly string[] = ["1"];

/** The ordered composition stages (a chain, NOT a workflow engine). */
export const LOOP_STAGES = [
  "INPUT",
  "CONTEXT",
  "AI_REQUEST",
  "AI_RESULT",
  "IR",
  "ARTIFACT",
  "RENDERED",
  "OBSERVATION",
  "PROOF",
] as const;
export type LoopStage = (typeof LOOP_STAGES)[number];

/** Per-stage outcome. NOT_PROVIDED is honest absence (never a fabricated run);
 *  SKIPPED marks a stage the loop aborted before reaching (CANCEL); REFUSED is
 *  a fail-closed rejection that halts all downstream progression. */
export const LOOP_STAGE_STATUS = ["EXECUTED", "NOT_PROVIDED", "REFUSED", "SKIPPED"] as const;
export type LoopStageStatus = (typeof LOOP_STAGE_STATUS)[number];

/** Loop control outcomes. STOP = the chain ran to its bounded end normally;
 *  CANCEL = the caller aborted before composition. They are DISTINCT (§15). */
export const LOOP_CONTROL_ACTIONS = ["STOP", "CANCEL"] as const;
export type LoopControlAction = (typeof LOOP_CONTROL_ACTIONS)[number];

/** Whether the loop merely COMPOSED contracts or actually DROVE real external
 *  infrastructure. F26 can ONLY ever emit CONTRACT_EXECUTED — REAL_EXTERNAL_
 *  EXECUTION exists in the vocabulary so a future governed phase could set it
 *  after a real measurement, but NOTHING in this file can (§31/§32). */
export const LOOP_EXECUTION_NATURES = ["CONTRACT_EXECUTED", "REAL_EXTERNAL_EXECUTION"] as const;
export type LoopExecutionNature = (typeof LOOP_EXECUTION_NATURES)[number];

/** Structured, machine-readable issue codes (§14). Tests match on codes. */
export const LOOP_ERROR_CODES = [
  "LOOP_INPUT_INVALID",
  "LOOP_CORRELATION_MISSING",
  "LOOP_TENANT_MISSING",
  "LOOP_TARGET_TYPE_UNSUPPORTED",
  "LOOP_CONTROL_INVALID",
  "LOOP_CONTEXT_INVALID",
  "LOOP_TENANT_MISMATCH",
  "LOOP_AI_REQUEST_MISMATCH",
  "LOOP_AI_RESULT_INVALID",
  "LOOP_IR_INVALID",
  "LOOP_ARTIFACT_INVALID",
  "LOOP_ARTIFACT_TRACE_INCOHERENT",
  "LOOP_RENDERED_INVALID",
  "LOOP_NOT_SERIALIZABLE",
] as const;
export type LoopErrorCode = (typeof LOOP_ERROR_CODES)[number];

/** One structured finding — the SAME { code, path, message } shape used by the
 *  F17/F19/F20/F21/F22/F23/F24/F25 layers (§14). */
export interface LoopIssue {
  code: LoopErrorCode;
  path: string;
  message: string;
}

/* -------------------------------- contracts ------------------------------ */

/** The minimal input a Development Loop composes. Every field is either a
 *  correlation token the caller already carries or a contract the loop hands to
 *  the reused authority — the loop never invents any of them. */
export interface DevelopmentLoopInput {
  requestId: string;
  tenantId: string;
  runId: string;
  traceId: string;
  /** Optional knowledge selection; when present a snapshot is built THROUGH the
   *  single F18 builder. Absent => the CONTEXT stage is honestly NOT_PROVIDED. */
  context?: ContextBuildInput;
  /** Optional already-governed AI request; the loop only CORRELATES it (tenant,
   *  requestId) — it never re-validates or re-admits it. */
  aiRequest?: unknown;
  /** Optional model result; validated THROUGH validateAiResult (F16). A present
   *  result is NEVER treated as real inference — nature stays CONTRACT_EXECUTED
   *  and realInferenceProven stays false (§8/§12). */
  aiResult?: unknown;
  /** REQUIRED candidate specialized IR (DOCUMENT | DESIGN | GRAPH | ...). */
  ir: unknown;
  /** REQUIRED destination discriminant (reuses the F22 ARTIFACT_TYPES only). */
  artifactType: ArtifactType;
  /** Optional render options forwarded to the single F23 renderer. */
  render?: RenderArtifactOptions;
  /** STOP (default) runs the chain; CANCEL aborts composition (§15). */
  control?: LoopControlAction;
}

/** One recorded stage of the chain. `id` is the REAL identifier that level
 *  carries when it exists (snapshotId / irId / artifactId / renderedArtifactId);
 *  null when the level produces none. `provenance` is the conserved F16
 *  provenance when available (§17). */
export interface LoopStageRecord {
  stage: LoopStage;
  status: LoopStageStatus;
  id: string | null;
  contentHash: string | null;
  provenance: Provenance | null;
  issues: readonly LoopIssue[];
}

export interface DevelopmentLoopResult {
  ok: boolean;
  loopId: string;
  schemaVersion: string;
  validatorVersion: string;
  control: LoopControlAction;
  nature: LoopExecutionNature;
  /** Compile-time literal false: the loop NEVER proves a real inference (§8). */
  realInferenceProven: false;
  /** Every real-external capability is a compile-time literal false — the loop
   *  makes NO claim to have driven provider/Figma/STT/TTS/Vision/FS/net (§27). */
  external: {
    readonly provider: false;
    readonly figma: false;
    readonly stt: false;
    readonly tts: false;
    readonly vision: false;
    readonly filesystem: false;
    readonly network: false;
  };
  tenantId: string;
  correlation: {
    requestId: string;
    runId: string;
    traceId: string;
    snapshotId: string | null;
  };
  stages: readonly LoopStageRecord[];
  /** The reconstructable identity chain, in order, ids that actually exist (§17). */
  trace: readonly string[];
  artifact: Artifact | null;
  rendered: RenderedArtifact | null;
  issues: readonly LoopIssue[];
}

export type DevelopmentLoopResultShape =
  | (DevelopmentLoopResult & { ok: true })
  | (DevelopmentLoopResult & { ok: false });

/* --------------------------------- helpers ------------------------------- */

function isToken(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}
function isNonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object") {
    for (const child of Object.values(v as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(v);
  }
  return v;
}

const EXTERNAL_NEVER: DevelopmentLoopResult["external"] = Object.freeze({
  provider: false,
  figma: false,
  stt: false,
  tts: false,
  vision: false,
  filesystem: false,
  network: false,
});

function stage(
  s: LoopStage,
  status: LoopStageStatus,
  over: Partial<LoopStageRecord> = {},
): LoopStageRecord {
  return {
    stage: s,
    status,
    id: over.id ?? null,
    contentHash: over.contentHash ?? null,
    provenance: over.provenance ?? null,
    issues: over.issues ?? [],
  };
}

/** Deterministic loop identity bound to the assembled chain, never a clock or a
 *  random value (§16). The `core` excludes nothing non-deterministic. */
function deriveLoopId(core: unknown): string {
  return `loop_${hashContent(core).slice(0, 16)}`;
}

function assemble(
  base: Omit<DevelopmentLoopResult, "loopId" | "ok">,
  ok: boolean,
): DevelopmentLoopResultShape {
  const loopCore = {
    schemaVersion: base.schemaVersion,
    validatorVersion: base.validatorVersion,
    control: base.control,
    nature: base.nature,
    tenantId: base.tenantId,
    correlation: base.correlation,
    trace: base.trace,
    stages: base.stages.map((s) => ({ stage: s.stage, status: s.status, id: s.id, contentHash: s.contentHash })),
  };
  const result: DevelopmentLoopResult = { ...base, loopId: deriveLoopId(loopCore), ok };
  return deepFreeze(structuredClone(result)) as DevelopmentLoopResultShape;
}

/* ------------------------------- the loop -------------------------------- */

/**
 * THE Development Loop compositor (§3/§6/§7). Pure, deterministic, idempotent,
 * fail-closed. It COMPOSES the existing authorities in the canonical order and
 * never replaces them. Same input + same contract versions => byte-identical
 * result (§16). It mutates nothing: every contract it forwards is cloned inside
 * the reused authorities, and the returned envelope is deep-frozen (§16).
 *
 * @param input a DevelopmentLoopInput-shaped candidate (validated fail-closed).
 */
export function runDevelopmentLoop(input: unknown): DevelopmentLoopResultShape {
  const issues: LoopIssue[] = [];

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failEnvelope(input, [{ code: "LOOP_INPUT_INVALID", path: "input", message: "a DevelopmentLoopInput object is required" }]);
  }
  const req = input as Partial<DevelopmentLoopInput>;

  // 1. control discriminant (default STOP) ----------------------------------
  const control: LoopControlAction = req.control ?? "STOP";
  if (!LOOP_CONTROL_ACTIONS.includes(control)) {
    return failEnvelope(req, [{ code: "LOOP_CONTROL_INVALID", path: "control", message: `control must be one of ${LOOP_CONTROL_ACTIONS.join(",")}` }]);
  }

  // 2. correlation tokens are mandatory and never invented ------------------
  for (const f of ["requestId", "runId", "traceId"] as const) {
    if (!isToken(req[f])) issues.push({ code: "LOOP_CORRELATION_MISSING", path: f, message: `${f} must be a non-empty token without whitespace` });
  }
  if (!isNonEmpty(req.tenantId)) issues.push({ code: "LOOP_TENANT_MISSING", path: "tenantId", message: "tenantId is required (the loop is tenant-scoped, never defaulted)" });

  // 3. the destination must be a declared F22 artifact discriminant ---------
  if (!isToken(req.artifactType) || !(ARTIFACT_TYPES as readonly string[]).includes(req.artifactType)) {
    issues.push({ code: "LOOP_TARGET_TYPE_UNSUPPORTED", path: "artifactType", message: `artifactType must be one of ${ARTIFACT_TYPES.join(",")}` });
  }

  if (issues.length > 0) {
    return failEnvelope(req, issues, [stage("INPUT", "REFUSED", { issues: issues.slice() })], control);
  }

  const tenantId = req.tenantId as string;
  const stages: LoopStageRecord[] = [stage("INPUT", "EXECUTED")];
  const trace: string[] = [];

  // 4. CANCEL aborts composition (distinct from STOP) — a valid, honest outcome.
  if (control === "CANCEL") {
    for (const s of ["CONTEXT", "AI_REQUEST", "AI_RESULT", "IR", "ARTIFACT", "RENDERED", "OBSERVATION", "PROOF"] as const) {
      stages.push(stage(s, "SKIPPED"));
    }
    return assemble(base(req.tenantId as string, req, control, stages, trace, null, null, []), true);
  }

  // ---- CONTEXT (F18) -------------------------------------------------------
  let snapshotId: string | null = null;
  if (req.context !== undefined) {
    const built = buildContextSnapshot(req.context);
    if (!built.ok || !built.snapshot) {
      const iss = built.issues.map((i) => ({ code: "LOOP_CONTEXT_INVALID" as const, path: String(i.path), message: `context rejected by buildContextSnapshot: ${String(i.code)}` }));
      stages.push(stage("CONTEXT", "REFUSED", { issues: iss }));
      return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
    }
    if (built.snapshot.tenantId !== tenantId) {
      const iss = [{ code: "LOOP_TENANT_MISMATCH" as const, path: "context.policy.tenantId", message: "tenant of the context snapshot must equal the loop tenant (no cross-tenant composition)" }];
      stages.push(stage("CONTEXT", "REFUSED", { issues: iss }));
      return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
    }
    snapshotId = built.snapshot.snapshotId;
    trace.push(snapshotId);
    stages.push(stage("CONTEXT", "EXECUTED", { id: snapshotId, contentHash: built.snapshot.snapshotHash }));
  } else {
    stages.push(stage("CONTEXT", "NOT_PROVIDED"));
  }

  // ---- AI REQUEST correlation (no re-validation, no re-admission) ---------
  if (req.aiRequest !== undefined && req.aiRequest !== null && typeof req.aiRequest === "object") {
    const a = req.aiRequest as { tenantId?: unknown; requestId?: unknown };
    if ((isNonEmpty(a.tenantId) && a.tenantId !== tenantId) || (isToken(a.requestId) && a.requestId !== req.requestId)) {
      const iss = [{ code: "LOOP_AI_REQUEST_MISMATCH" as const, path: "aiRequest", message: "the correlated request must carry the same tenant and requestId as the loop" }];
      stages.push(stage("AI_REQUEST", "REFUSED", { issues: iss }));
      return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
    }
    stages.push(stage("AI_REQUEST", "EXECUTED", { id: req.requestId as string }));
  } else {
    stages.push(stage("AI_REQUEST", "NOT_PROVIDED"));
  }

  // ---- AI RESULT (F16) ----------------------------------------------------
  if (req.aiResult !== undefined) {
    const v = validateAiResult(req.aiResult);
    if (!v.ok) {
      const iss = v.errors.map((e) => ({ code: "LOOP_AI_RESULT_INVALID" as const, path: "aiResult", message: `model result rejected by validateAiResult: ${String(e)}` }));
      stages.push(stage("AI_RESULT", "REFUSED", { issues: iss }));
      return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
    }
    // A present AiResult is honored as a CONTRACT but NEVER as real inference:
    // nature stays CONTRACT_EXECUTED and realInferenceProven stays false (§12).
    stages.push(stage("AI_RESULT", "EXECUTED", { id: (req.aiResult as { requestId?: string }).requestId ?? null }));
  } else {
    stages.push(stage("AI_RESULT", "NOT_PROVIDED"));
  }

  // ---- SPECIALIZED IR (F17 — the ONE validation root) ---------------------
  const irRes = validateIr(req.ir);
  if (!irRes.ok) {
    const iss = irRes.issues.map((i) => ({ code: "LOOP_IR_INVALID" as const, path: String(i.path), message: `IR rejected by validateIr: ${String(i.code)}` }));
    stages.push(stage("IR", "REFUSED", { issues: iss }));
    return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
  }
  const irId = (req.ir as { irId?: string }).irId ?? null;
  if (irId) trace.push(irId);
  const irProv = (req.ir as { provenance?: Provenance }).provenance ?? null;
  stages.push(stage("IR", "EXECUTED", { id: irId, provenance: irProv }));

  // ---- ARTIFACT (F22) — never from an unvalidated IR ----------------------
  const artRes = buildArtifact({ ir: req.ir, artifactType: req.artifactType });
  if (!artRes.ok || !artRes.artifact) {
    const iss = artRes.issues.map((i) => ({ code: "LOOP_ARTIFACT_INVALID" as const, path: String(i.path), message: `artifact rejected by buildArtifact: ${String(i.code)}` }));
    stages.push(stage("ARTIFACT", "REFUSED", { issues: iss }));
    return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
  }
  const artifact = artRes.artifact;
  // cross-check traceability through the F22 artifact-layer validator (§13):
  const artCheck = validateArtifact(artifact, req.ir);
  if (!artCheck.ok) {
    const iss = artCheck.issues.map((i) => ({ code: "LOOP_ARTIFACT_TRACE_INCOHERENT" as const, path: String(i.path), message: `artifact trace rejected by validateArtifact: ${String(i.code)}` }));
    stages.push(stage("ARTIFACT", "REFUSED", { issues: iss }));
    return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
  }
  trace.push(artifact.artifactId);
  stages.push(stage("ARTIFACT", "EXECUTED", { id: artifact.artifactId, contentHash: artifact.contentHash, provenance: artifact.provenance }));

  // ---- RENDERED (F23) — a representation, never rendered bytes -----------
  const rendRes = renderArtifact(artifact, req.render ?? {});
  if (!rendRes.ok || !rendRes.rendered) {
    const iss = rendRes.issues.map((i) => ({ code: "LOOP_RENDERED_INVALID" as const, path: String(i.path), message: `render rejected by renderArtifact: ${String(i.code)}` }));
    stages.push(stage("RENDERED", "REFUSED", { issues: iss }));
    return assemble(base(tenantId, req, control, stages, trace, null, null, iss), false);
  }
  const rendCheck = validateRenderedArtifact(rendRes.rendered);
  if (!rendCheck.ok) {
    const iss = rendCheck.issues.map((i) => ({ code: "LOOP_RENDERED_INVALID" as const, path: String(i.path), message: `rendered rejected by validateRenderedArtifact: ${String(i.code)}` }));
    stages.push(stage("RENDERED", "REFUSED", { issues: iss }));
    return assemble(base(tenantId, req, control, stages, trace, null, rendRes.rendered, iss), false);
  }
  const rendered = rendRes.rendered;
  trace.push(rendered.renderedArtifactId);
  stages.push(stage("RENDERED", "EXECUTED", { id: rendered.renderedArtifactId, contentHash: rendered.contentHash, provenance: rendered.provenance }));

  // ---- OBSERVATION / PROOF (loop-local envelope, no parallel proof engine) --
  stages.push(stage("OBSERVATION", "EXECUTED", { id: req.requestId as string }));
  stages.push(stage("PROOF", "EXECUTED", { id: `proof_${hashContent({ trace, control }).slice(0, 16)}`, provenance: rendered.provenance }));

  return assemble(base(tenantId, req, control, stages, trace, artifact, rendered, []), true);
}

/** Envelope shared by every terminal assembly. The nature is ALWAYS
 *  CONTRACT_EXECUTED and realInferenceProven is ALWAYS false (§31/§32). */
function base(
  tenantId: string,
  req: Partial<DevelopmentLoopInput>,
  control: LoopControlAction,
  stages: LoopStageRecord[],
  trace: string[],
  artifact: Artifact | null,
  rendered: RenderedArtifact | null,
  issues: LoopIssue[],
): Omit<DevelopmentLoopResult, "loopId" | "ok"> {
  return {
    schemaVersion: LOOP_SCHEMA_VERSION,
    validatorVersion: LOOP_VALIDATOR_VERSION,
    control,
    nature: "CONTRACT_EXECUTED",
    realInferenceProven: false,
    external: EXTERNAL_NEVER,
    tenantId,
    correlation: {
      requestId: req.requestId ?? UNKNOWN,
      runId: req.runId ?? UNKNOWN,
      traceId: req.traceId ?? UNKNOWN,
      snapshotId: trace.length > 0 && trace[0].startsWith("cs_") ? trace[0] : null,
    },
    stages,
    trace,
    artifact,
    rendered,
    issues,
  };
}

/** A hard fail before the tenant/correlation could even be established. */
function failEnvelope(
  req: unknown,
  issues: readonly LoopIssue[],
  stages: LoopStageRecord[] = [stage("INPUT", "REFUSED", { issues: issues.slice() })],
  control: LoopControlAction = "STOP",
): DevelopmentLoopResultShape {
  const partial = (req && typeof req === "object" ? req : {}) as Partial<DevelopmentLoopInput>;
  return assemble(base(partial.tenantId ?? UNKNOWN, partial, control, stages, [], null, null, issues.slice()), false);
}

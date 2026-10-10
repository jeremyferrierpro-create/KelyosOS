// @kelyos/contracts/project — FOUNDATION-41 PROJECT (governed project) contract.
// ProjectIR is the CONCRETE PAYLOAD of a KelyosIr root with irType "PROJECT",
// following the exact pattern established by DocumentIR (F19), DesignIR (F20)
// and GraphIR (F21): a user requirement is NOT the authoritative ProjectIR. A
// flat ProjectBuildInput is NORMALIZED deterministically into a ProjectIR which
// validates THROUGH the single F17 authority validateIr, never beside it.
//
// SINGLE AUTHORITY (mission F41 §5): PROJECT is a NEW ADDITIVE irType/payload of
// the ONE Kelyos IR root — it is deliberately NOT a new IR authority, NOT a
// second root and NOT a parallel validator. The structural core is decided by
// validateKelyosIr (intelligence.ts) composed by validateIr (validator.ts); this
// layer only adds the PROJECT payload invariants. No second Governance/Approval
// authority is introduced here: the risk/approval/validation plane stays with the
// Governor / RiskLevel / classifyRisk / ApprovalStore already established (F06).
//
// The contract is provider-agnostic, serializable, deterministic, validable
// WITHOUT any LLM, and independent of filesystem, network, Ollama, PostgreSQL,
// pgvector and Figma. Metadata and provenance values that were not really
// observed stay ABSENT or UNKNOWN — never invented.

import type { KelyosIr, Provenance } from "./intelligence.js";
import { UNKNOWN, isSerializable } from "./intelligence.js";
import { validateIr, type IrIssue } from "./validator.js";
import { hashContent } from "./context.js";

/** Version stamp of the project specialization layer (f16.1 base, f17.1
 *  foundation, f41.1 project — a proof records the deciding layer). */
export const PROJECT_VALIDATOR_VERSION = "f41.1" as const;

/** True self-reported identity of the local deterministic project normalizer,
 *  used ONLY where the input provenance leaves a field UNKNOWN — never a
 *  fabricated provider/model value. */
export const PROJECT_ENGINE_PROVIDER = "kelyos-core" as const;
export const PROJECT_ENGINE_MODEL = "project-spec-builder-v1" as const;

/** The governed PROJECT lifecycle (mission F41 §7 DETERMINISTE: the SYSTEM,
 *  never a model, owns the workflow state). These five states are the canonical,
 *  closed vocabulary of the first vertical slice; widening is additive. */
export const PROJECT_STATUSES = [
  "PROPOSED",
  "VALIDATION_REQUIRED",
  "APPROVED",
  "DENIED",
  "EXECUTED",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** A single structured requirement item. Kept minimal (id + text): a priority/
 *  effort/dependency field would be speculative (§5: no useless fields). */
export interface ProjectRequirementItem {
  id: string;
  text: string;
}

/** Explicit project scope: what is IN and what is deliberately OUT. */
export interface ProjectScope {
  in: readonly string[];
  out: readonly string[];
}

/** Serializable, canonical-hashable project metadata. Only JSON primitives
 *  survive; an object/function/symbol/bigint/undefined value is refused. */
export type ProjectMetadata = Readonly<Record<string, string | number | boolean | null>>;

/** The concrete PROJECT payload carried by KelyosIr.payload (§5 invariants:
 *  projectId, tenantId, requirement/source, structured requirements, constraints,
 *  expected deliverable, status, provenance, validation state). Provenance and
 *  validation state live on the KelyosIr ROOT envelope (F16/F17), not here. */
export interface ProjectPayload {
  projectId: string;
  tenantId: string;
  /** The verbatim user requirement (source text) that produced this project. */
  requirement: string;
  /** Deterministically reformulated goal (a caller/model may propose it; the
   *  builder never invents a goal when the requirement is empty). */
  goal: string;
  requirements: readonly ProjectRequirementItem[];
  personas: readonly string[];
  scope: ProjectScope;
  constraints: readonly string[];
  ambiguities: readonly string[];
  deliverables: readonly string[];
  acceptanceCriteria: readonly string[];
  status: ProjectStatus;
  metadata: ProjectMetadata;
  /** hashContent over the canonical project core — the SINGLE F18 canonical
   *  hash reused; no second hash authority. */
  contentHash: string;
}

/** A ProjectIr IS a KelyosIr root narrowed to the PROJECT payload (alias, not a
 *  second root). */
export type ProjectIr = Omit<KelyosIr, "irType" | "payload"> & {
  irType: "PROJECT";
  payload: ProjectPayload;
};

/* ----------------------------- error codes ----------------------------- */

export const PROJECT_ERROR_CODES = [
  "PROJECT_TYPE_MISMATCH",
  "PROJECT_PAYLOAD_INVALID",
  "PROJECT_ID_INVALID",
  "PROJECT_TENANT_INVALID",
  "PROJECT_REQUIREMENT_MISSING",
  "PROJECT_GOAL_MISSING",
  "PROJECT_STATUS_UNSUPPORTED",
  "PROJECT_REQUIREMENTS_INVALID",
  "PROJECT_REQUIREMENT_ITEM_INVALID",
  "PROJECT_LIST_INVALID",
  "PROJECT_SCOPE_INVALID",
  "PROJECT_METADATA_INVALID",
  "PROJECT_HASH_INVALID",
  "PROJECT_HASH_MISMATCH",
  "PROJECT_NOT_SERIALIZABLE",
] as const;
export type ProjectErrorCode = (typeof PROJECT_ERROR_CODES)[number];

export type ProjectIssueCode = ProjectErrorCode | IrIssue["code"];

/** Issue: { code, path, message } — the single structured format (F17/F19/F21). */
export interface ProjectIssue {
  code: ProjectIssueCode;
  path: string;
  message: string;
}

export interface ProjectValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly ProjectIssue[];
  validatorVersion: string;
}

/* ---------------------------- input layer ------------------------------ */

/** A flat, unordered project draft a caller (or a future model step) may emit.
 *  ProjectBuildInput ≠ ProjectIR: optional lists may be absent (they normalize
 *  to empty arrays), the contentHash/irId are DERIVED, and status defaults to
 *  the initial PROPOSED state — which is exactly why normalization validates
 *  through the single authority instead of trusting the input. */
export interface ProjectBuildInput {
  projectId: string;
  tenantId: string;
  requirement: string;
  goal?: string;
  requirements?: readonly { id: string; text: string }[];
  personas?: readonly string[];
  scope?: { in?: readonly string[]; out?: readonly string[] };
  constraints?: readonly string[];
  ambiguities?: readonly string[];
  deliverables?: readonly string[];
  acceptanceCriteria?: readonly string[];
  status?: ProjectStatus;
  metadata?: ProjectMetadata;
  /** Explicit observation time; absent => UNKNOWN downstream (never a clock). */
  createdAt?: string;
  provenance?: Provenance;
}

/* ------------------------------ helpers -------------------------------- */

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}
function isIdToken(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}
function isStringArray(v: unknown): v is readonly string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}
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
 *  provenance/validation-state are ROOT concerns and are deliberately EXCLUDED
 *  from the payload hash (mirrors F19/F21: the hash binds the CONTENT only). */
function hashableProjectCore(p: {
  projectId: unknown;
  tenantId: unknown;
  requirement: unknown;
  goal: unknown;
  requirements: unknown;
  personas: unknown;
  scope: unknown;
  constraints: unknown;
  ambiguities: unknown;
  deliverables: unknown;
  acceptanceCriteria: unknown;
  status: unknown;
  metadata: unknown;
}) {
  return {
    projectId: p.projectId,
    tenantId: p.tenantId,
    requirement: p.requirement,
    goal: p.goal,
    requirements: p.requirements ?? [],
    personas: p.personas ?? [],
    scope: p.scope ?? { in: [], out: [] },
    constraints: p.constraints ?? [],
    ambiguities: p.ambiguities ?? [],
    deliverables: p.deliverables ?? [],
    acceptanceCriteria: p.acceptanceCriteria ?? [],
    status: p.status,
    metadata: p.metadata ?? {},
  };
}

/* --------------------------- payload validation ------------------------ */

function validatePayload(p: unknown, issues: ProjectIssue[]): void {
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    issues.push({ code: "PROJECT_PAYLOAD_INVALID", path: "payload", message: "payload must be an object" });
    return;
  }
  const x = p as Partial<ProjectPayload>;
  if (!isIdToken(x.projectId)) {
    issues.push({ code: "PROJECT_ID_INVALID", path: "payload.projectId", message: "projectId must be a non-empty token without whitespace" });
  }
  if (!isIdToken(x.tenantId)) {
    issues.push({ code: "PROJECT_TENANT_INVALID", path: "payload.tenantId", message: "tenantId must be a non-empty token (tenant invariant)" });
  }
  if (!isStr(x.requirement)) {
    issues.push({ code: "PROJECT_REQUIREMENT_MISSING", path: "payload.requirement", message: "requirement (the verbatim user source) is required" });
  }
  if (!isStr(x.goal)) {
    issues.push({ code: "PROJECT_GOAL_MISSING", path: "payload.goal", message: "goal is required (never invented when the requirement is empty)" });
  }
  if (!x.status || !PROJECT_STATUSES.includes(x.status)) {
    issues.push({ code: "PROJECT_STATUS_UNSUPPORTED", path: "payload.status", message: `status must be one of ${PROJECT_STATUSES.join(",")}` });
  }
  if (!Array.isArray(x.requirements)) {
    issues.push({ code: "PROJECT_REQUIREMENTS_INVALID", path: "payload.requirements", message: "requirements must be an array of {id,text}" });
  } else {
    x.requirements.forEach((r, i) => {
      const item = r as Partial<ProjectRequirementItem> | null;
      if (!item || typeof item !== "object" || !isIdToken(item.id) || !isStr(item.text)) {
        issues.push({ code: "PROJECT_REQUIREMENT_ITEM_INVALID", path: `payload.requirements[${i}]`, message: "each requirement must carry a non-empty id token and text" });
      }
    });
  }
  for (const field of ["personas", "constraints", "ambiguities", "deliverables", "acceptanceCriteria"] as const) {
    if (!isStringArray(x[field])) {
      issues.push({ code: "PROJECT_LIST_INVALID", path: `payload.${field}`, message: `${field} must be an array of strings (absent normalizes to [])` });
    }
  }
  const scope = x.scope as Partial<ProjectScope> | null;
  if (!scope || typeof scope !== "object" || !isStringArray(scope.in) || !isStringArray(scope.out)) {
    issues.push({ code: "PROJECT_SCOPE_INVALID", path: "payload.scope", message: "scope must be { in: string[], out: string[] }" });
  }
  const mp = metadataProblem(x.metadata ?? {});
  if (mp) issues.push({ code: "PROJECT_METADATA_INVALID", path: "payload.metadata", message: mp });
  if (!isStr(x.contentHash) || !/^[0-9a-f]{64}$/.test(x.contentHash)) {
    issues.push({ code: "PROJECT_HASH_INVALID", path: "payload.contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
  } else {
    const recomputed = hashContent(
      hashableProjectCore({
        projectId: x.projectId,
        tenantId: x.tenantId,
        requirement: x.requirement,
        goal: x.goal,
        requirements: x.requirements,
        personas: x.personas,
        scope: x.scope,
        constraints: x.constraints,
        ambiguities: x.ambiguities,
        deliverables: x.deliverables,
        acceptanceCriteria: x.acceptanceCriteria,
        status: x.status,
        metadata: x.metadata,
      }),
    );
    if (recomputed !== x.contentHash) {
      issues.push({ code: "PROJECT_HASH_MISMATCH", path: "payload.contentHash", message: "contentHash does not bind the canonical project core" });
    }
  }
  if (!isSerializable(p)) {
    issues.push({ code: "PROJECT_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
  }
}

/**
 * Specialized validation layer: composes the F17 Validator Foundation for the
 * root, then checks the PROJECT payload invariants. It never re-implements root
 * checks and never replaces the single validator.
 */
export function validateProjectIr(input: unknown): ProjectValidationResult {
  const issues: ProjectIssue[] = [];
  const root = validateIr(input);
  issues.push(...root.issues);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return build(issues);
  }
  const x = input as Partial<KelyosIr>;
  if (x.irType !== "PROJECT") {
    issues.push({
      code: "PROJECT_TYPE_MISMATCH",
      path: "irType",
      message: `a ProjectIR root must carry irType "PROJECT", got "${String(x.irType)}"`,
    });
    return build(issues);
  }
  validatePayload(x.payload, issues);
  return build(issues);
}

/* ----------------------------- normalization --------------------------- */

export type ProjectBuildResult =
  | { ok: true; ir: ProjectIr; issues: readonly [] }
  | { ok: false; ir: null; issues: readonly ProjectIssue[] };

/** Deterministic, LLM-free normalizer: a flat ProjectBuildInput → a validated
 *  ProjectIr root. It DERIVES the canonical contentHash and a content-bound irId
 *  (never a clock/random), echoes the caller provenance, and RE-VALIDATES the
 *  assembled root through validateProjectIr before returning — binding, not
 *  trust. An invalid input (missing tenant/requirement, bad ids) is a structured
 *  refusal, never a silent repair. */
export function buildProjectIr(input: unknown): ProjectBuildResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, ir: null, issues: [{ code: "PROJECT_PAYLOAD_INVALID", path: "input", message: "a ProjectBuildInput object is required" }] };
  }
  const x = input as Partial<ProjectBuildInput>;
  const requirements: readonly ProjectRequirementItem[] = (x.requirements ?? []).map((r) => ({ id: r.id, text: r.text }));
  const scope: ProjectScope = { in: [...(x.scope?.in ?? [])], out: [...(x.scope?.out ?? [])] };
  const goal = isStr(x.goal) ? (x.goal as string) : isStr(x.requirement) ? (x.requirement as string) : "";
  const payloadCore = {
    projectId: x.projectId ?? "",
    tenantId: x.tenantId ?? "",
    requirement: x.requirement ?? "",
    goal,
    requirements,
    personas: [...(x.personas ?? [])],
    scope,
    constraints: [...(x.constraints ?? [])],
    ambiguities: [...(x.ambiguities ?? [])],
    deliverables: [...(x.deliverables ?? [])],
    acceptanceCriteria: [...(x.acceptanceCriteria ?? [])],
    status: x.status ?? "PROPOSED",
    metadata: x.metadata ?? {},
  };
  const contentHash = hashContent(hashableProjectCore(payloadCore));
  const payload: ProjectPayload = { ...payloadCore, contentHash };

  const provider = isStr(x.provenance?.provider) ? x.provenance.provider : PROJECT_ENGINE_PROVIDER;
  const model = isStr(x.provenance?.model) ? x.provenance.model : PROJECT_ENGINE_MODEL;
  const createdAt = isStr(x.createdAt) ? (x.createdAt as string) : isStr(x.provenance?.createdAt) ? x.provenance.createdAt : UNKNOWN;
  const irId = `project_${contentHash.slice(0, 16)}`;
  const ir: ProjectIr = {
    irId,
    irVersion: "1",
    irType: "PROJECT",
    sourceIds: [String(x.projectId || irId)],
    provider,
    model,
    modelVersion: isStr(x.provenance?.modelVersion) ? x.provenance.modelVersion : PROJECT_VALIDATOR_VERSION,
    createdAt,
    confidence: null,
    validationStatus: "UNVALIDATED",
    provenance: {
      source: isStr(x.provenance?.source) ? x.provenance.source : "user-requirement",
      provider,
      model,
      modelVersion: isStr(x.provenance?.modelVersion) ? x.provenance.modelVersion : PROJECT_VALIDATOR_VERSION,
      promptVersion: isStr(x.provenance?.promptVersion) ? x.provenance.promptVersion : UNKNOWN,
      irVersion: "1",
      validatorVersion: PROJECT_VALIDATOR_VERSION,
      createdAt,
      confidence: null,
    },
    payload,
  };

  const check = validateProjectIr(ir);
  if (!check.ok) return { ok: false, ir: null, issues: check.issues };
  return { ok: true, ir: deepFreeze(ir) as ProjectIr, issues: [] };
}

/* ------------------------------- builder ------------------------------- */

function build(issues: readonly ProjectIssue[]): ProjectValidationResult {
  const blocking = issues.filter(
    (i) => i.code !== "IR_PROVENANCE_UNKNOWN" && i.code !== "IR_NOT_MARKED_VALIDATED",
  );
  return Object.freeze({
    ok: blocking.length === 0,
    errors: blocking.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly ProjectIssue[],
    validatorVersion: PROJECT_VALIDATOR_VERSION,
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

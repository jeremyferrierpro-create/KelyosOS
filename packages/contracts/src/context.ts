// @kelyos/contracts/context — FOUNDATION-18 CONTEXT BUILDER & POLICY.
// The deterministic selection/assembly layer:
//
//   Knowledge Records -> selection -> ordering -> bounds -> ContextSnapshot
//
// PURE CORE (§11): no randomness, no system clock (time is only what the
// caller explicitly provides), no network, no filesystem, no DB, no LLM, no
// provider. The ONLY import with runtime effect is node:crypto's sha256 —
// a pure CPU primitive already established by services/api orchestration.ts;
// it performs no IO.
//
// NOT A SECOND GOVERNOR (§10): a ContextPolicy selects and bounds CONTEXT.
// It never admits AI resources, never authorizes execution, never touches
// decideAdmission()/the Gateway. It is strictly SUBORDINATE to the existing
// authorities: provenance contract (F16), serializability walk (F16/F17),
// tenant-presence principle (contracts TENANT_MISSING).
//
// NO SILENT BEHAVIOR: out-of-tenant, unknown-source, inactive or over-limit
// inputs are REJECTED with structured issues — never silently dropped,
// truncated or re-ordered.

import { createHash } from "node:crypto";
import type {
  ContextItem,
  ContextSnapshot,
  KnowledgeRecord,
  KnowledgeSource,
  KnowledgeSourceKind,
} from "./knowledge.js";
import { validateKnowledgeRecord, validateKnowledgeSource } from "./knowledge.js";
import { UNKNOWN, isSerializable } from "./intelligence.js";

/** Schema version of produced snapshots. */
export const CONTEXT_SNAPSHOT_VERSION = "1" as const;

/** The ONE supported selection order in F18 (lexicographic recordId ascending
 *  — locale-independent code-point compare). Extensible later ADDITIVELY; a
 *  priority/freshness ranking would be semantic ranking = future engine (§18). */
export const CONTEXT_SELECTION_ORDERS = ["RECORD_ID_ASC"] as const;
export type ContextSelectionOrder = (typeof CONTEXT_SELECTION_ORDERS)[number];

/** Machine-readable build issue codes (§11-style structured errors). */
export const CONTEXT_ERROR_CODES = [
  "CONTEXT_POLICY_INVALID",
  "TENANT_MISSING",
  "CONTEXT_SOURCE_INVALID",
  "CONTEXT_RECORD_INVALID",
  "CONTEXT_DUPLICATE_SOURCE",
  "CONTEXT_DUPLICATE_RECORD",
  "CONTEXT_SOURCE_UNKNOWN",
  "TENANT_MISMATCH",
  "CONTEXT_KIND_FORBIDDEN",
  "CONTEXT_INACTIVE_INPUT",
  "CONTEXT_PROVENANCE_UNKNOWN_FORBIDDEN",
  "CONTEXT_ITEM_LIMIT",
  "CONTEXT_SIZE_LIMIT",
  "CONTEXT_NOT_SERIALIZABLE",
] as const;
export type ContextErrorCode = (typeof CONTEXT_ERROR_CODES)[number];

export interface ContextIssue {
  code: ContextErrorCode;
  /** JSON-pointer-like location, e.g. "records[3].tenantId". */
  path: string;
  message: string;
}

/** One traceable SELECTION exclusion (§9): filters exclude records from the
 *  snapshot but the reason is recorded — selection is never a silent drop. */
export interface ContextExclusion {
  recordId: string;
  reason: ContextErrorCode;
  message: string;
}

export interface ContextPolicy {
  policyId: string;
  /** REQUIRED, non-empty. A context without an explicit tenant scope is
   *  refused (TENANT_MISSING) — never an implicit default (§7). */
  tenantId: string;
  /** Allowed source kinds; omitted => any declared kind EXCEPT that UNKNOWN
   *  sources are still honestly UNKNOWN (no filtering surprise). */
  allowedKinds?: readonly KnowledgeSourceKind[];
  /** Hard bound on selected items (> maxItems REJECTS, never truncates). */
  maxItems: number;
  /** Hard bound on total canonicalized content length in characters. */
  maxContentChars: number;
  /** When true, every selected record must carry concrete provenance
   *  (source/provider/model != UNKNOWN). Default false: UNKNOWN is legal. */
  requireKnownProvenance?: boolean;
  selectionOrder: ContextSelectionOrder;
}

export interface ContextBuildInput {
  policy: ContextPolicy;
  sources: readonly KnowledgeSource[];
  records: readonly KnowledgeRecord[];
  /** Explicit build timestamp or null/absent => null (UNKNOWN, never a clock). */
  builtAt?: string | null;
}

export interface ContextBuildResult {
  ok: boolean;
  snapshot: ContextSnapshot | null;
  issues: readonly ContextIssue[];
  /** Deterministically ordered exclusions applied during selection. */
  excluded: readonly ContextExclusion[];
}

// -- canonicalization & hashing (the ONE hash authority of the plane) --------

/** Canonical JSON with sorted object keys and ordered arrays — the same
 *  pattern the repo's orchestration planHash already uses, made STRICTER: a
 *  value that is not structurally serializable can never be canonicalized
 *  (JSON.stringify silently DROPS undefined/functions — hashing such a
 *  representation would be non-deterministic, forbidden by §13). */
export function canonicalize(value: unknown): string {
  if (!isSerializable(value)) {
    throw new Error("CONTEXT_NOT_SERIALIZABLE: refusing to canonicalize a non-deterministic value");
  }
  return canon(value);
}
function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** sha256 hex over canonicalize(value). Deterministic; test-stable (F18-13). */
export function hashContent(value: unknown): string {
  return createHash("sha256").update(canonicalize(value)).digest("hex");
}

// -- helpers ------------------------------------------------------------------

function issue(issues: ContextIssue[], code: ContextErrorCode, path: string, message: string): void {
  issues.push({ code, path, message });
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

// -- the builder ----------------------------------------------------------------

/** Deterministic Context Builder (§9). Same input + same policy => byte-
 *  identical snapshot (F18-11). Never mutates its inputs: each item embeds a
 *  structuredClone of the record content, so later source mutations cannot
 *  alter an historical snapshot (§12/F18-12). */
export function buildContextSnapshot(input: ContextBuildInput): ContextBuildResult {
  const issues: ContextIssue[] = [];
  const excluded: ContextExclusion[] = [];
  const { policy, sources, records } = input;

  // 1. policy presence (explicit tenant scope, no fallback) ------------------
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    issue(issues, "CONTEXT_POLICY_INVALID", "policy", "a ContextPolicy object is required");
    return finish(issues, null, excluded);
  }
  if (!isNonEmpty(policy.policyId))
    issue(issues, "CONTEXT_POLICY_INVALID", "policy.policyId", "policyId is required");
  if (!isNonEmpty(policy.tenantId))
    issue(issues, "TENANT_MISSING", "policy.tenantId", "policy tenant scope must be explicit (never defaulted)");
  if (!(typeof policy.maxItems === "number" && Number.isInteger(policy.maxItems) && policy.maxItems >= 0))
    issue(issues, "CONTEXT_POLICY_INVALID", "policy.maxItems", "maxItems must be a non-negative integer");
  if (!(typeof policy.maxContentChars === "number" && Number.isInteger(policy.maxContentChars) && policy.maxContentChars >= 0))
    issue(issues, "CONTEXT_POLICY_INVALID", "policy.maxContentChars", "maxContentChars must be a non-negative integer");
  if (!CONTEXT_SELECTION_ORDERS.includes(policy.selectionOrder))
    issue(issues, "CONTEXT_POLICY_INVALID", "policy.selectionOrder", `selectionOrder must be one of ${CONTEXT_SELECTION_ORDERS.join(",")}`);

  // 2. structural validity + duplicates --------------------------------------
  const sourceById = new Map<string, KnowledgeSource>();
  sources.forEach((s, i) => {
    const v = validateKnowledgeSource(s);
    if (!v.ok) for (const e of v.errors) issue(issues, "CONTEXT_SOURCE_INVALID", `sources[${i}]`, e);
    else if (sourceById.has(s.sourceId)) issue(issues, "CONTEXT_DUPLICATE_SOURCE", `sources[${i}].sourceId`, `duplicate sourceId "${s.sourceId}"`);
    else sourceById.set(s.sourceId, s);
  });
  const recordById = new Map<string, KnowledgeRecord>();
  records.forEach((r, i) => {
    const v = validateKnowledgeRecord(r);
    if (!v.ok) for (const e of v.errors) issue(issues, "CONTEXT_RECORD_INVALID", `records[${i}]`, e);
    else if (recordById.has(r.recordId)) issue(issues, "CONTEXT_DUPLICATE_RECORD", `records[${i}].recordId`, `duplicate recordId "${r.recordId}"`);
    else recordById.set(r.recordId, r);
  });

  // 3. referential + tenant integrity (HARD rejects, §7) --------------------
  //    Any foreign-tenant input REFUSES the whole build: silent dropping would
  //    hide a tenant-isolation violation instead of demonstrating it.
  recordById.forEach((r) => {
    const src = sourceById.get(r.sourceId);
    if (!src) {
      issue(issues, "CONTEXT_SOURCE_UNKNOWN", `records["${r.recordId}"].sourceId`, `record references source "${r.sourceId}" which was not provided`);
      return;
    }
    if (r.tenantId !== src.tenantId)
      issue(issues, "TENANT_MISMATCH", `records["${r.recordId}"].tenantId`, `record tenant "${r.tenantId}" differs from its source tenant "${src.tenantId}"`);
    if (r.tenantId !== policy.tenantId || src.tenantId !== policy.tenantId)
      issue(issues, "TENANT_MISMATCH", `records["${r.recordId}"].tenantId`, `tenant of record/source must equal the policy tenant (no cross-tenant context)`);
  });

  if (issues.length > 0) return finish(issues, null, excluded);

  // 4. deterministic candidate order FIRST (code-point ascending recordId),
  //    then SELECTION filters: non-matching records are EXCLUDED traceably
  //    (§9), never silently dropped, and never block a legitimate build.
  const ordered = [...recordById.values()].sort((a, b) =>
    a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0,
  );
  const selected: KnowledgeRecord[] = [];
  for (const r of ordered) {
    const src = sourceById.get(r.sourceId) as KnowledgeSource;
    if (policy.allowedKinds && !policy.allowedKinds.includes(src.kind)) {
      excluded.push({ recordId: r.recordId, reason: "CONTEXT_KIND_FORBIDDEN", message: `source kind "${src.kind}" is not in the policy allowedKinds` });
      continue;
    }
    if (r.status !== "ACTIVE" || src.status !== "ACTIVE") {
      excluded.push({ recordId: r.recordId, reason: "CONTEXT_INACTIVE_INPUT", message: `only ACTIVE records of ACTIVE sources are selectable (record=${r.status}, source=${src.status})` });
      continue;
    }
    if (
      policy.requireKnownProvenance &&
      (r.provenance.source === UNKNOWN || r.provenance.provider === UNKNOWN || r.provenance.model === UNKNOWN)
    ) {
      excluded.push({ recordId: r.recordId, reason: "CONTEXT_PROVENANCE_UNKNOWN_FORBIDDEN", message: "policy requires concrete provenance; UNKNOWN is honest but not admissible here" });
      continue;
    }
    selected.push(r);
  }

  // 5. explicit bounds — refusal, never truncation -----------------------------
  if (selected.length > policy.maxItems) {
    issue(issues, "CONTEXT_ITEM_LIMIT", "policy.maxItems", `${selected.length} selectable records exceed maxItems=${policy.maxItems} (refused, not truncated)`);
    return finish(issues, null, excluded);
  }
  let totalChars = 0;
  for (const r of selected) {
    totalChars += canonicalize(r.content).length;
    if (totalChars > policy.maxContentChars) {
      issue(issues, "CONTEXT_SIZE_LIMIT", "policy.maxContentChars", `canonicalized content length exceeds maxContentChars=${policy.maxContentChars} at record "${r.recordId}"`);
      return finish(issues, null, excluded);
    }
  }

  // 6. immutable assembly (deep copy => later record mutation cannot leak in) --
  const items: ContextItem[] = selected.map((r) => ({
    recordId: r.recordId,
    sourceId: r.sourceId,
    tenantId: r.tenantId,
    recordVersion: r.version,
    contentHash: r.contentHash,
    provenance: structuredClone(r.provenance),
    content: structuredClone(r.content),
  }));

  const core = {
    schemaVersion: CONTEXT_SNAPSHOT_VERSION,
    tenantId: policy.tenantId,
    policyId: policy.policyId,
    builtAt: isNonEmpty(input.builtAt) ? (input.builtAt as string) : null,
    items,
  };
  const snapshotHash = hashContent(core);
  const snapshot: ContextSnapshot = {
    snapshotId: `cs_${snapshotHash.slice(0, 16)}`,
    schemaVersion: CONTEXT_SNAPSHOT_VERSION,
    tenantId: policy.tenantId,
    items,
    snapshotHash,
    builtAt: core.builtAt,
    policyId: policy.policyId,
  };
  return finish(issues, deepFreeze(snapshot) as ContextSnapshot, excluded);
}

function finish(
  issues: readonly ContextIssue[],
  snapshot: ContextSnapshot | null,
  excluded: readonly ContextExclusion[],
): ContextBuildResult {
  return Object.freeze({
    ok: issues.length === 0 && snapshot !== null,
    snapshot,
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly ContextIssue[],
    excluded: Object.freeze(excluded.map((e) => Object.freeze({ ...e }))) as readonly ContextExclusion[],
  });
}

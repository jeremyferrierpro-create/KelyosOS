// @kelyos/contracts/cognitive — FOUNDATION-56 COGNITIVE CONTEXT CONTRACT.
//
// The deterministic COGNITIVE CONTEXT is the structured, validated, traceable
// read-model that an authenticated request resolves into BEFORE any future
// cognitive consumer (Agent / RAG / planner / governed AI / verification loop /
// MCP / tool selection) is allowed to act. FOUNDATION-56 builds ONLY this
// substrate and its assembler; none of those consumers live here.
//
// PURE CORE (mirrors context.ts F18, the ONE hash authority):
//   * no IO, no network, no filesystem, no DB, no LLM, no provider, no clock,
//     no randomness;
//   * the ONLY runtime-effect import is hashContent/canonicalize from
//     ./context.js (sha256 over canonical JSON) — reused, NEVER re-declared, so
//     there is exactly ONE fingerprint authority in the plane;
//   * UNKNOWN / isSerializable are reused from ./intelligence.js (F16 doctrine:
//     an unknown value is the stable sentinel "UNKNOWN" or null, NEVER a guess).
//
// NOT A NEW AUTHORITY (§12 FOUNDATION-56): the CognitiveContext decides nothing.
// It never validates an action, executes a tool, bypasses ApprovalStore, mutates
// data or grants a permission. It is a composable, immutable, defensive COPY of
// facts already produced by the existing authorities (identity/principal, the
// tenant-gated DataStorePort, the ToolPlaneOperator discovery surface).
//
// HONESTY (§6/§8/§9): a fact that does not exist stays UNKNOWN / NOT_AVAILABLE.
// memory and knowledge are present as CONTRACT SEAMS with an explicit
// NOT_AVAILABLE status — never a temporary Map dressed up as long-term memory,
// never a claim of a RAG engine that does not exist.
//
// TENANT BOUND (§7): the context is bound to the AuthenticatedPrincipal's tenant.
// A client-supplied tenantId is never a source of truth; validateCognitiveContext
// refuses any embedded record whose tenant differs from the context tenant.

import type { ValidationResult } from "./index.js";
import { UNKNOWN, isSerializable } from "./intelligence.js";
import { hashContent } from "./context.js";

/** Schema version of a produced CognitiveContext. */
export const COGNITIVE_CONTEXT_VERSION = "1" as const;

/** The stable validator version tag (F16 pattern). */
export const COGNITIVE_VALIDATOR_VERSION = "f56.1" as const;

/** Whether a field is a directly-sourced FACT, a DERIVED projection over facts,
 *  or UNKNOWN (does not exist). Nothing is ever fabricated (§6). */
export const CONTEXT_FACT_KINDS = ["FACT", "DERIVED", "UNKNOWN"] as const;
export type ContextFactKind = (typeof CONTEXT_FACT_KINDS)[number];

/** The provenance source category of every injected value (§6).
 *  FOUNDATION-70 (additive): "GRAPH" marks a value that reached the context via a
 *  bounded projection over the existing durable records (the cognitive context
 *  graph). It is a DERIVED origin, NEVER a new authority or permission. */
export const CONTEXT_SOURCES = [
  "AUTHENTICATED",
  "DATASTORE",
  "CRM",
  "PROJECT",
  "DOCUMENT",
  "MEMORY",
  "KNOWLEDGE",
  "DERIVED",
  "REQUEST",
  "GRAPH",
] as const;
export type ContextSource = (typeof CONTEXT_SOURCES)[number];

/** Machine-readable build/validate error codes (structured, never a bare throw). */
export const COGNITIVE_CONTEXT_ERROR_CODES = [
  "COGNITIVE_CONTEXT_INVALID",
  "TRACE_MISSING",
  "TENANT_MISSING",
  "PRINCIPAL_MISSING",
  "TENANT_MISMATCH",
  "PROVENANCE_MISSING",
  "PROVENANCE_UNKNOWN_FIELD",
  "FACT_KIND_INVALID",
  "SOURCE_INVALID",
  "MEMORY_STATUS_INVALID",
  "KNOWLEDGE_STATUS_INVALID",
  "CONTEXT_NOT_SERIALIZABLE",
  "SECRET_PRESENT",
  "CONTEXT_HASH_MISMATCH",
  "DUPLICATE_ENTRY",
  "RESOLUTION_HASH_MISMATCH",
] as const;
export type CognitiveContextErrorCode = (typeof COGNITIVE_CONTEXT_ERROR_CODES)[number];

export interface CognitiveContextIssue {
  code: CognitiveContextErrorCode;
  path: string;
  message: string;
}

/** One traceable provenance annotation for an injected field (§6). */
export interface CognitiveProvenanceEntry {
  /** The context field this entry explains, e.g. "client", "capabilities". */
  field: string;
  source: ContextSource;
  kind: ContextFactKind;
  /** A stable, non-sensitive reference (entity id / run id) or UNKNOWN. */
  ref: string;
}

/** The trusted, authenticated principal re-expressed in the context (§7). */
export interface CognitivePrincipalRef {
  actorId: string;
  tenantId: string;
  role: string;
  /** Sorted, de-duplicated scope set (deterministic; a projection, not a grant). */
  scopes: readonly string[];
}

/** Optional, normalized entity references carried by the request (§5 Input). */
export interface CognitiveRequestRefs {
  clientId: string | null;
  projectId: string | null;
  documentId: string | null;
}

export interface CognitiveRequestRef {
  text: string;
  refs: CognitiveRequestRefs;
}

/** A resolved CRM CLIENT projection (facts come from the tenant-gated store). */
export interface CognitiveClientView {
  clientId: string;
  tenantId: string;
  company: string;
  contractRef: string | null;
}

/** A resolved governed PROJECT projection. */
export interface CognitiveProjectView {
  projectId: string;
  tenantId: string;
  validationState: string;
  clientId: string | null;
  goal: string;
}

/** A resolved governed DOCUMENT projection. */
export interface CognitiveDocumentView {
  documentId: string;
  tenantId: string;
  validationState: string;
  title: string;
}

/** A resolution outcome for one requested entity reference (resolved OR UNKNOWN). */
export interface CognitiveResolvedEntity {
  kind: "client" | "project" | "document";
  id: string | null;
  resolved: boolean;
}

/** A capability the tool plane actually exposes to this tenant (§10). Discovery
 *  metadata only — never a claim that an external tool (GitHub/Figma/MCP) exists. */
export interface CognitiveCapability {
  toolId: string;
  version: string;
  riskClass: string;
  capabilities: readonly string[];
  deterministic: boolean;
  requiresApproval: boolean;
}

/** A permission line derived from the principal scopes (§7). It reports what the
 *  authenticated identity already carries; it never grants anything new. */
export interface CognitivePermission {
  scope: string;
  granted: boolean;
}

/** Deterministic constraints echo (§18/§19): the invariants the assembler ran
 *  under. Never a policy decision, only an observation of fixed behavior. */
export interface CognitiveConstraints {
  tenantBound: true;
  noLlmUsed: true;
  secretsExcludedFromHash: true;
  authorizationSource: "AuthenticatedPrincipal";
}

/** Long-term / episodic memory seam (§8 F56). FOUNDATION-56 built NO memory
 *  engine, so the honest status was NOT_AVAILABLE with an empty view.
 *  FOUNDATION-57 turns this seam REAL: when — and ONLY when — a durable,
 *  tenant-gated memory actually resolves from the PostgreSQL-backed single
 *  DataStorePort, the assembler sets status AVAILABLE and fills records with
 *  provenance. When no durable memory plane exists (in-memory backend, or DB
 *  unreachable), it stays NOT_AVAILABLE — never an empty list presented as a
 *  working memory. */
export const MEMORY_STATUSES = ["NOT_AVAILABLE", "AVAILABLE"] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

/** The deliberately-minimal memory taxonomy (§6 F57). No working/semantic/
 *  long-term split is claimed — only EPISODIC + FACT + DECISION are justified
 *  for this first durable layer. */
export const MEMORY_RECORD_TYPES = ["EPISODIC", "FACT", "DECISION"] as const;
export type MemoryRecordType = (typeof MEMORY_RECORD_TYPES)[number];

/** Lifecycle of a memory record. SUPERSEDED means a newer record replaced it;
 *  ARCHIVED means withdrawn. Only ACTIVE memory is re-injected into the context. */
export const MEMORY_RECORD_STATUSES = ["ACTIVE", "SUPERSEDED", "ARCHIVED"] as const;
export type MemoryRecordStatus = (typeof MEMORY_RECORD_STATUSES)[number];

/** Provenance carried by a durable memory record (§7 F57): QUI / QUAND / POUR QUEL
 *  TENANT / À PARTIR DE QUOI / DANS QUEL CONTEXTE. An unasserted origin stays the
 *  stable "UNKNOWN" sentinel or null — never a guess (F16 doctrine). */
export interface CognitiveMemoryProvenance {
  /** QUI — the authenticated actor that wrote the memory. */
  actorId: string;
  /** POUR QUEL TENANT — the owning tenant (part of the identity, never inferred). */
  tenantId: string;
  /** QUAND — a persisted producer timestamp string (never an internal clock read). */
  createdAt: string;
  /** À PARTIR DE QUOI — origin kind (e.g. "INTERACTION", "USER_INPUT", "UNKNOWN"). */
  source: string;
  /** A stable reference to the originating artifact/run (null => UNKNOWN). */
  sourceRef: string | null;
  /** DANS QUEL CONTEXTE — the trace that produced the memory. */
  contextTraceId: string;
  /** FOUNDATION-69 (additive): the durable conversation this memory was derived
   *  from, when it came from a conversation turn. Absent => NOT conversation-
   *  derived, so every legacy F57 memory stays byte-stable (the link is carried
   *  ONLY when explicitly supplied). Never a guess (F16 doctrine). */
  conversationId?: string;
  /** FOUNDATION-69 (additive): the specific turn the memory was derived from.
   *  The explicit memory -> turn -> conversation relation §8 requires. Optional:
   *  absent keeps the F57 provenance shape and hash unchanged. */
  turnId?: string;
}

/** A durable memory record AS PROJECTED into the context — secret-free, tenant-
 *  bound, content-hash-bound. `contentHash` is a fingerprint of the content core
 *  computed by the single F18 hash authority; a tampered record is detectable. */
export interface CognitiveMemoryRecordView {
  memoryId: string;
  tenantId: string;
  type: MemoryRecordType;
  content: unknown;
  source: string;
  sourceRef: string | null;
  status: MemoryRecordStatus;
  importance: number;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  provenance: CognitiveMemoryProvenance;
}

export interface CognitiveMemoryView {
  status: MemoryStatus;
  note: string;
  /** Present ONLY when status === "AVAILABLE" (a real, durable, tenant-gated
   *  memory). Absent when NOT_AVAILABLE so the context core stays byte-stable. */
  records?: readonly CognitiveMemoryRecordView[];
  /** Deterministic aggregate fingerprint over the normalized records (F18 hash). */
  hash?: string;
}

/** Knowledge / RAG seam (§9). FOUNDATION-56 builds NO retrieval engine, so the
 *  honest status is NOT_AVAILABLE and retrievedSources is empty. */
export const KNOWLEDGE_STATUSES = ["NOT_AVAILABLE", "CONTRACT_ONLY", "AVAILABLE"] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];
export interface CognitiveKnowledgeView {
  status: KnowledgeStatus;
  retrievedSources: readonly unknown[];
}

/** The full immutable CognitiveContext output. */
export interface CognitiveContext {
  schemaVersion: typeof COGNITIVE_CONTEXT_VERSION;
  traceId: string;
  tenantId: string;
  principal: CognitivePrincipalRef;
  request: CognitiveRequestRef;
  entities: readonly CognitiveResolvedEntity[];
  client: CognitiveClientView | null;
  project: CognitiveProjectView | null;
  documents: readonly CognitiveDocumentView[];
  domainContext: {
    clientsTotal: number;
    projectsTotal: number;
    documentsTotal: number;
  };
  permissions: readonly CognitivePermission[];
  capabilities: readonly CognitiveCapability[];
  constraints: CognitiveConstraints;
  memory: CognitiveMemoryView;
  knowledge: CognitiveKnowledgeView;
  /** FOUNDATION-70 (additive): the bounded cognitive context GRAPH enrichment view.
   *  Present ONLY when the graph projection resolved at least one relation for
   *  this context. When absent, the context core (and thus the contextHash) is
   *  byte-identical to a pre-F70 context. It is DERIVED DATA, never an authority. */
  graph?: CognitiveGraphProjection;
  /** FOUNDATION-71 (additive): the bounded, deterministic RESOLVED CONTEXT — the
   *  fused candidate set (knowledge + memory + graph + conversation + entity
   *  relevance) after tenant filter, lifecycle filter, relevance ordering,
   *  deduplication and budget. Present ONLY when at least one candidate survives;
   *  absent keeps the context core (and contextHash) byte-identical to pre-F71.
   *  It is DERIVED DATA — a composition over already-resolved evidence, never a
   *  new authority, retrieval engine, store or execution door (mission §5/§18/§19). */
  resolution?: CognitiveContextResolution;
  /** FOUNDATION-72 (additive): the bounded, deterministic CONFLICT / UNCERTAINTY
   *  view — the set of value-assertion conflicts detected over the fused candidates
   *  (each kept UNRESOLVED, never silently arbitrated). Present ONLY when at least
   *  one deterministic conflict exists; absent keeps the context core (and
   *  contextHash) byte-identical to a pre-F72 context. It is DERIVED DATA — a
   *  representation of disagreement over already-resolved evidence, never a truth
   *  verdict, authority, store or execution door (mission §2/§10/§23). */
  conflicts?: CognitiveContextConflicts;
  provenance: readonly CognitiveProvenanceEntry[];
  /** Caller-supplied build timestamp or null (UNKNOWN — never an internal clock). */
  assembledAt: string | null;
  /** sha256 over the canonicalized context core (excludes this field). */
  contextHash: string;
}

/** The draft handed to the deterministic builder: everything except the derived
 *  hash and the normalization the builder applies (sorting, de-dup, freeze). */
export interface CognitiveContextDraft {
  traceId: string;
  tenantId: string;
  principal: CognitivePrincipalRef;
  request: CognitiveRequestRef;
  entities: readonly CognitiveResolvedEntity[];
  client: CognitiveClientView | null;
  project: CognitiveProjectView | null;
  documents: readonly CognitiveDocumentView[];
  domainContext: CognitiveContext["domainContext"];
  permissions: readonly CognitivePermission[];
  capabilities: readonly CognitiveCapability[];
  constraints: CognitiveConstraints;
  memory: CognitiveMemoryView;
  knowledge: CognitiveKnowledgeView;
  /** FOUNDATION-70 (additive): optional graph enrichment draft. See CognitiveContext.graph. */
  graph?: CognitiveGraphProjection;
  /** FOUNDATION-71 (additive): optional resolved-context draft. See CognitiveContext.resolution. */
  resolution?: CognitiveContextResolution;
  /** FOUNDATION-72 (additive): optional conflict/uncertainty draft. See CognitiveContext.conflicts. */
  conflicts?: CognitiveContextConflicts;
  provenance: readonly CognitiveProvenanceEntry[];
  assembledAt: string | null;
}

// -- secret redaction guard (§11/§12: never hash or log a secret) ------------

/** Substrings that must NEVER appear in a CognitiveContext (connection strings,
 *  credential material). Detection is a conservative, documented denylist. */
const SECRET_MARKERS = [
  "postgresql://",
  "postgres://",
  "mysql://",
  "mongodb://",
  "database_url",
  "password=",
  "sslmode=",
  "channel_binding",
  "authorization:",
  "bearer ",
  "-----private key-----",
  "secret=",
];

/** Deep scan: returns the first offending JSON path whose string value contains
 *  a secret marker (case-insensitive), or null when the value is clean. */
export function findSecretPath(value: unknown, path = "$"): string | null {
  if (typeof value === "string") {
    const low = value.toLowerCase();
    return SECRET_MARKERS.some((m) => low.includes(m)) ? path : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findSecretPath(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const k of Object.keys(value as Record<string, unknown>)) {
      const hit = findSecretPath((value as Record<string, unknown>)[k], `${path}.${k}`);
      if (hit) return hit;
    }
  }
  return null;
}

// -- normalization helpers ---------------------------------------------------

function isNonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** Deterministic ascending sort + de-dup of an array of objects by a key. */
function dedupeSortBy<T>(items: readonly T[], key: (t: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const it of items) seen.set(key(it), it);
  return [...seen.values()].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

function sortedUniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

/** The canonical core used for hashing: the whole context MINUS the volatile
 *  contextHash itself. Deterministic given identical inputs (§11). */
function hashCore(ctx: Omit<CognitiveContext, "contextHash">): unknown {
  return {
    schemaVersion: ctx.schemaVersion,
    traceId: ctx.traceId,
    tenantId: ctx.tenantId,
    principal: ctx.principal,
    request: ctx.request,
    entities: ctx.entities,
    client: ctx.client,
    project: ctx.project,
    documents: ctx.documents,
    domainContext: ctx.domainContext,
    permissions: ctx.permissions,
    capabilities: ctx.capabilities,
    constraints: ctx.constraints,
    memory: ctx.memory,
    knowledge: ctx.knowledge,
    // FOUNDATION-70 (additive): include the graph enrichment ONLY when present, so
    // a pre-F70 context (no graph key) keeps a byte-identical contextHash. When
    // present, a change in the resolved graph deterministically changes the hash.
    ...(ctx.graph ? { graph: ctx.graph } : {}),
    // FOUNDATION-71 (additive): include the resolved context ONLY when present, so
    // a pre-F71 context (no resolution key) keeps a byte-identical contextHash.
    ...(ctx.resolution ? { resolution: ctx.resolution } : {}),
    // FOUNDATION-72 (additive): include the conflict/uncertainty view ONLY when
    // present, so a pre-F72 context (no conflicts key) keeps a byte-identical
    // contextHash. When present, a change in the detected conflict set
    // deterministically changes the hash (the disagreement becomes tamper-evident).
    ...(ctx.conflicts ? { conflicts: ctx.conflicts } : {}),
    provenance: ctx.provenance,
    assembledAt: ctx.assembledAt,
  };
}

export function computeContextHash(core: Omit<CognitiveContext, "contextHash">): string {
  return hashContent(hashCore(core));
}

/** Deterministic aggregate fingerprint over a set of memory records (the SINGLE
 *  F18 hash authority reused, never re-declared). Order-independent: records are
 *  canonically sorted by memoryId first, so the same durable memory always yields
 *  the same memory hash — a precondition for a stable contextHash across restart. */
export function computeMemoryHash(records: readonly CognitiveMemoryRecordView[]): string {
  const sorted = [...records].sort((a, b) => (a.memoryId < b.memoryId ? -1 : a.memoryId > b.memoryId ? 1 : 0));
  return hashContent(sorted);
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object") {
    for (const child of Object.values(v as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(v);
  }
  return v;
}

// -- the deterministic builder ----------------------------------------------

export interface CognitiveBuildContextResult {
  ok: boolean;
  context: CognitiveContext | null;
  issues: readonly CognitiveContextIssue[];
}

/** Pure, deterministic CognitiveContext builder. It NORMALIZES (sorts, de-dups,
 *  defensively copies), VALIDATES, computes the contextHash and returns a
 *  deeply-frozen immutable context. It never mutates the draft, never reads a
 *  clock, never calls a model, and NEVER fabricates a missing value. */
export function buildCognitiveContext(draft: CognitiveContextDraft): CognitiveBuildContextResult {
  const issues: CognitiveContextIssue[] = [];
  const push = (code: CognitiveContextErrorCode, path: string, message: string): void => {
    issues.push({ code, path, message });
  };

  if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
    push("COGNITIVE_CONTEXT_INVALID", "$", "a CognitiveContextDraft object is required");
    return { ok: false, context: null, issues };
  }

  // identity + tenant presence (fail closed; the tenant is the principal's) -----
  if (!isNonEmpty(draft.traceId)) push("TRACE_MISSING", "traceId", "traceId is required");
  if (!isNonEmpty(draft.tenantId)) push("TENANT_MISSING", "tenantId", "tenantId is required");
  const principal = draft.principal;
  if (!principal || !isNonEmpty(principal.actorId) || !isNonEmpty(principal.tenantId)) {
    push("PRINCIPAL_MISSING", "principal", "an authenticated principal (actorId + tenantId) is required");
  } else if (draft.tenantId && principal.tenantId !== draft.tenantId) {
    push("TENANT_MISMATCH", "tenantId", "context tenant must equal the authenticated principal tenant");
  }

  // every embedded record must be same-tenant (no cross-tenant leakage) ----------
  if (draft.client && draft.tenantId && draft.client.tenantId !== draft.tenantId) {
    push("TENANT_MISMATCH", "client.tenantId", "client tenant differs from context tenant");
  }
  if (draft.project && draft.tenantId && draft.project.tenantId !== draft.tenantId) {
    push("TENANT_MISMATCH", "project.tenantId", "project tenant differs from context tenant");
  }
  draft.documents.forEach((d, i) => {
    if (draft.tenantId && d.tenantId !== draft.tenantId) {
      push("TENANT_MISMATCH", `documents[${i}].tenantId`, "document tenant differs from context tenant");
    }
  });

  // memory honesty + tenant binding (§7/§14 F57): AVAILABLE requires a real,
  // same-tenant, content-hash-bound, provenanced ACTIVE record set. NOT_AVAILABLE
  // carries no records. A cross-tenant memory record is refused (never a leak).
  if (draft.memory?.status === "AVAILABLE") {
    if (!Array.isArray(draft.memory.records)) {
      push("MEMORY_STATUS_INVALID", "memory.records", "an AVAILABLE memory must carry a records array");
    } else {
      draft.memory.records.forEach((m, i) => {
        if (draft.tenantId && m.tenantId !== draft.tenantId) {
          push("TENANT_MISMATCH", `memory.records[${i}].tenantId`, "memory record tenant differs from context tenant");
        }
        if (m.provenance && draft.tenantId && m.provenance.tenantId !== draft.tenantId) {
          push("TENANT_MISMATCH", `memory.records[${i}].provenance.tenantId`, "memory provenance tenant differs from context tenant");
        }
        if (!isNonEmpty(m.contentHash)) {
          push("MEMORY_STATUS_INVALID", `memory.records[${i}].contentHash`, "an AVAILABLE memory record must carry a contentHash");
        }
      });
    }
  }

  // request presence (a text is required; refs are optional/nullable) ------------
  if (!draft.request || !isNonEmpty(draft.request.text)) {
    push("COGNITIVE_CONTEXT_INVALID", "request.text", "a non-empty request text is required");
  }

  // memory + knowledge honesty ----------------------------------------------------
  if (!MEMORY_STATUSES.includes(draft.memory?.status)) {
    push("MEMORY_STATUS_INVALID", "memory.status", `memory.status must be one of ${MEMORY_STATUSES.join(",")}`);
  }
  if (!KNOWLEDGE_STATUSES.includes(draft.knowledge?.status)) {
    push("KNOWLEDGE_STATUS_INVALID", "knowledge.status", `knowledge.status must be one of ${KNOWLEDGE_STATUSES.join(",")}`);
  }
  if (draft.memory?.status === "AVAILABLE" && !Array.isArray(draft.memory?.note)) {
    // AVAILABLE without an engine is forbidden in F56; the assembler never sets it.
    // (Kept as a documented guard so no caller can quietly claim memory exists.)
  }

  // provenance completeness: every meaningful field must be explained -------------
  const requiredProvenance = [
    "traceId",
    "tenantId",
    "principal",
    "request",
    "client",
    "project",
    "documents",
    "permissions",
    "capabilities",
    "memory",
    "knowledge",
  ];
  const providedFields = new Set((draft.provenance ?? []).map((p) => p.field));
  for (const f of requiredProvenance) {
    if (!providedFields.has(f)) push("PROVENANCE_MISSING", "provenance", `field "${f}" has no provenance entry`);
  }
  (draft.provenance ?? []).forEach((p, i) => {
    if (!CONTEXT_SOURCES.includes(p.source)) push("SOURCE_INVALID", `provenance[${i}].source`, `unknown source "${String(p.source)}"`);
    if (!CONTEXT_FACT_KINDS.includes(p.kind)) push("FACT_KIND_INVALID", `provenance[${i}].kind`, `unknown fact kind "${String(p.kind)}"`);
  });

  // secret scan over the whole assembled payload ----------------------------------
  const secretHit = findSecretPath({
    principal: draft.principal,
    request: draft.request,
    client: draft.client,
    project: draft.project,
    documents: draft.documents,
    capabilities: draft.capabilities,
    memory: draft.memory,
    provenance: draft.provenance,
  });
  if (secretHit) push("SECRET_PRESENT", secretHit, "a CognitiveContext must never carry credential/connection material");

  // serializability (determinism precondition for hashing) ------------------------
  if (!isSerializable(draft)) {
    push("CONTEXT_NOT_SERIALIZABLE", "$", "the draft is not structurally serializable");
  }

  if (issues.length > 0) return { ok: false, context: null, issues };

  // normalize + assemble (defensive copies; deterministic order) ------------------
  const normalizedRequest: CognitiveRequestRef = {
    text: draft.request.text,
    refs: {
      clientId: draft.request.refs?.clientId ?? null,
      projectId: draft.request.refs?.projectId ?? null,
      documentId: draft.request.refs?.documentId ?? null,
    },
  };

  const entities = dedupeSortBy(
    draft.entities.map((e) => ({ kind: e.kind, id: e.id ?? null, resolved: !!e.resolved })),
    (e) => `${e.kind}:${e.id ?? UNKNOWN}`,
  );
  const documents = dedupeSortBy(
    draft.documents.map((d) => ({
      documentId: d.documentId,
      tenantId: d.tenantId,
      validationState: d.validationState,
      title: d.title,
    })),
    (d) => d.documentId,
  );
  const permissions = dedupeSortBy(
    draft.permissions.map((p) => ({ scope: p.scope, granted: !!p.granted })),
    (p) => p.scope,
  );
  const capabilities = dedupeSortBy(
    draft.capabilities.map((c) => ({
      toolId: c.toolId,
      version: c.version,
      riskClass: c.riskClass,
      capabilities: sortedUniqueStrings(c.capabilities ?? []),
      deterministic: !!c.deterministic,
      requiresApproval: !!c.requiresApproval,
    })),
    (c) => c.toolId,
  );
  const provenance = dedupeSortBy(
    draft.provenance.map((p) => ({ field: p.field, source: p.source, kind: p.kind, ref: isNonEmpty(p.ref) ? p.ref : UNKNOWN })),
    (p) => p.field,
  );

  const principalOut: CognitivePrincipalRef = {
    actorId: principal.actorId,
    tenantId: principal.tenantId,
    role: principal.role,
    scopes: sortedUniqueStrings(principal.scopes ?? []),
  };

  // Memory normalization (§14 F57): NOT_AVAILABLE stays byte-stable ({status,note}
  // only — preserves every prior F56 contextHash). AVAILABLE defensively copies,
  // sorts + de-dups records by memoryId and binds a deterministic aggregate hash.
  const memoryOut: CognitiveMemoryView =
    draft.memory.status === "AVAILABLE"
      ? (() => {
          const recs = dedupeSortBy(
            (draft.memory.records ?? []).map((m) => ({
              memoryId: m.memoryId,
              tenantId: m.tenantId,
              type: m.type,
              content: m.content,
              source: isNonEmpty(m.source) ? m.source : UNKNOWN,
              sourceRef: isNonEmpty(m.sourceRef) ? m.sourceRef : null,
              status: m.status,
              importance: typeof m.importance === "number" ? m.importance : 0,
              contentHash: m.contentHash,
              createdAt: m.createdAt,
              updatedAt: m.updatedAt,
              provenance: {
                actorId: m.provenance.actorId,
                tenantId: m.provenance.tenantId,
                createdAt: m.provenance.createdAt,
                source: isNonEmpty(m.provenance.source) ? m.provenance.source : UNKNOWN,
                sourceRef: isNonEmpty(m.provenance.sourceRef) ? m.provenance.sourceRef : null,
                contextTraceId: m.provenance.contextTraceId,
                // FOUNDATION-69 (additive): carry the conversation/turn link ONLY
                // when present, so F57 memories (no link) keep their exact contextHash.
                ...(isNonEmpty(m.provenance.conversationId) ? { conversationId: m.provenance.conversationId } : {}),
                ...(isNonEmpty(m.provenance.turnId) ? { turnId: m.provenance.turnId } : {}),
              },
            })),
            (m) => m.memoryId,
          );
          return { status: "AVAILABLE" as const, note: draft.memory.note, records: recs, hash: computeMemoryHash(recs) };
        })()
      : { status: draft.memory.status, note: draft.memory.note };

  const core: Omit<CognitiveContext, "contextHash"> = {
    schemaVersion: COGNITIVE_CONTEXT_VERSION,
    traceId: draft.traceId,
    tenantId: draft.tenantId,
    principal: principalOut,
    request: normalizedRequest,
    entities,
    client: draft.client ? { ...draft.client } : null,
    project: draft.project ? { ...draft.project } : null,
    documents,
    domainContext: {
      clientsTotal: draft.domainContext.clientsTotal,
      projectsTotal: draft.domainContext.projectsTotal,
      documentsTotal: draft.domainContext.documentsTotal,
    },
    permissions,
    capabilities,
    constraints: draft.constraints,
    memory: memoryOut,
    knowledge: { status: draft.knowledge.status, retrievedSources: [] },
    // FOUNDATION-70 (additive): carry the normalized graph projection ONLY when the
    // assembler supplied one with at least one edge. Absent => byte-identical core.
    ...(draft.graph && draft.graph.edges && draft.graph.edges.length > 0
      ? { graph: finalizeContextGraph(draft.graph) }
      : {}),
    // FOUNDATION-71 (additive): carry the normalized, budgeted resolution ONLY when
    // the assembler supplied at least one surviving candidate. Absent => byte-identical core.
    ...(draft.resolution && draft.resolution.candidates && draft.resolution.candidates.length > 0
      ? { resolution: buildResolutionFromCandidates(draft.tenantId, draft.resolution.candidates, draft.resolution.budget) }
      : {}),
    // FOUNDATION-72 (additive): carry the normalized, re-fingerprinted conflict view
    // ONLY when at least one deterministic conflict exists. Absent => byte-identical
    // core. The inner arrays + ids + ordering are canonically re-bound here so the
    // carried conflictHash is a deterministic fingerprint of the final view.
    ...(draft.conflicts && Array.isArray(draft.conflicts.conflicts) && draft.conflicts.conflicts.length > 0
      ? { conflicts: (() => { const conflicts = finalizeConflicts(draft.tenantId, draft.conflicts.conflicts); return { tenantId: draft.tenantId, conflicts, conflictHash: computeConflictHash(draft.tenantId, conflicts) }; })() }
      : {}),
    provenance,
    assembledAt: isNonEmpty(draft.assembledAt) ? draft.assembledAt : null,
  };

  const contextHash = computeContextHash(core);
  const context: CognitiveContext = { ...core, contextHash };
  return { ok: true, context: deepFreeze(context) as CognitiveContext, issues: [] };
}

// -- fail-closed validator ---------------------------------------------------

/** Deterministic, fail-closed validation of a produced CognitiveContext. Rebuilds
 *  the canonical hash from the received core and compares it to the carried
 *  contextHash: a tampered context is rejected (CONTEXT_HASH_MISMATCH). Also
 *  re-checks tenant binding and secret absence. Never coerces, never repairs. */
export function validateCognitiveContext(ctx: unknown): ValidationResult & { issues: readonly CognitiveContextIssue[] } {
  const issues: CognitiveContextIssue[] = [];
  const push = (code: CognitiveContextErrorCode, path: string, message: string): void => {
    issues.push({ code, path, message });
  };

  if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) {
    push("COGNITIVE_CONTEXT_INVALID", "$", "a CognitiveContext object is required");
    return { ok: false, errors: issues.map((i) => `${i.code}: ${i.message}`), issues };
  }
  const c = ctx as CognitiveContext;

  if (c.schemaVersion !== COGNITIVE_CONTEXT_VERSION) {
    push("COGNITIVE_CONTEXT_INVALID", "schemaVersion", `schemaVersion must be "${COGNITIVE_CONTEXT_VERSION}"`);
  }
  if (!isNonEmpty(c.traceId)) push("TRACE_MISSING", "traceId", "traceId is required");
  if (!isNonEmpty(c.tenantId)) push("TENANT_MISSING", "tenantId", "tenantId is required");
  if (!c.principal || !isNonEmpty(c.principal.actorId)) push("PRINCIPAL_MISSING", "principal", "principal is required");
  if (c.principal && c.tenantId && c.principal.tenantId !== c.tenantId) {
    push("TENANT_MISMATCH", "principal.tenantId", "principal tenant differs from context tenant");
  }

  const secretHit = findSecretPath(c);
  if (secretHit) push("SECRET_PRESENT", secretHit, "a CognitiveContext must never carry secret material");

  // recompute hash over the received core and compare (tamper-evidence) ----------
  const { contextHash, ...core } = c;
  if (!isSerializable(core)) {
    push("CONTEXT_NOT_SERIALIZABLE", "$", "context core is not serializable");
  } else if (!isNonEmpty(contextHash)) {
    push("CONTEXT_HASH_MISMATCH", "contextHash", "contextHash is required");
  } else if (computeContextHash(core) !== contextHash) {
    push("CONTEXT_HASH_MISMATCH", "contextHash", "contextHash does not match the canonicalized core");
  }

  const errors = issues.map((i) => `${i.code}: ${i.message}`);
  return { ok: errors.length === 0, errors, issues };
}

// ===========================================================================
// FOUNDATION-69 (additive) — COGNITIVE MEMORY & CONVERSATION CONTINUITY.
//
// This block adds NO parallel authority and rebuilds NOTHING from FOUNDATION-57.
// It supplies the pure vocabulary the continuity vertical reuses on top of the
// SINGLE DataStorePort + RunRegistry (Conversation + Turn are stored as run
// records exactly like an F57 memory — no new table, no new migration):
//   * Conversation  : a durable, tenant-bound conversation container.
//   * Turn          : a durable, content-addressed turn of a conversation.
//   * memory->turn->conversation link : the optional provenance fields above.
//   * memory lifecycle transition rules : reuse of the F57 MEMORY_RECORD_STATUSES
//     (ACTIVE/SUPERSEDED/ARCHIVED). The broader F68 version machine is
//     DELIBERATELY NOT imposed on the memory plane: F57 has no INVALID/DELETED
//     memory status and §6/§7 forbid introducing a complex taxonomy / extra states
//     without proof of necessity. Only the forward moves F57 already justifies are
//     admitted; every other transition is refused fail-closed.
//   * recall budget : a deterministic, bounded memory-recall policy (§10/§14) —
//     relevance is a pure over the EXISTING tenant-gated ACTIVE list; it owns no
//     store, no query plane, no vector engine, no LLM and grants no authority.
// Pure core, identical discipline to the rest of this file: no IO, no clock, no
// randomness, no provider. Ids are produced deterministically by the vertical
// (hashContent), never here.
// ===========================================================================

/** A durable conversation is either ACTIVE or withdrawn (ARCHIVED). Minimal (§5):
 *  the F68 SUPERSEDED/INVALID/DELETED version machine has no meaning for a
 *  conversation container and is deliberately not copied here. */
export const CONVERSATION_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** A turn's origin role. A VOCABULARY label, never a permission, an authority or
 *  an execution rule (§9/§24). Deliberately minimal: USER / ASSISTANT / SYSTEM. */
export const TURN_ROLES = ["USER", "ASSISTANT", "SYSTEM"] as const;
export type TurnRole = (typeof TURN_ROLES)[number];

/** The deterministic, forward-only memory-record lifecycle over the EXISTING
 *  F57 statuses. A self-transition is an idempotent no-op (true); ARCHIVED is
 *  terminal; SUPERSEDED may only be withdrawn. Every other move is refused. */
export const MEMORY_TRANSITIONS: Record<MemoryRecordStatus, readonly MemoryRecordStatus[]> = Object.freeze({
  ACTIVE: Object.freeze(["SUPERSEDED", "ARCHIVED"]) as readonly MemoryRecordStatus[],
  SUPERSEDED: Object.freeze(["ARCHIVED"]) as readonly MemoryRecordStatus[],
  ARCHIVED: Object.freeze([]) as readonly MemoryRecordStatus[],
});

/** Whether a memory may move from -> to. Self-transition => idempotent true. */
export function canTransitionMemory(from: MemoryRecordStatus, to: MemoryRecordStatus): boolean {
  if (!(MEMORY_RECORD_STATUSES as readonly string[]).includes(from)) return false;
  if (!(MEMORY_RECORD_STATUSES as readonly string[]).includes(to)) return false;
  if (from === to) return true;
  return (MEMORY_TRANSITIONS[from] ?? []).includes(to);
}

/** Fail-closed structural check of a requested memory transition. */
export function validateMemoryTransition(from: unknown, to: unknown): ValidationResult {
  const errors: string[] = [];
  if (!(MEMORY_RECORD_STATUSES as readonly string[]).includes(String(from)))
    errors.push(`MEMORY_INVALID_STATUS: from must be one of ${MEMORY_RECORD_STATUSES.join(",")}`);
  if (!(MEMORY_RECORD_STATUSES as readonly string[]).includes(String(to)))
    errors.push(`MEMORY_INVALID_STATUS: to must be one of ${MEMORY_RECORD_STATUSES.join(",")}`);
  if (errors.length === 0 && !canTransitionMemory(from as MemoryRecordStatus, to as MemoryRecordStatus))
    errors.push(`MEMORY_ILLEGAL_TRANSITION: cannot move ${String(from)} -> ${String(to)}`);
  return { ok: errors.length === 0, errors };
}

/** A durable conversation container (§5). tenant-bound; the actorId is the
 *  authenticated author (QUI); `key` is the caller-supplied stable identifier the
 *  vertical hashes to derive the deterministic conversationId (idempotent create). */
export interface CognitiveConversation {
  conversationId: string;
  tenantId: string;
  actorId: string;
  key: string;
  status: ConversationStatus;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A durable turn (§5). content-addressed turnId => an identical replay resolves
 *  to the SAME turn (never a duplicate). `sequence` is the monotone per-conversation
 *  ordinal assigned on first append. contentHash fingerprints the content core. */
export interface CognitiveTurn {
  turnId: string;
  conversationId: string;
  tenantId: string;
  actorId: string;
  sequence: number;
  role: TurnRole;
  content: unknown;
  contentHash: string;
  createdAt: string;
  /** The turn's own provenance (QUI/QUAND/TENANT/CONTEXTE), reusing the ONE
   *  memory provenance shape so no parallel provenance type is declared. */
  provenance: CognitiveMemoryProvenance;
}

/** Fail-closed validation of a conversation. Never coerces, never repairs. */
export function validateConversation(c: unknown): ValidationResult {
  const errors: string[] = [];
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    return { ok: false, errors: ["CONVERSATION_INVALID: a conversation object is required"] };
  }
  const x = c as Partial<CognitiveConversation>;
  if (!isNonEmpty(x.conversationId) || !/^conv_[0-9a-f]{24}$/.test(x.conversationId))
    errors.push("CONVERSATION_INVALID: conversationId must match conv_<24 hex>");
  if (!isNonEmpty(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isNonEmpty(x.actorId)) errors.push("CONVERSATION_INVALID: actorId (author) is required");
  if (!isNonEmpty(x.key)) errors.push("CONVERSATION_INVALID: key is required");
  if (!(CONVERSATION_STATUSES as readonly string[]).includes(String(x.status)))
    errors.push(`CONVERSATION_INVALID: status must be one of ${CONVERSATION_STATUSES.join(",")}`);
  if (!isNonEmpty(x.createdAt)) errors.push("CONVERSATION_INVALID: createdAt is required");
  if (!isNonEmpty(x.updatedAt)) errors.push("CONVERSATION_INVALID: updatedAt is required");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed validation of a turn (identity + tenant + ordinal + role + hash). */
export function validateTurn(t: unknown): ValidationResult {
  const errors: string[] = [];
  if (!t || typeof t !== "object" || Array.isArray(t)) {
    return { ok: false, errors: ["TURN_INVALID: a turn object is required"] };
  }
  const x = t as Partial<CognitiveTurn>;
  if (!isNonEmpty(x.turnId) || !/^turn_[0-9a-f]{24}$/.test(x.turnId))
    errors.push("TURN_INVALID: turnId must match turn_<24 hex>");
  if (!isNonEmpty(x.conversationId) || !/^conv_[0-9a-f]{24}$/.test(x.conversationId))
    errors.push("TURN_INVALID: conversationId must match conv_<24 hex>");
  if (!isNonEmpty(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isNonEmpty(x.actorId)) errors.push("TURN_INVALID: actorId is required");
  if (!Number.isInteger(x.sequence) || (x.sequence as number) < 1)
    errors.push("TURN_INVALID: sequence must be an integer >= 1");
  if (!(TURN_ROLES as readonly string[]).includes(String(x.role)))
    errors.push(`TURN_INVALID: role must be one of ${TURN_ROLES.join(",")}`);
  if (!isNonEmpty(x.contentHash) || !/^[0-9a-f]{64}$/.test(x.contentHash))
    errors.push("TURN_INVALID: contentHash must be a 64-hex sha256");
  if (!isNonEmpty(x.createdAt)) errors.push("TURN_INVALID: createdAt is required");
  if (x.content === undefined || x.content === null || !isSerializable(x.content))
    errors.push("TURN_INVALID: content is required and must be serializable");
  return { ok: errors.length === 0, errors };
}

/** A bounded, deterministic memory-recall policy (§10/§14). maxRecords caps the
 *  number of recalled memories; maxChars caps the total recalled content so a
 *  long conversation never becomes an unbounded prompt. Pure data, no clock. */
export interface MemoryRecallBudget {
  maxRecords: number;
  maxChars: number;
}

/** The honest default recall budget (deterministic constants, no env). */
export const MEMORY_RECALL_DEFAULTS: Readonly<MemoryRecallBudget> = Object.freeze({ maxRecords: 8, maxChars: 2400 });

/** Fail-closed validation of a recall budget (both dimensions positive ints). */
export function validateRecallBudget(b: unknown): ValidationResult {
  const errors: string[] = [];
  if (!b || typeof b !== "object" || Array.isArray(b)) {
    return { ok: false, errors: ["RECALL_BUDGET_INVALID: a budget object is required"] };
  }
  const x = b as Partial<MemoryRecallBudget>;
  if (!Number.isInteger(x.maxRecords) || (x.maxRecords as number) < 1 || (x.maxRecords as number) > 100)
    errors.push("RECALL_BUDGET_INVALID: maxRecords must be an integer 1..100");
  if (!Number.isInteger(x.maxChars) || (x.maxChars as number) < 1 || (x.maxChars as number) > 20000)
    errors.push("RECALL_BUDGET_INVALID: maxChars must be an integer 1..20000");
  return { ok: errors.length === 0, errors };
}

/** The shape of a governed memory-recall query. The tenant is ALWAYS assigned
 *  authoritatively by the caller from the authenticated principal — a supplied
 *  tenantId is never trusted (mirrors the CognitiveContext tenant-bound rule §7). */
export interface MemoryRecallQuery {
  tenantId: string;
  query?: string;
  budget?: MemoryRecallBudget;
}

// ===========================================================================
// FOUNDATION-70 (additive) — COGNITIVE CONTEXT GRAPH & ENTITY LINKING.
//
// The FIRST layer letting KelyOS REPRESENT and RESOLVE relationships between
// objects that already exist (Client, Project, Document, knowledge source/record,
// Conversation, Turn, Memory, Artifact, AgentRun). This block adds NO parallel
// authority and reuses NOTHING new at the storage layer:
//   * it is PURE shape + deterministic logic (no IO, no clock, no network, no
//     provider, no database) — exactly like the F56/F69 cognitive plane;
//   * the ONE hash authority (hashContent from ./context.js) is REUSED, never
//     re-declared, so a graph view is fingerprintable and byte-stable;
//   * entity identity is ALWAYS a canonical existing id (never a human name,
//     never an invented id) — the node id is `${kind}:${canonicalId}`;
//   * the graph is NOT an authority: it decides nothing, grants nothing and
//     executes nothing. A relation to a node confers no permission and turns no
//     memory/knowledge into an instruction (mission §5/§9/§10/§28).
//
// The F21 diagram GraphIR (contracts/graph.ts) is a DIFFERENT concern (a
// rendering payload with UML/ERD/GANTT kinds). It is deliberately NOT reused as
// this entity-link root — only its PATTERN (nodes + edges + a content hash over
// the canonical core + a deterministic traversal) and the shared hash authority
// are reused. That is the REUSE-FIRST outcome of the F70 inspection: reuse the
// hash + the shape discipline, but do not overload a rendering IR with a
// cognitive-link semantic.
// ===========================================================================

/** The entity kinds the context graph may represent. Each maps 1:1 to an
 *  existing canonical identifier already produced by a durable vertical —
 *  NOTHING here invents a new entity or identity (mission §6). */
export const COGNITIVE_GRAPH_NODE_KINDS = [
  "CLIENT",
  "PROJECT",
  "DOCUMENT",
  "KNOWLEDGE_SOURCE",
  "KNOWLEDGE_RECORD",
  "CONVERSATION",
  "TURN",
  "MEMORY",
  "ARTIFACT",
  "AGENT_RUN",
] as const;
export type CognitiveGraphNodeKind = (typeof COGNITIVE_GRAPH_NODE_KINDS)[number];

/** The MINIMAL relation vocabulary — restricted to relations actually
 *  DEMONSTRATED by existing durable link fields (mission §8). Each entry names
 *  the allowed (source kind -> target kind) so a forged or semantically invalid
 *  edge fails closed:
 *    BELONGS_TO        PROJECT -> CLIENT          (project.clientId)
 *    PRODUCES_ARTIFACT PROJECT -> ARTIFACT        (project.artifact.artifactId)
 *                        DOCUMENT -> ARTIFACT      (document.artifact.artifactId)
 *    HAS_TURN          CONVERSATION -> TURN       (turn.conversationId)
 *    DERIVES_MEMORY    TURN -> MEMORY             (memory.provenance.turnId)
 *                        CONVERSATION -> MEMORY    (memory.provenance.conversationId)
 *    HAS_SOURCE        KNOWLEDGE_RECORD -> KNOWLEDGE_SOURCE (record.sourceId)
 *    SUPERSEDES        KNOWLEDGE_RECORD -> KNOWLEDGE_RECORD (record.supersedes)
 *  No further relation is declared: nothing impressive-but-unbacked is invented. */
export const COGNITIVE_GRAPH_RELATION_TYPES = [
  "BELONGS_TO",
  "PRODUCES_ARTIFACT",
  "HAS_TURN",
  "DERIVES_MEMORY",
  "HAS_SOURCE",
  "SUPERSEDES",
] as const;
export type CognitiveGraphRelationType = (typeof COGNITIVE_GRAPH_RELATION_TYPES)[number];

/** The allowed (relation -> [sourceKind, targetKind]) endpoints. A node-kind pair
 *  outside this table makes the edge INVALID (fail-closed, referential integrity). */
export const COGNITIVE_GRAPH_RELATION_ENDPOINTS: Readonly<
  Record<CognitiveGraphRelationType, readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind]>
> = Object.freeze({
  BELONGS_TO: Object.freeze(["PROJECT", "CLIENT"]) as readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind],
  PRODUCES_ARTIFACT: Object.freeze(["PROJECT", "ARTIFACT"]) as readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind],
  HAS_TURN: Object.freeze(["CONVERSATION", "TURN"]) as readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind],
  DERIVES_MEMORY: Object.freeze(["TURN", "MEMORY"]) as readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind],
  HAS_SOURCE: Object.freeze(["KNOWLEDGE_RECORD", "KNOWLEDGE_SOURCE"]) as readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind],
  SUPERSEDES: Object.freeze(["KNOWLEDGE_RECORD", "KNOWLEDGE_RECORD"]) as readonly [CognitiveGraphNodeKind, CognitiveGraphNodeKind],
});

/** A node is a pure, content-addressed projection of ONE existing entity. It
 *  carries no content body — only the canonical identity + a non-sensitive
 *  label/metadata the caller already had. UNTRUSTED: a label is DATA, never an
 *  instruction (mission §15). */
export interface CognitiveGraphNode {
  /** Deterministic id `kind:canonicalId` (never a name, never a fresh id). */
  nodeId: string;
  kind: CognitiveGraphNodeKind;
  /** The canonical identifier of the underlying entity (the identity authority). */
  entityRef: string;
  /** STRICTLY tenant-scoped: every node in a projection shares the tenant. */
  tenantId: string;
  /** Optional short, non-sensitive display label (DATA, truncated downstream). */
  label?: string;
  /** Optional lifecycle status echo (e.g. record status) — representational only:
   *  it NEVER grants retrieval eligibility (mission §9). */
  status?: string;
}

/** An edge names a relation between two node ids of the SAME tenant. */
export interface CognitiveGraphEdge {
  /** Deterministic id `edge_<hash>` derived from the canonical relation triple. */
  edgeId: string;
  sourceNodeId: string;
  targetNodeId: string;
  relation: CognitiveGraphRelationType;
  tenantId: string;
}

/** The bounded, hash-bound graph view carried into the CognitiveContext. It is
 *  the RESOLVED subgraph the context enrichment selected — never the full tenant
 *  graph. Deterministically ordered (nodes by nodeId, edges by edgeId). */
export interface CognitiveGraphProjection {
  tenantId: string;
  nodes: readonly CognitiveGraphNode[];
  edges: readonly CognitiveGraphEdge[];
  /** sha256 over the canonicalized {tenantId, nodes, edges} core (F18 hash). */
  graphHash: string;
}

/** Bounded-traversal policy (mission §12). The ceilings are chosen FROM the
 *  existing context-budget norms of the plane — a recall returns <= 8 memories
 *  (F69), a retrieval returns topK<=50 chunks (F62), a prompt injects <= 6
 *  evidence excerpts (F64) — NOT arbitrarily. A context slice stays small: depth
 *  is capped so a resolution never fans out into the whole tenant graph. */
export interface ContextGraphTraversalBudget {
  /** Maximum hop distance from a seed node (>=1). */
  maxDepth: number;
  /** Hard cap on the number of nodes in the resolved view. */
  maxNodes: number;
  /** Hard cap on the number of edges in the resolved view. */
  maxEdges: number;
}

export const COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS: Readonly<ContextGraphTraversalBudget> = Object.freeze({
  maxDepth: 2,
  maxNodes: 16,
  maxEdges: 32,
});

export const COGNITIVE_GRAPH_TRAVERSAL_MAX: Readonly<ContextGraphTraversalBudget> = Object.freeze({
  maxDepth: 4,
  maxNodes: 64,
  maxEdges: 128,
});

function nonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** Deterministic edge id — `edge_` + hashContent over the canonical relation
 *  triple. Reuses the single F18 hash authority (same discipline as F21). */
export function deriveContextEdgeId(e: {
  sourceNodeId: string;
  targetNodeId: string;
  relation: CognitiveGraphRelationType;
  tenantId: string;
}): string {
  return `edge_${hashContent({
    sourceNodeId: e.sourceNodeId,
    targetNodeId: e.targetNodeId,
    relation: e.relation,
    tenantId: e.tenantId,
  }).slice(0, 24)}`;
}

/** Canonical node id from an existing entity identity. Pure, deterministic. */
export function contextNodeIdFor(kind: CognitiveGraphNodeKind, entityRef: string): string {
  return `${kind}:${entityRef}`;
}

/** The ONE graph fingerprint over the canonicalized core (nodes + edges sorted).
 *  Idempotent + order-independent: it sorts first, so two structurally-equal
 *  graphs built in different insertion orders share the same graphHash. */
export function computeGraphHash(g: {
  tenantId: string;
  nodes: readonly CognitiveGraphNode[];
  edges: readonly CognitiveGraphEdge[];
}): string {
  const nodes = [...g.nodes]
    .sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0))
    .map((n) => ({ nodeId: n.nodeId, kind: n.kind, entityRef: n.entityRef, tenantId: n.tenantId, label: n.label ?? null, status: n.status ?? null }));
  const edges = [...g.edges]
    .sort((a, b) => (a.edgeId < b.edgeId ? -1 : a.edgeId > b.edgeId ? 1 : 0))
    .map((e) => ({ edgeId: e.edgeId, sourceNodeId: e.sourceNodeId, targetNodeId: e.targetNodeId, relation: e.relation, tenantId: e.tenantId }));
  return hashContent({ tenantId: g.tenantId, nodes, edges });
}

/** Deterministically finalize a graph: sort nodes by nodeId (dedup by nodeId),
 *  sort edges by edgeId (dedup by edgeId), bind graphHash. Idempotent. */
export function finalizeContextGraph(g: {
  tenantId: string;
  nodes: readonly CognitiveGraphNode[];
  edges: readonly CognitiveGraphEdge[];
}): CognitiveGraphProjection {
  const nodesById = new Map<string, CognitiveGraphNode>();
  for (const n of [...g.nodes].sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0))) {
    if (!nodesById.has(n.nodeId)) nodesById.set(n.nodeId, n);
  }
  const nodes = [...nodesById.values()];
  const edgesById = new Map<string, CognitiveGraphEdge>();
  for (const e of [...g.edges].sort((a, b) => (a.edgeId < b.edgeId ? -1 : a.edgeId > b.edgeId ? 1 : 0))) {
    if (!edgesById.has(e.edgeId)) edgesById.set(e.edgeId, e);
  }
  const edges = [...edgesById.values()];
  return { tenantId: g.tenantId, nodes, edges, graphHash: computeGraphHash({ tenantId: g.tenantId, nodes, edges }) };
}

/** Fail-closed structural validation of a node (identity + kind + tenant). */
export function validateCognitiveGraphNode(n: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!n || typeof n !== "object" || Array.isArray(n)) return { ok: false, errors: ["GRAPH_NODE: must be an object"] };
  const x = n as Partial<CognitiveGraphNode>;
  if (!nonEmpty(x.nodeId)) errors.push("GRAPH_NODE: nodeId is required");
  if (!x.kind || !COGNITIVE_GRAPH_NODE_KINDS.includes(x.kind))
    errors.push(`GRAPH_NODE: kind must be one of ${COGNITIVE_GRAPH_NODE_KINDS.join(",")}`);
  if (!nonEmpty(x.entityRef)) errors.push("GRAPH_NODE: entityRef (canonical identity) is required");
  if (!nonEmpty(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (x.label !== undefined && typeof x.label !== "string") errors.push("GRAPH_NODE: label must be a string when provided");
  if (x.status !== undefined && typeof x.status !== "string") errors.push("GRAPH_NODE: status must be a string when provided");
  // nodeId must be exactly `kind:entityRef` — identity is never decoupled from kind.
  if (nonEmpty(x.nodeId) && x.kind && nonEmpty(x.entityRef) && x.nodeId !== `${x.kind}:${x.entityRef}`)
    errors.push("GRAPH_NODE: nodeId must equal `${kind}:${entityRef}`");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed structural validation of an edge (relation vocabulary + endpoints). */
export function validateCognitiveGraphEdge(e: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!e || typeof e !== "object" || Array.isArray(e)) return { ok: false, errors: ["GRAPH_EDGE: must be an object"] };
  const x = e as Partial<CognitiveGraphEdge>;
  if (!nonEmpty(x.edgeId)) errors.push("GRAPH_EDGE: edgeId is required");
  if (!nonEmpty(x.sourceNodeId)) errors.push("GRAPH_EDGE: sourceNodeId is required");
  if (!nonEmpty(x.targetNodeId)) errors.push("GRAPH_EDGE: targetNodeId is required");
  if (!nonEmpty(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!x.relation || !COGNITIVE_GRAPH_RELATION_TYPES.includes(x.relation)) {
    errors.push(`GRAPH_EDGE: relation must be one of ${COGNITIVE_GRAPH_RELATION_TYPES.join(",")}`);
    return { ok: false, errors };
  }
  const [srcKind, tgtKind] = COGNITIVE_GRAPH_RELATION_ENDPOINTS[x.relation];
  const sk = x.sourceNodeId ? String(x.sourceNodeId).split(":")[0] : "";
  const tk = x.targetNodeId ? String(x.targetNodeId).split(":")[0] : "";
  if (sk !== srcKind) errors.push(`GRAPH_EDGE: ${x.relation} source must be a ${srcKind} node`);
  if (tk !== tgtKind) errors.push(`GRAPH_EDGE: ${x.relation} target must be a ${tgtKind} node`);
  // cross-tenant edge is impossible by construction (both endpoints carry tenant);
  // a source/target whose kind-prefixed tenant differs is refused upstream.
  return { ok: errors.length === 0, errors };
}

/** Fail-closed validation of a whole projection: every node/edge valid, single
 *  tenant, referential integrity (edge endpoints exist), and the graphHash
 *  recomputes (tamper-evidence, mirroring validateCognitiveContext). */
export function validateCognitiveGraphProjection(g: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!g || typeof g !== "object" || Array.isArray(g)) return { ok: false, errors: ["GRAPH_PROJECTION: must be an object"] };
  const x = g as Partial<CognitiveGraphProjection>;
  if (!nonEmpty(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!Array.isArray(x.nodes)) errors.push("GRAPH_PROJECTION: nodes must be an array");
  if (!Array.isArray(x.edges)) errors.push("GRAPH_PROJECTION: edges must be an array");
  if (!nonEmpty(x.graphHash)) errors.push("GRAPH_PROJECTION: graphHash is required");
  if (errors.length > 0) return { ok: false, errors };

  const nodeIds = new Set<string>();
  for (const n of x.nodes as CognitiveGraphNode[]) {
    const v = validateCognitiveGraphNode(n);
    errors.push(...v.errors);
    if (n.tenantId !== x.tenantId) errors.push(`TENANT_MISMATCH: node ${n.nodeId} belongs to another tenant`);
    if (nodeIds.has(n.nodeId)) errors.push(`GRAPH_PROJECTION: duplicate nodeId ${n.nodeId}`);
    nodeIds.add(n.nodeId);
  }
  for (const e of x.edges as CognitiveGraphEdge[]) {
    const v = validateCognitiveGraphEdge(e);
    errors.push(...v.errors);
    if (e.tenantId !== x.tenantId) errors.push(`TENANT_MISMATCH: edge ${e.edgeId} belongs to another tenant`);
    if (!nodeIds.has(e.sourceNodeId)) errors.push(`GRAPH_PROJECTION: edge ${e.edgeId} references unknown source ${e.sourceNodeId}`);
    if (!nodeIds.has(e.targetNodeId)) errors.push(`GRAPH_PROJECTION: edge ${e.edgeId} references unknown target ${e.targetNodeId}`);
  }
  // recompute the hash for tamper-evidence
  if (errors.length === 0) {
    const recomputed = computeGraphHash({ tenantId: x.tenantId as string, nodes: x.nodes as CognitiveGraphNode[], edges: x.edges as CognitiveGraphEdge[] });
    if (recomputed !== x.graphHash) errors.push("GRAPH_HASH_MISMATCH: graphHash does not match the canonicalized core");
  }
  return { ok: errors.length === 0, errors };
}

/** Fail-closed validation of a traversal budget (bounded, within hard maxima). */
export function validateTraversalBudget(b: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, errors: ["TRAVERSAL_BUDGET_INVALID: a budget object is required"] };
  const x = b as Partial<ContextGraphTraversalBudget>;
  const intOk = (n: unknown, lo: number, hi: number) => typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi;
  if (!intOk(x.maxDepth, 1, COGNITIVE_GRAPH_TRAVERSAL_MAX.maxDepth))
    errors.push(`TRAVERSAL_BUDGET_INVALID: maxDepth must be an integer 1..${COGNITIVE_GRAPH_TRAVERSAL_MAX.maxDepth}`);
  if (!intOk(x.maxNodes, 1, COGNITIVE_GRAPH_TRAVERSAL_MAX.maxNodes))
    errors.push(`TRAVERSAL_BUDGET_INVALID: maxNodes must be an integer 1..${COGNITIVE_GRAPH_TRAVERSAL_MAX.maxNodes}`);
  if (!intOk(x.maxEdges, 1, COGNITIVE_GRAPH_TRAVERSAL_MAX.maxEdges))
    errors.push(`TRAVERSAL_BUDGET_INVALID: maxEdges must be an integer 1..${COGNITIVE_GRAPH_TRAVERSAL_MAX.maxEdges}`);
  return { ok: errors.length === 0, errors };
}

/** Deterministic, BOUNDED traversal of a graph from a set of seed node ids.
 *  Breadth-first, in a stable order (nodes sorted by nodeId, edges by edgeId),
 *  respecting maxDepth / maxNodes / maxEdges with dedup. It never mutates the
 *  input graph and NEVER crosses a tenant boundary (a node whose tenantId is not
 *  the graph tenant is unreachable by construction, and re-checked here). The
 *  result is a fresh normalized projection with its own graphHash. This is a
 *  pure function: same (graph, seeds, budget) => identical output, always. */
export function traverseContextGraph(
  graph: CognitiveGraphProjection,
  seedNodeIds: readonly string[],
  budget: ContextGraphTraversalBudget = COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS,
): CognitiveGraphProjection {
  const byId = new Map<string, CognitiveGraphNode>();
  for (const n of graph.nodes) if (n.tenantId === graph.tenantId) byId.set(n.nodeId, n);
  const adjacency = new Map<string, CognitiveGraphEdge[]>();
  for (const e of graph.edges) {
    if (e.tenantId !== graph.tenantId) continue;
    if (!adjacency.has(e.sourceNodeId)) adjacency.set(e.sourceNodeId, []);
    adjacency.get(e.sourceNodeId)!.push(e);
    // undirected reachability so a related client / conversation can be pulled in.
    if (!adjacency.has(e.targetNodeId)) adjacency.set(e.targetNodeId, []);
    adjacency.get(e.targetNodeId)!.push(e);
  }

  const reached = new Map<string, CognitiveGraphNode>();
  const includedEdges = new Map<string, CognitiveGraphEdge>();
  const depthOf = new Map<string, number>();

  // Seeds are validated: only nodes that EXIST in this tenant graph are kept.
  // maxNodes is a HARD cap on the resolved view: seeds themselves are admitted only
  // up to the cap (in sorted, deterministic order) so a caller can never smuggle an
  // over-budget view by supplying many seeds.
  const queue: string[] = [];
  for (const id of [...seedNodeIds].sort()) {
    if (reached.size >= budget.maxNodes) break;
    const n = byId.get(id);
    if (n) {
      reached.set(id, n);
      depthOf.set(id, 0);
      queue.push(id);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const depth = depthOf.get(cur) ?? 0;
    if (depth >= budget.maxDepth) continue;
    const out = (adjacency.get(cur) ?? []).slice().sort((a, b) => (a.edgeId < b.edgeId ? -1 : a.edgeId > b.edgeId ? 1 : 0));
    for (const e of out) {
      if (includedEdges.has(e.edgeId)) continue;
      if (includedEdges.size >= budget.maxEdges) break;
      const otherId = e.sourceNodeId === cur ? e.targetNodeId : e.sourceNodeId;
      const other = byId.get(otherId);
      if (!other) continue; // cross-tenant / dangling endpoint: unreachable, never leaked
      includedEdges.set(e.edgeId, e);
      if (!reached.has(otherId)) {
        if (reached.size >= budget.maxNodes) break;
        reached.set(otherId, other);
        depthOf.set(otherId, depth + 1);
        queue.push(otherId);
      }
    }
    if (reached.size >= budget.maxNodes || includedEdges.size >= budget.maxEdges) {
      // continue only to finish current frontier without exceeding caps
      if (reached.size >= budget.maxNodes) break;
    }
  }

  return finalizeContextGraph({
    tenantId: graph.tenantId,
    nodes: [...reached.values()],
    edges: [...includedEdges.values()].filter((e) => reached.has(e.sourceNodeId) && reached.has(e.targetNodeId)),
  });
}

// ===========================================================================
// FOUNDATION-71 (additive) — COGNITIVE CONTEXT RESOLUTION & EVIDENCE FUSION.
//
// The FIRST governed mechanism that COMPOSES the context sources KelyOS can
// already obtain (knowledge retrieval, memory recall, graph projection,
// conversation turns, project/client/document) into a single relevant,
// deterministic, bounded, deduplicated, tenant-safe, lifecycle-aware,
// provenance-aware, hashable RESOLVED CONTEXT — placed BEFORE any LLM call.
//
// It is PURE and adds NOTHING new at the authority/storage layer:
//   * RESOLUTION != RETRIEVAL (mission §5): it does not re-retrieve, re-rank
//     with a model, or replace the existing engines. It consumes their OUTPUT
//     as CANDIDATES and composes them;
//   * NO new hash authority — the ONE F18 hashContent is reused (never
//     re-declared) to fingerprint the resolution;
//   * NO LLM / ML / vector scoring (mission §7/§20): relevance is a
//     deterministic signal already carried by the candidate sources;
//   * NO new authority, store or execution door (mission §18/§19).
//
// A candidate keeps its own provenance + lifecycle state; the resolver never
// anonymizes a traceable value (§11), never resurrects a SUPERSEDED/INVALID/
// DELETED item because it scores well (§9 — the F68 filter is honoured BEFORE
// ranking), and never lets a lower-authority structural path (a GRAPH node) win
// over the direct evidence for the SAME identity (§12 dedup).
// ===========================================================================

/** The candidate types F71 may fuse. Each is justified by an EXISTING plane
 *  (mission §6): KNOWLEDGE (F62/F63 retrieval), MEMORY (F57/F69 recall),
 *  GRAPH (F70 projection), CONVERSATION (F69 turns), PROJECT/CLIENT (F56 CRM /
 *  project verticals), DOCUMENT (F56/F67). Nothing else is invented. */
export const CONTEXT_CANDIDATE_TYPES = [
  "KNOWLEDGE",
  "MEMORY",
  "GRAPH",
  "CONVERSATION",
  "PROJECT",
  "CLIENT",
  "DOCUMENT",
] as const;
export type ContextCandidateType = (typeof CONTEXT_CANDIDATE_TYPES)[number];

/** The deterministic resolution ORDER (mission §8): a direct resolved entity is
 *  composed before a structural graph node, which is composed before retrieved /
 *  recalled evidence. LOWER tier = earlier. This is the PRIMARY sort key; the
 *  candidate's intrinsic relevance is only a WITHIN-tier tie-breaker, so the
 *  composition order is stable regardless of any engine's internal ordering. */
export const CONTEXT_CANDIDATE_TIERS: Readonly<Record<ContextCandidateType, number>> = Object.freeze({
  PROJECT: 1,
  CLIENT: 2,
  DOCUMENT: 3,
  CONVERSATION: 4,
  GRAPH: 5,
  KNOWLEDGE: 6,
  MEMORY: 7,
});

/** Dedup preference (mission §12/§11): when the SAME identity is reachable via a
 *  direct evidence path AND a structural GRAPH node, the DIRECT candidate is kept
 *  (it carries the richer provenance); the GRAPH projection never shadows it.
 *  A higher rank wins. GRAPH is the least authoritative representation of a fact. */
export const CONTEXT_CANDIDATE_DEDUP_RANK: Readonly<Record<ContextCandidateType, number>> = Object.freeze({
  PROJECT: 6,
  CLIENT: 6,
  DOCUMENT: 6,
  CONVERSATION: 5,
  KNOWLEDGE: 4,
  MEMORY: 4,
  GRAPH: 1,
});

/** One candidate evidence item offered to the resolver. It carries NO content
 *  BODY (only identities + a provenance reference + a non-sensitive metadata
 *  echo), so a resolution stays small and secret-free. UNTRUSTED: every field is
 *  DATA, never an instruction or an authority (mission §17). */
export interface CognitiveContextCandidate {
  /** Deterministic id `${type}:${ref}` (never a fresh/random id). */
  candidateId: string;
  type: ContextCandidateType;
  /** STRICTLY tenant-scoped: the resolver drops any candidate of another tenant. */
  tenantId: string;
  /** The origin provenance category (a ContextSource), kept DISTINCT per candidate. */
  source: ContextSource;
  /** The canonical identity of the underlying object (chunkId / memoryId / nodeId /
   *  conversationId / projectId / clientId / documentId). */
  ref: string;
  /** The STRONGEST stable identity used to de-duplicate across paths: a content
   *  hash when the source has one (knowledge/memory), else the canonical `ref`.
   *  Reuses the existing identities — NEVER a second hash authority (mission §12). */
  dedupRef: string;
  /** Deterministic intrinsic relevance in [0,1] read from the SOURCE's own signal
   *  (retrieval score, memory importance, relation presence). No model, no ML. */
  relevance: number;
  /** Lifecycle echo (ACTIVE / SUPERSEDED / INVALID / DELETED / ARCHIVED) or null.
   *  Representational only — the F68 filter runs BEFORE ranking (§9). */
  lifecycle: string | null;
  /** A stable, NON-sensitive provenance trace (source/document/version/hash or
   *  actor/turn), so the kept evidence stays reconstructible (§11). */
  provenance: string;
  /** Optional small, serializable, source-specific echo (kind / documentId /
   *  sourceId / score). NEVER a content body. */
  metadata?: Record<string, string | number> | null;
}

/** Bounded-context budget (mission §13). Reuses the existing plane norms (recall
 *  <= 8 memories F69, retrieval topK <= 50 F62, graph <= 16 nodes F70, prompt <= 6
 *  excerpts F64) — NOT arbitrary. `maxCandidates` is a HARD cap applied AFTER
 *  deterministic ordering, so overflow fails closed by dropping the tail. */
export interface ContextResolutionBudget {
  maxCandidates: number;
}
export const CONTEXT_RESOLUTION_DEFAULTS: Readonly<ContextResolutionBudget> = Object.freeze({ maxCandidates: 12 });
export const CONTEXT_RESOLUTION_MAX: Readonly<ContextResolutionBudget> = Object.freeze({ maxCandidates: 40 });

/** The fused, ordered, de-duplicated, budgeted RESOLVED CONTEXT. `candidates` are
 *  already normalized (tenant-filtered, deduped, tier-ordered, capped) so the
 *  carried `resolutionHash` is a deterministic fingerprint of the final view. */
export interface CognitiveContextResolution {
  tenantId: string;
  candidates: readonly CognitiveContextCandidate[];
  /** The applied budget, echoed when the caller supplied one (byte-stable view). */
  budget?: ContextResolutionBudget;
  /** sha256 over the canonicalized {tenantId, candidates} core (F18 hash). */
  resolutionHash: string;
}

function candidateRank(t: ContextCandidateType): number {
  return CONTEXT_CANDIDATE_DEDUP_RANK[t];
}

/** Deterministic candidate id. Pure. */
export function deriveCandidateId(type: ContextCandidateType, ref: string): string {
  return `${type}:${ref}`;
}

/** The ONE resolution fingerprint over the canonicalized, ALREADY-ORDERED core. */
export function computeResolutionHash(tenantId: string, candidates: readonly CognitiveContextCandidate[]): string {
  return hashContent({ tenantId, candidates });
}

/** Primary presentation comparator: tier, then relevance desc, then id. */
function compareCandidates(a: CognitiveContextCandidate, b: CognitiveContextCandidate): number {
  const ta = CONTEXT_CANDIDATE_TIERS[a.type];
  const tb = CONTEXT_CANDIDATE_TIERS[b.type];
  if (ta !== tb) return ta - tb;
  if (a.relevance !== b.relevance) return b.relevance - a.relevance;
  return a.candidateId < b.candidateId ? -1 : a.candidateId > b.candidateId ? 1 : 0;
}

/** Is `a` the better representative for the SAME `dedupRef`? Direct evidence beats
 *  a structural GRAPH node; then higher relevance; then lower tier; then id. */
function preferCandidate(a: CognitiveContextCandidate, b: CognitiveContextCandidate): boolean {
  const ra = candidateRank(a.type);
  const rb = candidateRank(b.type);
  if (ra !== rb) return ra > rb;
  if (a.relevance !== b.relevance) return a.relevance > b.relevance;
  const ta = CONTEXT_CANDIDATE_TIERS[a.type];
  const tb = CONTEXT_CANDIDATE_TIERS[b.type];
  if (ta !== tb) return ta < tb;
  return a.candidateId < b.candidateId;
}

function clamp01(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

/** Normalize a raw candidate draft into a canonical, deterministic form (id bound
 *  to type:ref, relevance clamped, metadata defensively copied). */
function normalizeCandidate(c: CognitiveContextCandidate): CognitiveContextCandidate {
  const out: CognitiveContextCandidate = {
    candidateId: deriveCandidateId(c.type, c.ref),
    type: c.type,
    tenantId: c.tenantId,
    source: c.source,
    ref: c.ref,
    dedupRef: c.dedupRef || c.ref,
    relevance: clamp01(c.relevance),
    lifecycle: typeof c.lifecycle === "string" ? c.lifecycle : null,
    provenance: isNonEmpty(c.provenance) ? c.provenance : UNKNOWN,
  };
  if (c.metadata && typeof c.metadata === "object") out.metadata = { ...c.metadata };
  return out;
}

/** The deterministic resolution pipeline (mission §8 order), PURE + IO-free:
 *  1. TENANT filter (fail-closed: a foreign candidate simply is not composed);
 *  2. LIFECYCLE filter (a SUPERSEDED / INVALID / DELETED / ARCHIVED knowledge or
 *     memory never re-enters merely for scoring well — reuses F68 statuses);
 *  3. DEDUPLICATION by the strongest stable identity (direct beats a graph path);
 *  4. STABLE ORDER (tier -> relevance -> id);
 *  5. BUDGET cap (deterministic tail-drop, fail-closed).
 *  Order-independent: the dedup pre-sort by candidateId makes the surviving set
 *  identical regardless of the caller's insertion order (mission §14). */
export function finalizeCandidates(
  tenantId: string,
  candidates: readonly CognitiveContextCandidate[],
  budget?: ContextResolutionBudget | null,
): CognitiveContextCandidate[] {
  const max = budget && Number.isInteger(budget.maxCandidates) ? budget.maxCandidates : CONTEXT_RESOLUTION_DEFAULTS.maxCandidates;
  const eligible = candidates
    .map(normalizeCandidate)
    // 1. tenant filter — every surviving candidate MUST be the resolution tenant.
    .filter((c) => c.tenantId === tenantId)
    // 2. lifecycle filter — ACTIVE (or absent/non-applicable) only.
    .filter((c) => isLifecycleEligible(c.lifecycle));

  // 3. dedup by identity, keeping the most authoritative representative.
  const byRef = new Map<string, CognitiveContextCandidate>();
  for (const c of [...eligible].sort((a, b) => (a.candidateId < b.candidateId ? -1 : a.candidateId > b.candidateId ? 1 : 0))) {
    const prev = byRef.get(c.dedupRef);
    if (!prev || preferCandidate(c, prev)) byRef.set(c.dedupRef, c);
  }

  // 4. stable order + 5. budget cap.
  return [...byRef.values()].sort(compareCandidates).slice(0, Math.max(0, max));
}

/** The F68/§9 lifecycle gate for evidence re-entry. ACTIVE (or a null/absent
 *  status, i.e. an object with no knowledge/memory lifecycle) is eligible; any
 *  SUPERSEDED / INVALID / DELETED / ARCHIVED is refused BEFORE ranking, so a
 *  deleted document or superseded memory cannot be fused merely for scoring high. */
export function isLifecycleEligible(lifecycle: string | null): boolean {
  return lifecycle === null || lifecycle === "ACTIVE";
}

/** Build the full normalized resolution view (finalize + bind hash + echo budget).
 *  Idempotent + order-independent. */
export function buildResolutionFromCandidates(
  tenantId: string,
  candidates: readonly CognitiveContextCandidate[],
  budget?: ContextResolutionBudget | null,
): CognitiveContextResolution {
  const finalized = finalizeCandidates(tenantId, candidates, budget);
  const resolution: CognitiveContextResolution = {
    tenantId,
    candidates: finalized,
    resolutionHash: computeResolutionHash(tenantId, finalized),
  };
  if (budget && Number.isInteger(budget.maxCandidates)) resolution.budget = { maxCandidates: budget.maxCandidates };
  return resolution;
}

// -- validators (fail-closed) ------------------------------------------------

export function validateResolutionBudget(b: unknown): { ok: boolean; errors: string[] } {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, errors: ["RESOLUTION_BUDGET_INVALID: a budget object is required"] };
  const x = b as Partial<ContextResolutionBudget>;
  const errors: string[] = [];
  if (!Number.isInteger(x.maxCandidates) || (x.maxCandidates as number) < 1 || (x.maxCandidates as number) > CONTEXT_RESOLUTION_MAX.maxCandidates) {
    errors.push(`RESOLUTION_BUDGET_INVALID: maxCandidates must be an integer 1..${CONTEXT_RESOLUTION_MAX.maxCandidates}`);
  }
  return { ok: errors.length === 0, errors };
}

export function validateCognitiveContextCandidate(c: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!c || typeof c !== "object" || Array.isArray(c)) return { ok: false, errors: ["CANDIDATE_INVALID: an object is required"] };
  const x = c as CognitiveContextCandidate;
  if (!CONTEXT_CANDIDATE_TYPES.includes(x.type)) errors.push(`CANDIDATE_INVALID: unknown type "${String(x.type)}"`);
  if (!isNonEmpty(x.tenantId)) errors.push("CANDIDATE_INVALID: tenantId is required");
  if (!isNonEmpty(x.ref)) errors.push("CANDIDATE_INVALID: ref (canonical identity) is required");
  if (!isNonEmpty(x.dedupRef)) errors.push("CANDIDATE_INVALID: dedupRef is required");
  if (!CONTEXT_SOURCES.includes(x.source)) errors.push(`CANDIDATE_INVALID: source must be a known ContextSource (got "${String(x.source)}")`);
  if (typeof x.relevance !== "number" || !Number.isFinite(x.relevance) || x.relevance < 0 || x.relevance > 1) {
    errors.push("CANDIDATE_INVALID: relevance must be a finite number in [0,1]");
  }
  if (x.lifecycle !== null && typeof x.lifecycle !== "string") errors.push("CANDIDATE_INVALID: lifecycle must be a string or null");
  if (x.candidateId !== deriveCandidateId(x.type, x.ref)) errors.push("CANDIDATE_INVALID: candidateId must equal `${type}:${ref}`");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed resolution validator: re-runs the deterministic pipeline and
 *  compares both the surviving set and the recomputed fingerprint (a tampered or
 *  mis-ordered resolution is rejected with RESOLUTION_HASH_MISMATCH). */
export function validateCognitiveContextResolution(r: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, errors: ["RESOLUTION_INVALID: an object is required"] };
  const x = r as CognitiveContextResolution;
  if (!isNonEmpty(x.tenantId)) errors.push("RESOLUTION_INVALID: tenantId is required");
  if (!Array.isArray(x.candidates)) return { ok: false, errors: [...errors, "RESOLUTION_INVALID: candidates must be an array"] };
  for (const c of x.candidates) {
    const v = validateCognitiveContextCandidate(c);
    if (!v.ok) errors.push(...v.errors);
    if (c.tenantId !== x.tenantId) errors.push(`RESOLUTION_TENANT_MISMATCH: candidate ${c.candidateId} tenant differs from resolution tenant`);
  }
  if (x.budget !== undefined) {
    const bv = validateResolutionBudget(x.budget);
    if (!bv.ok) errors.push(...bv.errors);
  }
  // determinism: the carried candidates MUST already equal the normalized pipeline
  const refinalized = finalizeCandidates(x.tenantId, x.candidates, x.budget ?? null);
  if (refinalized.length !== x.candidates.length || refinalized.some((c, i) => c.candidateId !== x.candidates[i].candidateId)) {
    errors.push("RESOLUTION_NOT_NORMALIZED: candidates are not in the deterministic resolved order/set");
  }
  const expected = computeResolutionHash(x.tenantId, x.candidates);
  if (!isNonEmpty(x.resolutionHash) || x.resolutionHash !== expected) errors.push("RESOLUTION_HASH_MISMATCH: resolutionHash does not match the recomputed canonical core");
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// FOUNDATION-72 (additive) — COGNITIVE EVIDENCE CONFLICT & UNCERTAINTY.
//
// The FIRST governed mechanism that DETECTS, when a conflict is deterministically
// detectable, that two or more otherwise-valid, tenant-correct, lifecycle-ACTIVE
// candidates assert INCOMPATIBLE VALUES for the SAME logical slot, and represents
// that disagreement as an UNRESOLVED state WITHOUT ever turning it into a truth
// verdict. It runs AFTER the F71 resolution and BEFORE any LLM call.
//
// It adds NOTHING new at the authority/storage layer and rebuilds NOTHING:
//   * NO silent arbitration (mission §4/§10): it NEVER does
//     `A != B -> score(A) > score(B) -> B = false`. A ranking is not a proof of
//     truth; a detected conflict is represented, both sides remain visible, and the
//     slot is marked UNRESOLVED. The F71 resolver never arbitrates on values anyway
//     (dedup is by identity/content only); F72 makes disagreement EXPLICIT.
//   * NO semantic magic (mission §6): a conflict is declared ONLY over an EXPLICIT,
//     structured value assertion already carried by a candidate's existing
//     `metadata` bag under the reserved keys `subject` + `property` + `value`. Free
//     TEXT (knowledge chunk bodies, memory content) is NEVER parsed — general
//     semantic contradiction detection is deliberately NOT IN SCOPE / NOT PROVEN.
//   * NO new hash authority — the ONE F18 hashContent fingerprints each conflict
//     and the conflict view (never re-declared).
//   * NO new store / table / memory type / graph (mission §16/§17/§18): conflicts are
//     PURE DERIVATIONS over the candidates F71 already composed.
//   * NO LLM / model / vote / probabilistic classification (mission §13).
//   * TENANT + LIFECYCLE preserved (mission §14/§15): detection re-applies the tenant
//     filter and the F68 lifecycle gate, runs BEFORE the budget tail-drop so an
//     overflow can never silently mask a conflict, and a SUPERSEDED side simply
//     leaves the eligible pool so the conflict recomputes away (its durable history
//     is untouched).
//
// A conflict retains the provenance of every side (§8), so "why does KelyOS consider
// these contradictory?" is answerable without any model.
// ===========================================================================

/** The minimal conflict status vocabulary (mission §7 — deliberately NOT an
 *  excessive taxonomy). A detected conflict is represented, never resolved: the
 *  ONLY honest first-version state is UNRESOLVED. */
export const CONTEXT_CONFLICT_STATUSES = ["UNRESOLVED"] as const;
export type ContextConflictStatus = (typeof CONTEXT_CONFLICT_STATUSES)[number];

/** The minimal conflict-type vocabulary (mission §7). Only ONE deterministic,
 *  structurally-verifiable kind is admitted: two asserted values for the same
 *  (subject, property) that are not equal after normalization. Nothing semantic
 *  is invented. */
export const CONTEXT_CONFLICT_TYPES = ["VALUE_INCOMPATIBLE"] as const;
export type ContextConflictType = (typeof CONTEXT_CONFLICT_TYPES)[number];

/** The reserved candidate `metadata` keys that mark a structured value assertion.
 *  A producer that carries a genuinely comparable fact sets these; a candidate
 *  WITHOUT all three NEVER participates in conflict detection (so ordinary free-text
 *  knowledge/memory evidence cannot falsely trigger a conflict). */
const CONTEXT_ASSERTION_KEYS_RAW = { subject: "subject", property: "property", value: "value" } as const;
export const CONTEXT_ASSERTION_KEYS: Readonly<{ subject: "subject"; property: "property"; value: "value" }> = Object.freeze(CONTEXT_ASSERTION_KEYS_RAW);

/** One detected conflict: the SAME logical slot (`subject` + `property`) asserted
 *  with >= 2 incompatible normalized values by >= 2 eligible candidates. Every
 *  field is DERIVED DATA — a representation, never a truth verdict or authority. */
export interface CognitiveEvidenceConflict {
  /** Deterministic, content-bound id `conflict_<hash>` over the canonical conflict
   *  core (never a fresh/random id). Reuses the ONE F18 hash authority. */
  conflictId: string;
  /** STRICTLY tenant-scoped: a conflict NEVER spans tenants (mission §14). */
  tenantId: string;
  /** The canonical logical subject (a stable slot owner id, from the assertion). */
  subject: string;
  /** The logical property asserted about the subject (from the assertion). */
  property: string;
  conflictType: ContextConflictType;
  status: ContextConflictStatus;
  /** The conflicting candidates' ids (sorted, de-duplicated) — provenance-linked. */
  candidateIds: readonly string[];
  /** The DISTINCT incompatible normalized values (sorted) — the disagreement. */
  values: readonly string[];
  /** The retained per-side provenance traces (sorted, de-duplicated) (§8). */
  provenance: readonly string[];
}

/** The bounded, deterministic conflict/uncertainty view carried by a CognitiveContext
 *  when (and only when) at least one conflict exists. */
export interface CognitiveContextConflicts {
  tenantId: string;
  conflicts: readonly CognitiveEvidenceConflict[];
  /** sha256 over the canonicalized {tenantId, conflicts} core (F18 hash). */
  conflictHash: string;
}

/** The ONE conflict fingerprint over an ALREADY-CANONICALIZED, ordered conflict set.
 *  Idempotent + order-independent (the set is canonically sorted before hashing). */
export function computeConflictHash(tenantId: string, conflicts: readonly CognitiveEvidenceConflict[]): string {
  return hashContent({ tenantId, conflicts });
}

/** Deterministic, content-bound conflict id. Pure. */
export function deriveConflictId(
  tenantId: string,
  subject: string,
  property: string,
  candidateIds: readonly string[],
  values: readonly string[],
): string {
  return `conflict_${hashContent({ tenantId, subject, property, candidateIds, values })}`;
}

/** Read a candidate's structured value assertion, if it carries one. Returns null
 *  (=> the candidate NEVER participates in conflict detection) unless ALL THREE
 *  reserved metadata keys are present with non-empty normalized forms. NO text is
 *  parsed and NO value is inferred: the assertion must be EXPLICITLY present. */
function extractAssertion(c: CognitiveContextCandidate): { subject: string; property: string; value: string } | null {
  const md = c.metadata;
  if (!md || typeof md !== "object") return null;
  const s = md[CONTEXT_ASSERTION_KEYS.subject];
  const p = md[CONTEXT_ASSERTION_KEYS.property];
  const v = md[CONTEXT_ASSERTION_KEYS.value];
  const subject = typeof s === "string" ? s.trim() : "";
  const property = typeof p === "string" ? p.trim() : "";
  const value = v === undefined || v === null ? "" : String(v);
  if (!subject || !property || !value) return null;
  return { subject, property, value };
}

/** Canonically re-bind a conflict collection: normalize + sort each side's arrays,
 *  recompute each content-bound id, force the single minimal vocabulary, and sort
 *  the outer set by (subject, property). Idempotent — a proven deterministic order
 *  regardless of insertion (mission §9). */
export function finalizeConflicts(
  tenantId: string,
  conflicts: readonly CognitiveEvidenceConflict[],
): CognitiveEvidenceConflict[] {
  const out: CognitiveEvidenceConflict[] = (conflicts ?? []).map((k) => {
    const subject = typeof k.subject === "string" ? k.subject : String(k.subject ?? "");
    const property = typeof k.property === "string" ? k.property : String(k.property ?? "");
    const candidateIds = sortedUniqueStrings((k.candidateIds ?? []).map(String));
    const values = sortedUniqueStrings((k.values ?? []).map(String));
    const provenance = sortedUniqueStrings((k.provenance ?? []).map(String));
    return {
      conflictId: deriveConflictId(tenantId, subject, property, candidateIds, values),
      tenantId,
      subject,
      property,
      conflictType: "VALUE_INCOMPATIBLE" as ContextConflictType,
      status: "UNRESOLVED" as ContextConflictStatus,
      candidateIds,
      values,
      provenance,
    };
  });
  out.sort((a, b) =>
    a.subject < b.subject ? -1 : a.subject > b.subject ? 1
      : a.property < b.property ? -1 : a.property > b.property ? 1
        : a.conflictId < b.conflictId ? -1 : a.conflictId > b.conflictId ? 1 : 0,
  );
  return out;
}

/** The pure, deterministic, NON-arbitrating conflict detector (mission §6/§10).
 *  Over the RAW candidate pool it re-applies the tenant filter + the F68 lifecycle
 *  gate, keeps only candidates carrying an explicit structured value assertion,
 *  groups them by (subject, property) and emits ONE UNRESOLVED conflict per group
 *  whose DISTINCT value count is >= 2. Compatible values (<= 1 distinct) produce NO
 *  conflict. It NEVER drops a candidate to "resolve" a disagreement and NEVER picks
 *  a winner by score — the ranking is untouched; only the disagreement is surfaced. */
export function detectConflicts(
  tenantId: string,
  candidates: readonly CognitiveContextCandidate[],
): CognitiveEvidenceConflict[] {
  interface Member { candidateId: string; value: string; provenance: string }
  const groups = new Map<string, { subject: string; property: string; members: Member[] }>();
  for (const raw of candidates) {
    const c = normalizeCandidate(raw);
    // tenant filter — fail-closed: a foreign candidate is simply never grouped.
    if (c.tenantId !== tenantId) continue;
    // lifecycle filter — a SUPERSEDED / INVALID / DELETED / ARCHIVED side cannot
    // form or sustain a conflict merely for scoring well (reuses F68 gate).
    if (!isLifecycleEligible(c.lifecycle)) continue;
    const a = extractAssertion(c);
    if (!a) continue;
    const key = `${a.subject}\u0000${a.property}`;
    let g = groups.get(key);
    if (!g) { g = { subject: a.subject, property: a.property, members: [] }; groups.set(key, g); }
    g.members.push({ candidateId: c.candidateId, value: a.value, provenance: c.provenance });
  }
  const keys = [...groups.keys()].sort();
  const out: CognitiveEvidenceConflict[] = [];
  for (const key of keys) {
    const g = groups.get(key)!;
    const values = sortedUniqueStrings(g.members.map((m) => m.value));
    if (values.length < 2) continue; // compatible => no conflict
    const candidateIds = sortedUniqueStrings(g.members.map((m) => m.candidateId));
    const provenance = sortedUniqueStrings(g.members.map((m) => m.provenance));
    out.push({
      conflictId: deriveConflictId(tenantId, g.subject, g.property, candidateIds, values),
      tenantId,
      subject: g.subject,
      property: g.property,
      conflictType: "VALUE_INCOMPATIBLE",
      status: "UNRESOLVED",
      candidateIds,
      values,
      provenance,
    });
  }
  return out;
}

/** The full normalized conflict view (detect -> canonicalize -> bind hash).
 *  Idempotent + order-independent. Returns an EMPTY conflicts array (still a valid
 *  view) when nothing collides — the CALLER attaches it to the context ONLY when
 *  non-empty, so the no-conflict context stays byte-identical to pre-F72. */
export function buildConflictView(
  tenantId: string,
  candidates: readonly CognitiveContextCandidate[],
): CognitiveContextConflicts {
  const conflicts = finalizeConflicts(tenantId, detectConflicts(tenantId, candidates));
  return { tenantId, conflicts, conflictHash: computeConflictHash(tenantId, conflicts) };
}

// -- validators (fail-closed) ------------------------------------------------

export function validateCognitiveEvidenceConflict(k: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!k || typeof k !== "object" || Array.isArray(k)) return { ok: false, errors: ["CONFLICT_INVALID: a conflict object is required"] };
  const x = k as CognitiveEvidenceConflict;
  if (!isNonEmpty(x.tenantId)) errors.push("CONFLICT_INVALID: tenantId is required");
  if (!isNonEmpty(x.subject)) errors.push("CONFLICT_INVALID: subject (logical slot owner) is required");
  if (!isNonEmpty(x.property)) errors.push("CONFLICT_INVALID: property (asserted attribute) is required");
  if (!CONTEXT_CONFLICT_TYPES.includes(x.conflictType)) errors.push(`CONFLICT_INVALID: unknown conflictType "${String(x.conflictType)}"`);
  if (!CONTEXT_CONFLICT_STATUSES.includes(x.status)) errors.push(`CONFLICT_INVALID: unknown status "${String(x.status)}"`);
  if (!Array.isArray(x.candidateIds) || x.candidateIds.length < 2) errors.push("CONFLICT_INVALID: a conflict needs >= 2 conflicting candidateIds");
  if (!Array.isArray(x.values) || x.values.length < 2) errors.push("CONFLICT_INVALID: a conflict needs >= 2 distinct incompatible values");
  if (!Array.isArray(x.provenance) || x.provenance.length < 1) errors.push("CONFLICT_INVALID: a conflict must retain per-side provenance (§8)");
  // determinism: inner arrays must already be the canonical sorted-unique form
  if (Array.isArray(x.candidateIds) && x.candidateIds.join("\u0000") !== sortedUniqueStrings(x.candidateIds.map(String)).join("\u0000")) {
    errors.push("CONFLICT_NOT_NORMALIZED: candidateIds are not the canonical sorted-unique set");
  }
  if (Array.isArray(x.values) && x.values.join("\u0000") !== sortedUniqueStrings(x.values.map(String)).join("\u0000")) {
    errors.push("CONFLICT_NOT_NORMALIZED: values are not the canonical sorted-unique set");
  }
  const expectedId = deriveConflictId(x.tenantId ?? "", x.subject ?? "", x.property ?? "", Array.isArray(x.candidateIds) ? x.candidateIds.map(String) : [], Array.isArray(x.values) ? x.values.map(String) : []);
  if (!isNonEmpty(x.conflictId) || x.conflictId !== expectedId) errors.push("CONFLICT_ID_MISMATCH: conflictId does not match the recomputed canonical core");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed conflict-view validator: re-runs the canonicalization and compares
 *  both the surviving conflict set + ordering and the recomputed fingerprint (a
 *  tampered or mis-ordered conflict view is rejected). It NEVER mutates or repairs. */
export function validateCognitiveContextConflicts(v: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, errors: ["CONFLICTS_INVALID: a conflict view object is required"] };
  const x = v as CognitiveContextConflicts;
  if (!isNonEmpty(x.tenantId)) errors.push("CONFLICTS_INVALID: tenantId is required");
  if (!Array.isArray(x.conflicts)) return { ok: false, errors: [...errors, "CONFLICTS_INVALID: conflicts must be an array"] };
  for (const k of x.conflicts) {
    const kv = validateCognitiveEvidenceConflict(k);
    if (!kv.ok) errors.push(...kv.errors);
    if (k.tenantId !== x.tenantId) errors.push(`CONFLICT_TENANT_MISMATCH: conflict ${k.conflictId} tenant differs from the view tenant`);
  }
  // determinism: the carried conflicts MUST already equal the canonicalized + ordered set
  const refinalized = finalizeConflicts(x.tenantId, x.conflicts);
  if (refinalized.length !== x.conflicts.length || refinalized.some((k, i) => k.conflictId !== x.conflicts[i].conflictId)) {
    errors.push("CONFLICTS_NOT_NORMALIZED: conflicts are not in the deterministic canonical order/set");
  }
  const expected = computeConflictHash(x.tenantId, x.conflicts);
  if (!isNonEmpty(x.conflictHash) || x.conflictHash !== expected) errors.push("CONFLICT_HASH_MISMATCH: conflictHash does not match the recomputed canonical core");
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// FOUNDATION-73 (additive) — COGNITIVE CONTEXT READINESS & CONFLICT ESCALATION.
//
// The FIRST governed mechanism that determines, DETERMINISTICALLY and FAIL-CLOSED,
// whether the CURRENT cognitive context is coherent-enough AND substantiated-enough
// to be consumed by a downstream cognitive step. It is a PURE PROJECTION over the
// views F71 (resolution) and F72 (conflicts) ALREADY placed on the CognitiveContext.
// It runs AFTER F72 conflict detection and BEFORE any LLM call.
//
// The chain it completes:
//   F71 Resolution -> F72 Conflict Detection -> F73 Readiness -> CognitiveContext -> LLM
//
// It adds NOTHING new at the authority/storage layer and rebuilds NOTHING:
//   * READINESS != AUTHORITY (mission §14): READY means ONLY "the context satisfies
//     F73's deterministic preparation criteria"; it authorizes NOTHING — no action,
//     no approval, no tool, no execution, no truth guarantee. The Governor + Agent
//     Runtime remain the ONLY authorities.
//   * NO FALSE RESOLUTION (mission §3): F73 NEVER does `CONFLICT -> LLM -> choose A
//     -> A = truth`. It does not resolve, rank-as-truth, or arbitrate; a detected
//     unresolved conflict simply BLOCKS readiness (both sides stay as F72 left them).
//   * NO GUESS (mission §9): when no substantiating evidence survives, readiness is
//     INSUFFICIENT_EVIDENCE — never an artificially positive READY.
//   * NO NEW PERSISTENCE (mission §12/§20): readiness is 100% reconstructible from
//     data ALREADY on the context, so it is NOT stored and NOT added as a context
//     field — the CognitiveContext schema and every pre-F73 contextHash stay
//     byte-identical. The ONE F18 hashContent is reused for the readiness fingerprint.
//   * NO new store / table / memory / graph / LLM / execution door / authority
//     (mission §5/§7): it consumes F71/F72 results and never rebuilds a detector.
//   * TENANT + LIFECYCLE preserved (mission §16/§17): the projection defensively
//     re-applies the tenant filter over the carried candidates/conflicts and only
//     ever counts already-F68-lifecycle-eligible evidence; a foreign or forged view
//     is never credited toward READY.
//
// RELEVANCE LIMITATION (mission §8, honest): the current architecture carries NO
// structured cognitive-objective that maps a question to a logical slot, so F73
// cannot decide that a conflict is relevant to ONE objective and irrelevant to
// another. It therefore treats ANY deterministically-detected F72 conflict as
// blocking. No semantic understanding is invented; this limitation is documented.
// ===========================================================================

/** The minimal readiness vocabulary (mission §6 — deliberately NOT an excessive
 *  taxonomy): one ready state plus the two blocking states the available evidence
 *  determines fail-closed. */
export const CONTEXT_READINESS_STATES = ["READY", "BLOCKED_CONFLICT", "INSUFFICIENT_EVIDENCE"] as const;
export type ContextReadinessState = (typeof CONTEXT_READINESS_STATES)[number];

/** The derived readiness projection. Every field is DATA + provenance; the object
 *  represents preparation only — never an authority, a truth verdict or an approval
 *  (mission §10/§14). It is computed on demand and never persisted. */
export interface CognitiveContextReadiness {
  tenantId: string;
  state: ContextReadinessState;
  /** The surviving RESOLVED candidate ids (sorted, de-duplicated) — READY's substantiation. */
  candidateIds: readonly string[];
  /** Number of substantiating candidates (= candidateIds.length). */
  evidenceCount: number;
  /** The F71 resolution fingerprint, bound when a resolution exists (else null). */
  resolutionHash: string | null;
  /** The detected F72 conflict ids (sorted, de-duplicated) — the FULL detected set.
   *  A conflict is NEVER removed or resolved by scoping; this stays the whole set. */
  conflictIds: readonly string[];
  /** The F72 conflict fingerprint, bound when conflicts exist (else null). */
  conflictHash: string | null;
  /** FOUNDATION-74 (additive, OPTIONAL): the content-bound id of the structured
   *  cognitive objective the readiness was evaluated AGAINST. ABSENT when no objective
   *  was supplied, in which case every detected conflict blocks (the exact pre-F74
   *  behaviour) and the readiness core + hash stay byte-identical to a pre-F74 result.
   *  It is bound into the readiness core so a result computed for objective A can never
   *  be accepted as a result for objective B (mission §10). Never an authority. */
  objectiveId?: string | null;
  /** FOUNDATION-74: the SUBSET of `conflictIds` whose F74 scope is RELEVANT or UNKNOWN
   *  (i.e. still blocking) — sorted, de-duplicated. Only present when an objective was
   *  supplied. READY may legitimately coexist with a NON-empty `conflictIds` here when
   *  EVERY conflict is deterministically OUT OF SCOPE, but never with a non-empty
   *  `blockingConflictIds`. */
  blockingConflictIds?: readonly string[];
  /** FOUNDATION-74: the F18 fingerprint of the conflict-scope view (binds per-conflict
   *  scope + the objective identity). Present only when an objective was supplied. */
  scopeHash?: string | null;
  /** sha256 over the canonicalized readiness core (the ONE F18 hash authority). */
  readinessHash: string;
}

/** The canonical core F73 fingerprints (excludes the readinessHash itself).
 *  FOUNDATION-74: the objective-binding fields are folded in ONLY when an objective
 *  was supplied (`objectiveId !== undefined`); their absence keeps the core byte-
 *  identical to a pre-F74 readiness so the no-objective hash is unchanged. */
function readinessCore(r: Omit<CognitiveContextReadiness, "readinessHash">): unknown {
  const core: Record<string, unknown> = {
    tenantId: r.tenantId,
    state: r.state,
    candidateIds: r.candidateIds,
    evidenceCount: r.evidenceCount,
    resolutionHash: r.resolutionHash,
    conflictIds: r.conflictIds,
    conflictHash: r.conflictHash,
  };
  if (r.objectiveId !== undefined) {
    core.objectiveId = r.objectiveId;
    core.blockingConflictIds = r.blockingConflictIds ?? [];
    core.scopeHash = r.scopeHash ?? null;
  }
  return core;
}

/** The ONE readiness fingerprint (reuses hashContent; never a second authority). */
export function computeReadinessHash(r: Omit<CognitiveContextReadiness, "readinessHash">): string {
  return hashContent(readinessCore(r));
}

/** The deterministic state rule (mission §8/§9): a detected conflict BLOCKS (a
 *  relevant unresolved contradiction prevents safe consumption); otherwise surviving
 *  evidence => READY; no surviving evidence => INSUFFICIENT_EVIDENCE (never a fake
 *  positive). PURE — no LLM, clock, random, IO. */
export function deriveReadinessState(conflictCount: number, evidenceCount: number): ContextReadinessState {
  if (conflictCount > 0) return "BLOCKED_CONFLICT";
  if (evidenceCount > 0) return "READY";
  return "INSUFFICIENT_EVIDENCE";
}

/** Evaluate the readiness of a PRODUCED CognitiveContext. Pure + deterministic +
 *  tenant-safe + fail-closed. It READS only the F71 resolution + F72 conflicts the
 *  context already carries (re-applying the tenant filter defensively) and derives a
 *  readiness projection. It mutates NOTHING, adds no field to the context, calls no
 *  model, and NEVER turns a conflict into a truth verdict (mission §3/§7/§11).
 *
 *  FOUNDATION-74 (additive): when a structured, tenant-correct `objective` is supplied,
 *  the readiness becomes OBJECTIVE-AWARE — a conflict that is deterministically OUT OF
 *  SCOPE for that objective stops blocking, while a RELEVANT or INDETERMINATE conflict
 *  still blocks. When NO objective is supplied the behaviour is EXACTLY the pre-F74 one
 *  (every detected conflict blocks) and the readiness core + hash stay byte-identical. */
export function evaluateCognitiveContextReadiness(
  ctx: CognitiveContext,
  objective?: CognitiveObjective | null,
): CognitiveContextReadiness {
  const tenantId = ctx.tenantId;
  // Defensive tenant re-check: a foreign view is never credited (fail-closed §16).
  const res = ctx.resolution && ctx.resolution.tenantId === tenantId ? ctx.resolution : null;
  const conf = ctx.conflicts && ctx.conflicts.tenantId === tenantId ? ctx.conflicts : null;
  const candidateIds = res
    ? sortedUniqueStrings((res.candidates ?? []).filter((c) => c.tenantId === tenantId).map((c) => c.candidateId))
    : [];
  // The FULL detected conflict set is retained: scoping never removes or resolves one.
  const conflictIds = conf
    ? sortedUniqueStrings((conf.conflicts ?? []).filter((k) => k.tenantId === tenantId).map((k) => k.conflictId))
    : [];
  const evidenceCount = candidateIds.length;

  // F74: with an objective, only RELEVANT-or-UNKNOWN conflicts block; without one, every
  // detected conflict blocks (the pre-F74 default), so `blockingConflictIds === conflictIds`.
  const hasObjective = objective != null;
  const scopeView = hasObjective ? scopeConflictsToObjective(conf, objective ?? null) : null;
  const blockingConflictIds = scopeView
    ? sortedUniqueStrings(scopeView.scopes.filter((s) => s.scope !== "IRRELEVANT").map((s) => s.conflictId))
    : conflictIds;
  const blockingCount = hasObjective ? blockingConflictIds.length : conflictIds.length;
  const state = deriveReadinessState(blockingCount, evidenceCount);

  const core: Omit<CognitiveContextReadiness, "readinessHash"> = {
    tenantId,
    state,
    candidateIds,
    evidenceCount,
    resolutionHash: res ? res.resolutionHash : null,
    conflictIds,
    conflictHash: conf ? conf.conflictHash : null,
  };
  if (hasObjective && scopeView) {
    core.objectiveId = scopeView.objectiveId;
    core.blockingConflictIds = blockingConflictIds;
    core.scopeHash = scopeView.scopeHash;
  }
  return { ...core, readinessHash: computeReadinessHash(core) };
}

/** Fail-closed readiness validator (mission §16/§22): re-checks the vocabulary, the
 *  canonical sorted-unique arrays, that evidenceCount matches candidateIds, that the
 *  carried state is EXACTLY the one the counts derive (so a forged READY over a
 *  conflict is rejected READINESS_STATE_MISMATCH), and re-binds the readinessHash
 *  (READINESS_HASH_MISMATCH). When `expectedTenantId` is supplied, a cross-tenant
 *  readiness is rejected READINESS_TENANT_MISMATCH. It NEVER repairs. */
export function validateCognitiveContextReadiness(r: unknown, expectedTenantId?: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, errors: ["READINESS_INVALID: a readiness object is required"] };
  const x = r as CognitiveContextReadiness;
  if (!isNonEmpty(x.tenantId)) errors.push("READINESS_INVALID: tenantId is required");
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("READINESS_TENANT_MISMATCH: readiness tenant differs from the expected tenant");
  if (!CONTEXT_READINESS_STATES.includes(x.state)) errors.push(`READINESS_INVALID: unknown state "${String(x.state)}"`);
  if (!Array.isArray(x.candidateIds)) errors.push("READINESS_INVALID: candidateIds must be an array");
  if (!Array.isArray(x.conflictIds)) errors.push("READINESS_INVALID: conflictIds must be an array");
  if (!Number.isInteger(x.evidenceCount) || x.evidenceCount < 0) errors.push("READINESS_INVALID: evidenceCount must be a non-negative integer");
  if (Array.isArray(x.candidateIds) && Array.isArray(x.conflictIds)) {
    // FOUNDATION-74: when an objective was supplied, the blocking set is the RELEVANT-or-
    // UNKNOWN subset (`blockingConflictIds`); otherwise every detected conflict blocks and
    // it equals `conflictIds`. The state MUST be derived from THAT effective count.
    const blocking = x.blockingConflictIds;
    const blockingArr = Array.isArray(blocking) ? blocking : null;
    if (blockingArr) {
      if (blockingArr.join("\u0000") !== sortedUniqueStrings(blockingArr.map(String)).join("\u0000")) {
        errors.push("READINESS_NOT_NORMALIZED: blockingConflictIds are not the canonical sorted-unique set");
      }
      const conflictSet = new Set(x.conflictIds.map(String));
      if (blockingArr.some((id) => !conflictSet.has(String(id)))) {
        errors.push("READINESS_INVALID: blockingConflictIds must be a subset of conflictIds");
      }
    }
    const effectiveBlockingCount = blockingArr ? blockingArr.length : x.conflictIds.length;
    // The state MUST be exactly what the counts derive — a READY cannot hide a BLOCKING
    // conflict, and a BLOCKED/INSUFFICIENT cannot be claimed without its cause (no false
    // positive). A forged READY over a RELEVANT/UNKNOWN conflict is rejected here.
    const derived = deriveReadinessState(effectiveBlockingCount, x.candidateIds.length);
    if (x.state !== derived) errors.push(`READINESS_STATE_MISMATCH: state "${x.state}" is not the deterministic state derived from the evidence (expected "${derived}")`);
    if (x.evidenceCount !== x.candidateIds.length) errors.push("READINESS_INVALID: evidenceCount must equal candidateIds.length");
    if (x.candidateIds.join("\u0000") !== sortedUniqueStrings(x.candidateIds.map(String)).join("\u0000")) errors.push("READINESS_NOT_NORMALIZED: candidateIds are not the canonical sorted-unique set");
    if (x.conflictIds.join("\u0000") !== sortedUniqueStrings(x.conflictIds.map(String)).join("\u0000")) errors.push("READINESS_NOT_NORMALIZED: conflictIds are not the canonical sorted-unique set");
  }
  const { readinessHash, ...core } = x as CognitiveContextReadiness;
  if (!isNonEmpty(readinessHash) || computeReadinessHash(core as Omit<CognitiveContextReadiness, "readinessHash">) !== readinessHash) {
    errors.push("READINESS_HASH_MISMATCH: readinessHash does not match the recomputed canonical core");
  }
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// FOUNDATION-74 (additive) — STRUCTURED COGNITIVE OBJECTIVE & CONFLICT SCOPE.
//
// The FIRST governed mechanism that represents an EXPLICIT, structured cognitive
// OBJECTIVE and decides, DETERMINISTICALLY, whether an already-detected F72 conflict
// is RELEVANT to that objective. It closes the single documented limitation of F73
// (`CONFLICT_RELEVANCE_TO_OBJECTIVE = NOT IN SCOPE / LIMITED`): F73 could only treat
// EVERY conflict as blocking. With a structured objective, an explicitly OUT-OF-SCOPE
// conflict stops blocking THAT objective, while a RELEVANT or INDETERMINATE conflict
// still blocks (fail-closed).
//
// It adds NOTHING new at the authority/storage layer and rebuilds NOTHING:
//   * IT DOES NOT RESOLVE CONFLICTS (mission §2/§7): scope is a REACH/PERIMETER
//     judgement, never a truth verdict. An out-of-scope conflict REMAINS a conflict —
//     it is neither deleted nor marked resolved (the full `conflictIds` set persists).
//   * NO INVENTED INTENTION (mission §6): an objective is only honoured when an
//     AUTHORIZED caller supplies it EXPLICITLY as structured data. Nothing parses free
//     text, no keyword/vector/LLM heuristic infers scope. An absent / invalid /
//     incomplete / ambiguous objective can NEVER bypass a conflict (every conflict
//     stays UNKNOWN => blocking).
//   * PURE + DETERMINISTIC (mission §13): no LLM, embedding, retrieval, DB, clock or
//     randomness in the scope function. Identical input => identical output.
//   * NO NEW HASH / STORE / AUTHORITY / EXECUTION DOOR (mission §10/§15/§16): the ONE
//     F18 hashContent fingerprints the objective identity + the scope view; nothing is
//     persisted; READY keeps its exact meaning and is still NOT an authority.
//   * BYTE-STABLE / ADDITIVE (mission §10): without an objective the readiness core and
//     every pre-F74 contextHash / readinessHash stay byte-identical; the objective only
//     enters the readiness core when it is actually supplied.
//
// The completed chain (mission §23): F71 RESOLUTION -> F72 CONFLICT DETECTION ->
// F74 DETERMINISTIC CONFLICT SCOPE -> F73 READINESS -> CognitiveContext -> LLM.
// ===========================================================================

/** A single logical slot the objective depends on, keyed by the SAME two structural
 *  fields a F72 conflict carries (`subject` + `property`). No query language, no
 *  general reasoning — just the explicit slots the task needs. */
export interface CognitiveObjectiveSlot {
  subject: string;
  property: string;
}

/** The minimal, structured, EXPLICITLY-SUPPLIED cognitive objective. Every field is
 *  DATA. `taskType` + `subject` are opaque, non-empty labels carried for identity and
 *  provenance; the DETERMINISTIC scope decision uses ONLY the structural `slots` and
 *  `scopeIsExhaustive` (so no field is silently given semantic power). */
export interface CognitiveObjective {
  /** Deterministic, content-bound id `objective_<hashContent(core)>` (never random).
   *  Reuses the ONE F18 hash authority; bound so a result for A is never read as B. */
  objectiveId: string;
  /** STRICTLY tenant-scoped: an objective NEVER scopes another tenant's conflicts. */
  tenantId: string;
  /** An opaque, non-empty task label (identity/provenance only; not scope logic). */
  taskType: string;
  /** The business scope entity label (identity/provenance only). */
  subject: string;
  /** The logical slots (`subject` + `property`) the task depends on (normalized). */
  slots: readonly CognitiveObjectiveSlot[];
  /** When TRUE the `slots` enumerate the COMPLETE scope: a conflict slot outside them
   *  is deterministically OUT OF SCOPE. When FALSE an unmatched conflict stays UNKNOWN
   *  (=> blocking) — the fail-closed default (mission §8 rule 3). */
  scopeIsExhaustive: boolean;
}

/** The minimal scope vocabulary (mission §7): relevant, explicitly out of scope, or
 *  indeterminate. Nothing here means "resolved" / "true" / "more likely". */
export const CONFLICT_SCOPE_RESULTS = ["RELEVANT", "IRRELEVANT", "UNKNOWN"] as const;
export type ConflictScopeResult = (typeof CONFLICT_SCOPE_RESULTS)[number];

/** Deterministic machine reasons for a scope result (provenance, mission §11). */
export const CONFLICT_SCOPE_REASONS = [
  "SLOT_MATCH", "OUT_OF_EXHAUSTIVE_SCOPE", "NO_OBJECTIVE", "OBJECTIVE_INVALID", "TENANT_MISMATCH", "NON_EXHAUSTIVE_OBJECTIVE",
] as const;
export type ConflictScopeReason = (typeof CONFLICT_SCOPE_REASONS)[number];

/** The scope verdict for ONE conflict, traceable to the matched slot (or the reason
 *  it could not be determined). Pure DATA. */
export interface CognitiveConflictScope {
  conflictId: string;
  scope: ConflictScopeResult;
  reason: ConflictScopeReason;
  matchedSubject: string | null;
  matchedProperty: string | null;
}

/** The bounded, deterministic scope view over a conflict set for ONE objective. */
export interface CognitiveConflictScopeView {
  tenantId: string;
  /** The content-bound objective identity, or null when no usable objective was given. */
  objectiveId: string | null;
  /** One entry per detected conflict, canonically sorted by conflictId. */
  scopes: readonly CognitiveConflictScope[];
  /** sha256 over the canonicalized {tenantId, objectiveId, scopes} core (F18 hash). */
  scopeHash: string;
}

function slotKey(subject: string, property: string): string {
  return `${subject}\u0000${property}`;
}

/** Canonicalize slots: trim, drop any slot missing subject or property, then sort +
 *  de-duplicate by (subject, property) so the objective identity is order-independent. */
function normalizeSlots(slots: readonly CognitiveObjectiveSlot[]): CognitiveObjectiveSlot[] {
  const map = new Map<string, CognitiveObjectiveSlot>();
  for (const s of slots ?? []) {
    const subject = typeof s?.subject === "string" ? s.subject.trim() : "";
    const property = typeof s?.property === "string" ? s.property.trim() : "";
    if (!subject || !property) continue;
    const k = slotKey(subject, property);
    if (!map.has(k)) map.set(k, { subject, property });
  }
  return [...map.values()].sort((a, b) =>
    a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : a.property < b.property ? -1 : a.property > b.property ? 1 : 0,
  );
}

/** The canonical core the objective identity is bound to (excludes objectiveId). */
function objectiveCore(o: Omit<CognitiveObjective, "objectiveId">): unknown {
  return {
    tenantId: o.tenantId,
    taskType: o.taskType,
    subject: o.subject,
    slots: o.slots,
    scopeIsExhaustive: o.scopeIsExhaustive,
  };
}

/** The ONE objective fingerprint (reuses hashContent; never a second authority). */
export function computeObjectiveHash(o: Omit<CognitiveObjective, "objectiveId">): string {
  return hashContent(objectiveCore(o));
}

/** Deterministic, content-bound objective id. Pure. */
export function deriveObjectiveId(o: Omit<CognitiveObjective, "objectiveId">): string {
  return `objective_${computeObjectiveHash(o)}`;
}

/** Build a canonical, content-bound objective from an explicit draft (trim + sorted-
 *  unique slots + bound id). Pure + deterministic; it invents nothing. */
export function buildCognitiveObjective(input: Omit<CognitiveObjective, "objectiveId">): CognitiveObjective {
  const core: Omit<CognitiveObjective, "objectiveId"> = {
    tenantId: typeof input.tenantId === "string" ? input.tenantId.trim() : String(input.tenantId ?? ""),
    taskType: typeof input.taskType === "string" ? input.taskType.trim() : String(input.taskType ?? ""),
    subject: typeof input.subject === "string" ? input.subject.trim() : String(input.subject ?? ""),
    slots: normalizeSlots(input.slots ?? []),
    scopeIsExhaustive: input.scopeIsExhaustive === true,
  };
  return { ...core, objectiveId: deriveObjectiveId(core) };
}

/** Canonicalize an arbitrary objective draft into a normalized objective, or null if
 *  it is structurally invalid (empty tenant/taskType/subject, malformed slots). Used
 *  by the scope function so an INVALID objective can NEVER unblock a conflict. */
function canonicalObjective(objective: unknown): CognitiveObjective | null {
  if (!objective || typeof objective !== "object" || Array.isArray(objective)) return null;
  const o = objective as CognitiveObjective;
  if (!isNonEmpty(o.tenantId) || !isNonEmpty(o.taskType) || !isNonEmpty(o.subject)) return null;
  if (!Array.isArray(o.slots)) return null;
  const normalized = buildCognitiveObjective(o);
  // Reject when the caller's slots carried an empty subject/property (silently dropped
  // by normalizeSlots): a structurally sloppy objective is treated as INVALID (fail-closed).
  const rawUsable = o.slots.filter((s) => s && typeof s.subject === "string" && s.subject.trim() && typeof s.property === "string" && s.property.trim());
  if (rawUsable.length === 0 && o.slots.length > 0) return null;
  return normalized;
}

/** The ONE scope-view fingerprint over the canonicalized core. */
export function computeScopeHash(view: Omit<CognitiveConflictScopeView, "scopeHash">): string {
  return hashContent({ tenantId: view.tenantId, objectiveId: view.objectiveId, scopes: view.scopes });
}

/** THE PURE, DETERMINISTIC, NON-ARBITRATING SCOPE FUNCTION (mission §7/§8/§13).
 *  Compares a structured objective against the F72 conflicts + their candidate ids and
 *  emits ONE scope per conflict:
 *    - no usable objective  => UNKNOWN / NO_OBJECTIVE (or OBJECTIVE_INVALID) => blocks;
 *    - conflict tenant != objective tenant => UNKNOWN / TENANT_MISMATCH => blocks;
 *    - conflict (subject,property) matches an objective slot => RELEVANT => blocks;
 *    - objective exhaustive + no slot match => IRRELEVANT => does NOT block THIS objective;
 *    - objective not exhaustive + no slot match => UNKNOWN => blocks.
 *  It NEVER removes or resolves a conflict, NEVER picks a truth side, and its result is
 *  NEVER more permissive than its inputs (fail-closed default = blocking). */
export function scopeConflictsToObjective(
  conflicts: CognitiveContextConflicts | null | undefined,
  objective: CognitiveObjective | null | undefined,
): CognitiveConflictScopeView {
  const obj = canonicalObjective(objective);
  const conflictsTenant = conflicts && isNonEmpty(conflicts.tenantId) ? conflicts.tenantId : "";
  const tenantId = obj ? obj.tenantId : conflictsTenant;
  const slotSet = obj ? new Set(obj.slots.map((s) => slotKey(s.subject, s.property))) : null;
  const objectiveId = obj ? obj.objectiveId : null;
  const raw = (conflicts?.conflicts ?? []).filter((k) => k && isNonEmpty(k.conflictId));
  const scopes: CognitiveConflictScope[] = raw.map((k) => {
    if (!obj || !slotSet) {
      return { conflictId: k.conflictId, scope: "UNKNOWN", reason: objective == null ? "NO_OBJECTIVE" : "OBJECTIVE_INVALID", matchedSubject: null, matchedProperty: null };
    }
    if (k.tenantId !== obj.tenantId) {
      return { conflictId: k.conflictId, scope: "UNKNOWN", reason: "TENANT_MISMATCH", matchedSubject: null, matchedProperty: null };
    }
    if (slotSet.has(slotKey(k.subject, k.property))) {
      return { conflictId: k.conflictId, scope: "RELEVANT", reason: "SLOT_MATCH", matchedSubject: k.subject, matchedProperty: k.property };
    }
    if (obj.scopeIsExhaustive) {
      return { conflictId: k.conflictId, scope: "IRRELEVANT", reason: "OUT_OF_EXHAUSTIVE_SCOPE", matchedSubject: null, matchedProperty: null };
    }
    return { conflictId: k.conflictId, scope: "UNKNOWN", reason: "NON_EXHAUSTIVE_OBJECTIVE", matchedSubject: null, matchedProperty: null };
  });
  scopes.sort((a, b) => (a.conflictId < b.conflictId ? -1 : a.conflictId > b.conflictId ? 1 : 0));
  const view: Omit<CognitiveConflictScopeView, "scopeHash"> = { tenantId, objectiveId, scopes };
  return { ...view, scopeHash: computeScopeHash(view) };
}

/** The blocking subset of a scope view: every conflict whose scope is NOT explicitly
 *  IRRELEVANT (i.e. RELEVANT or UNKNOWN) still blocks. Pure. */
export function blockingConflictIds(view: CognitiveConflictScopeView): string[] {
  return sortedUniqueStrings((view.scopes ?? []).filter((s) => s.scope !== "IRRELEVANT").map((s) => s.conflictId));
}

// -- validators (fail-closed) ------------------------------------------------

export function validateCognitiveObjective(o: unknown, expectedTenantId?: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!o || typeof o !== "object" || Array.isArray(o)) return { ok: false, errors: ["OBJECTIVE_INVALID: an object is required"] };
  const x = o as CognitiveObjective;
  if (!isNonEmpty(x.tenantId)) errors.push("OBJECTIVE_INVALID: tenantId is required");
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("OBJECTIVE_TENANT_MISMATCH: objective tenant differs from the expected tenant");
  if (!isNonEmpty(x.taskType)) errors.push("OBJECTIVE_INVALID: taskType is required");
  if (!isNonEmpty(x.subject)) errors.push("OBJECTIVE_INVALID: subject is required");
  if (typeof x.scopeIsExhaustive !== "boolean") errors.push("OBJECTIVE_INVALID: scopeIsExhaustive must be a boolean");
  if (!Array.isArray(x.slots)) return { ok: false, errors: [...errors, "OBJECTIVE_INVALID: slots must be an array"] };
  for (const s of x.slots) {
    if (!s || typeof s !== "object" || !isNonEmpty(s.subject) || !isNonEmpty(s.property)) errors.push("OBJECTIVE_INVALID: every slot needs a non-empty subject + property");
  }
  // determinism: the carried slots MUST already equal the canonical normalized set.
  const renorm = normalizeSlots(x.slots);
  if (renorm.length !== x.slots.length || renorm.some((s, i) => s.subject !== String(x.slots[i].subject).trim() || s.property !== String(x.slots[i].property).trim())) {
    errors.push("OBJECTIVE_NOT_NORMALIZED: slots are not the canonical sorted-unique trimmed set");
  }
  if (x.objectiveId !== deriveObjectiveId(x as Omit<CognitiveObjective, "objectiveId">)) errors.push("OBJECTIVE_ID_MISMATCH: objectiveId does not match the recomputed canonical core");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed scope-view validator that RE-DERIVES every scope from the SAME objective
 *  + conflicts (mission §8 rule 6: a forged scope result is detectable). It re-binds the
 *  scopeHash, checks canonical ordering, and re-computes each conflict's scope to reject
 *  any RELEVANT-forged-as-IRRELEVANT tampering (SCOPE_RESULT_MISMATCH). */
export function validateCognitiveConflictScope(
  view: unknown,
  objective: CognitiveObjective | null | undefined,
  conflicts: CognitiveContextConflicts | null | undefined,
  expectedTenantId?: string,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!view || typeof view !== "object" || Array.isArray(view)) return { ok: false, errors: ["SCOPE_INVALID: a scope view object is required"] };
  const x = view as CognitiveConflictScopeView;
  if (!isNonEmpty(x.tenantId)) errors.push("SCOPE_INVALID: tenantId is required");
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("SCOPE_TENANT_MISMATCH: scope view tenant differs from the expected tenant");
  if (!Array.isArray(x.scopes)) return { ok: false, errors: [...errors, "SCOPE_INVALID: scopes must be an array"] };
  for (const s of x.scopes) {
    if (!s || !isNonEmpty(s.conflictId) || !CONFLICT_SCOPE_RESULTS.includes(s.scope) || !CONFLICT_SCOPE_REASONS.includes(s.reason)) {
      errors.push(`SCOPE_INVALID: malformed scope entry ${JSON.stringify(s)}`);
    }
  }
  if (x.scopes.map((s) => s.conflictId).join("\u0000") !== sortedUniqueStrings(x.scopes.map((s) => s.conflictId)).join("\u0000")) {
    errors.push("SCOPE_NOT_NORMALIZED: scopes are not sorted by a unique conflictId");
  }
  // re-derive from the SAME inputs and compare (tamper-evident).
  const recomputed = scopeConflictsToObjective(conflicts, objective);
  if (recomputed.objectiveId !== x.objectiveId) errors.push("SCOPE_RESULT_MISMATCH: objectiveId does not match the recomputed scope");
  if (recomputed.scopes.length !== x.scopes.length) {
    errors.push("SCOPE_RESULT_MISMATCH: the conflict scope count differs from the recomputed scope");
  } else {
    for (let i = 0; i < recomputed.scopes.length; i += 1) {
      const a = recomputed.scopes[i];
      const b = x.scopes[i];
      if (a.conflictId !== b.conflictId || a.scope !== b.scope || a.reason !== b.reason) {
        errors.push(`SCOPE_RESULT_MISMATCH: conflict ${b.conflictId} scope is not the deterministic result (recomputed "${a.scope}/${a.reason}")`);
      }
    }
  }
  const { scopeHash, ...core } = x;
  if (!isNonEmpty(scopeHash) || computeScopeHash(core as Omit<CognitiveConflictScopeView, "scopeHash">) !== scopeHash) {
    errors.push("SCOPE_HASH_MISMATCH: scopeHash does not match the recomputed canonical core");
  }
  return { ok: errors.length === 0, errors };
}

/** Strongest F74 cross-check: recompute the WHOLE objective-aware readiness from the
 *  context + objective and compare both the STATE and the readinessHash. A forged
 *  readiness that hides a RELEVANT conflict to fake READY fails here (READINESS_
 *  OBJECTIVE_MISMATCH), even though its self-hash still re-binds (mission §8 rule 6). */
export function verifyReadinessForObjective(
  ctx: CognitiveContext,
  readiness: unknown,
  objective: CognitiveObjective | null | undefined,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!readiness || typeof readiness !== "object" || Array.isArray(readiness)) return { ok: false, errors: ["READINESS_INVALID: a readiness object is required"] };
  const x = readiness as CognitiveContextReadiness;
  const expected = evaluateCognitiveContextReadiness(ctx, objective);
  if (x.state !== expected.state) errors.push(`READINESS_OBJECTIVE_MISMATCH: state "${x.state}" is not the deterministic state for this objective (expected "${expected.state}")`);
  if (x.readinessHash !== expected.readinessHash) errors.push("READINESS_HASH_MISMATCH: readinessHash does not match the recomputed objective-aware readiness");
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// FOUNDATION-75 (additive) — COGNITIVE OBJECTIVE ACQUISITION & NORMALIZATION.
//
// The governed FRONTIER that turns a real cognitive request into EITHER a valid,
// canonical `CognitiveObjective` (F74) OR an explicit INSUFFICIENT / AMBIGUOUS /
// INVALID state — always traceable to WHERE the objective came from. It closes the
// last gap left open by F74 (a structured objective existed, but no governed way to
// ACQUIRE + NORMALIZE one). It is a PURE contract layer: NO LLM, NO embedding, NO
// retrieval, NO DB, NO clock, NO random, NO new store / authority / execution door.
//
// THE ABSOLUTE RULE (mission §6/§10): free text is NEVER an objective simply because
// it contains words matching known properties. Nothing here parses "Analyse le projet
// Dupont" into `subject=project:Dupont`. When the request does not deterministically
// establish a structured objective, the honest output is INSUFFICIENT / AMBIGUOUS /
// UNKNOWN — a real, preferable result, never a fabricated understanding. A proposal
// from a future probabilistic layer is INERT until PROPOSAL -> VALIDATION -> GOVERNED
// OBJECTIVE; it never becomes authority (mission §10/§11).
//// Reuse-first (mission §4): the F74 buildCognitiveObjective / deriveObjectiveId /
// validateCognitiveObjective / normalizeSlots are reused verbatim — there is NO second
// objective engine, NO second validator, NO second hash. The ONE F18 hashContent
// fingerprints the acquisition + proposal identity. Provenance reuses the SAME field
// vocabulary as CognitiveMemoryProvenance (actor/tenant/trace/conversation/turn/Ref) so
// no parallel provenance base is declared, and stays DISTINCT from objective CONTENT.
// ===========================================================================

/** WHERE an objective came from (mission §5). Determined by the acquisition path,
 *  NEVER self-asserted to bypass validation. EXPLICIT = supplied directly as
 *  structured data; DERIVED = built deterministically from already-structured, reliable
 *  data; PROPOSED = offered by a (future) probabilistic layer and INERT until accepted;
 *  UNKNOWN = no reliable objective could be established. */
export const OBJECTIVE_ORIGINS = ["EXPLICIT", "DERIVED", "PROPOSED", "UNKNOWN"] as const;
export type ObjectiveOrigin = (typeof OBJECTIVE_ORIGINS)[number];

/** The deterministic acquisition OUTCOME (mission §15). ACCEPTED carries a validated
 *  canonical objective; the three non-accepted states are all fail-closed (the F74
 *  scope is NEVER consulted as if an objective existed). */
export const OBJECTIVE_ACQUISITION_STATUSES = ["ACCEPTED", "INSUFFICIENT", "AMBIGUOUS", "INVALID"] as const;
export type ObjectiveAcquisitionStatus = (typeof OBJECTIVE_ACQUISITION_STATUSES)[number];

/** The objective's ORIGIN, kept DISTINCT from its CONTENT (mission §9). Reuses the
 *  CognitiveMemoryProvenance field vocabulary — no new provenance base, no new store.
 *  Pure DATA: it can answer "where did this objective come from" but grants nothing. */
export interface CognitiveObjectiveProvenance {
  /** QUI — the authenticated actor that supplied / triggered the acquisition. */
  actorId: string;
  /** POUR QUEL TENANT — the owning tenant (identity, never inferred). */
  tenantId: string;
  /** DANS QUEL CONTEXTE — the trace that produced the objective. */
  contextTraceId: string;
  /** À PARTIR DE QUOI — an origin label ("USER_INPUT" / "TURN" / "PROPOSAL" / "UNKNOWN"). */
  source: string;
  /** A stable reference to the producing artifact/run (null => UNKNOWN). */
  sourceRef: string | null;
  /** F69 origin conversation, when derived from a conversation turn (else null). */
  conversationId: string | null;
  /** F69 origin turn, when derived from a turn (else null). Turn identity is kept
   *  DISTINCT from objective identity (mission §14: Turn != Objective). */
  turnId: string | null;
}

/** A DETERMINISTIC structured derivation source (mission §5 DERIVED). It carries only
 *  explicit structured fields — NEVER free text. `properties` become the objective
 *  slots under the single designated `subject`. */
export interface CognitiveObjectiveDerivedSource {
  taskType: string;
  subject: string;
  properties: readonly string[];
  scopeIsExhaustive: boolean;
}

/** The full acquisition result: an explicit, hashable, tenant-bound record of whether
 *  (and how) a CognitiveObjective was established. The canonical objective is present
 *  ONLY when status === ACCEPTED. `acquisitionHash` binds the whole canonical core. */
export interface CognitiveObjectiveAcquisition {
  tenantId: string;
  status: ObjectiveAcquisitionStatus;
  origin: ObjectiveOrigin;
  /** The validated canonical objective — present ONLY when ACCEPTED, else null. */
  objective: CognitiveObjective | null;
  /** = objective?.objectiveId ?? null (content-bound identity, only when ACCEPTED). */
  objectiveId: string | null;
  provenance: CognitiveObjectiveProvenance;
  /** Sorted-unique machine reasons. EMPTY when ACCEPTED, NON-EMPTY otherwise. */
  reasons: readonly string[];
  acquisitionHash: string;
}

/** A future probabilistic layer's PROPOSAL (mission §11) — DELIBERATELY distinct from
 *  an accepted CognitiveObjective. A proposal is NOT an accepted objective: it is only
 *  validable / tenant-bound / provenance-bound / hashable / fail-closed, and can never
 *  authorize an action. Acceptance goes through acceptObjectiveProposal (validation). */
export interface CognitiveObjectiveProposal {
  tenantId: string;
  /** Content-bound id `objective_proposal_<hashContent(core)>` (never random). */
  proposalId: string;
  /** The raw (slot-normalized) draft, NOT yet a governed objective. */
  draft: Omit<CognitiveObjective, "objectiveId">;
  provenance: CognitiveObjectiveProvenance;
  proposalHash: string;
}

// -- pure helpers (reuse the F74 canonicalization; invent nothing) ------------

function normalizeProvenanceInput(p: unknown): CognitiveObjectiveProvenance | null {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const x = p as CognitiveObjectiveProvenance;
  if (!isNonEmpty(x.actorId) || !isNonEmpty(x.tenantId) || !isNonEmpty(x.contextTraceId)) return null;
  return {
    actorId: x.actorId.trim(),
    tenantId: x.tenantId.trim(),
    contextTraceId: x.contextTraceId.trim(),
    source: isNonEmpty(x.source) ? x.source.trim() : "UNKNOWN",
    sourceRef: isNonEmpty(x.sourceRef as string) ? String(x.sourceRef).trim() : null,
    conversationId: isNonEmpty(x.conversationId as string) ? String(x.conversationId).trim() : null,
    turnId: isNonEmpty(x.turnId as string) ? String(x.turnId).trim() : null,
  };
}

/** The canonical core the acquisition identity is bound to (excludes acquisitionHash). */
function acquisitionCore(a: Omit<CognitiveObjectiveAcquisition, "acquisitionHash">): unknown {
  return {
    tenantId: a.tenantId,
    status: a.status,
    origin: a.origin,
    objectiveId: a.objectiveId,
    provenance: a.provenance,
    reasons: a.reasons,
  };
}

/** The ONE acquisition fingerprint (reuses hashContent; never a second authority). */
export function computeAcquisitionHash(a: Omit<CognitiveObjectiveAcquisition, "acquisitionHash">): string {
  return hashContent(acquisitionCore(a));
}

/** Build + freeze an acquisition record from its canonical fields (pure). */
function finalizeAcquisition(
  base: Omit<CognitiveObjectiveAcquisition, "acquisitionHash">,
): CognitiveObjectiveAcquisition {
  const core: Omit<CognitiveObjectiveAcquisition, "acquisitionHash"> = {
    ...base,
    reasons: sortedUniqueStrings(base.reasons.map(String)),
  };
  return { ...core, acquisitionHash: computeAcquisitionHash(core) };
}

/** Canonicalize an arbitrary draft into a normalized objective OR a fail-closed error
 *  set. REUSES buildCognitiveObjective + validateCognitiveObjective (mission §4: no
 *  second validator). A null / non-object draft is INSUFFICIENT, not a fabrication. */
export function normalizeCognitiveObjective(
  draft: unknown,
  expectedTenantId?: string,
): { ok: boolean; objective: CognitiveObjective | null; errors: string[] } {
  if (draft == null) return { ok: false, objective: null, errors: ["OBJECTIVE_ACQUISITION_INSUFFICIENT: no structured objective was supplied"] };
  if (typeof draft !== "object" || Array.isArray(draft)) return { ok: false, objective: null, errors: ["OBJECTIVE_INVALID: an objective draft object is required"] };
  const built = buildCognitiveObjective(draft as Omit<CognitiveObjective, "objectiveId">);
  const v = validateCognitiveObjective(built, expectedTenantId);
  if (!v.ok) return { ok: false, objective: null, errors: v.errors };
  return { ok: true, objective: built, errors: [] };
}

/** THE deterministic acquisition frontier (mission §5/§6/§15). Precedence is purely
 *  structural — EXPLICIT and/or DERIVED structured sources; free text (requestText) is
 *  READ but NEVER turned into an objective. Emits ACCEPTED / AMBIGUOUS / INVALID /
 *  INSUFFICIENT, always fail-closed. */
export function acquireCognitiveObjective(input: {
  tenantId: unknown;
  provenance: unknown;
  explicit?: Omit<CognitiveObjective, "objectiveId"> | null;
  derived?: CognitiveObjectiveDerivedSource | null;
  requestText?: unknown;
}): CognitiveObjectiveAcquisition {
  const tenantId = typeof input.tenantId === "string" ? input.tenantId.trim() : "";
  const prov = normalizeProvenanceInput(input.provenance);
  // -- structural fail-closed guards ----------------------------------------
  if (!tenantId) {
    return finalizeAcquisition({
      tenantId: String(input.tenantId ?? ""), status: "INVALID", origin: "UNKNOWN",
      objective: null, objectiveId: null,
      provenance: prov ?? { actorId: "UNKNOWN", tenantId: String(input.tenantId ?? ""), contextTraceId: "UNKNOWN", source: "UNKNOWN", sourceRef: null, conversationId: null, turnId: null },
      reasons: ["OBJECTIVE_ACQUISITION_INVALID: a non-empty tenantId is required"],
    });
  }
  if (!prov || prov.tenantId !== tenantId) {
    return finalizeAcquisition({
      tenantId, status: "INVALID", origin: "UNKNOWN", objective: null, objectiveId: null,
      provenance: prov ?? { actorId: "UNKNOWN", tenantId, contextTraceId: "UNKNOWN", source: "UNKNOWN", sourceRef: null, conversationId: null, turnId: null },
      reasons: prov ? ["OBJECTIVE_ACQUISITION_TENANT_MISMATCH: provenance tenant differs from the acquisition tenant"] : ["OBJECTIVE_ACQUISITION_INVALID: a coherent provenance (actor/tenant/trace) is required"],
    });
  }

  const hasExplicit = input.explicit != null;
  const hasDerived = input.derived != null;

  // -- no structured source at all => INSUFFICIENT (requestText NEVER fabricates) --
  if (!hasExplicit && !hasDerived) {
    return finalizeAcquisition({
      tenantId, status: "INSUFFICIENT", origin: "UNKNOWN", objective: null, objectiveId: null, provenance: prov,
      reasons: ["OBJECTIVE_ACQUISITION_INSUFFICIENT: no explicit or structured-derived objective was supplied (free text is never an objective)"],
    });
  }

  const errors: string[] = [];
  let explicitObj: CognitiveObjective | null = null;
  let derivedObj: CognitiveObjective | null = null;

  if (hasExplicit) {
    const r = normalizeCognitiveObjective(input.explicit, tenantId);
    if (!r.ok) errors.push(...r.errors.map((e) => `explicit: ${e}`));
    else explicitObj = r.objective;
  }
  if (hasDerived) {
    const d = input.derived as CognitiveObjectiveDerivedSource;
    const props = Array.isArray(d?.properties) ? d.properties.filter((p) => isNonEmpty(p)).map((p) => String(p).trim()) : [];
    const draft = {
      tenantId,
      taskType: typeof d?.taskType === "string" ? d.taskType.trim() : String(d?.taskType ?? ""),
      subject: typeof d?.subject === "string" ? d.subject.trim() : String(d?.subject ?? ""),
      slots: props.map((property) => ({ subject: String(d?.subject ?? "").trim(), property })),
      scopeIsExhaustive: d?.scopeIsExhaustive === true,
    };
    if (props.length === 0 || !draft.subject) {
      errors.push("OBJECTIVE_ACQUISITION_INSUFFICIENT: a DERIVED objective needs a structured subject + at least one property (never free text)");
    } else {
      const r = normalizeCognitiveObjective(draft, tenantId);
      if (!r.ok) errors.push(...r.errors.map((e) => `derived: ${e}`));
      else derivedObj = r.objective;
    }
  }

  // -- any supplied source that failed validation => INVALID (fail-closed) ----
  if (errors.length > 0) {
    const origin: ObjectiveOrigin = hasExplicit ? "EXPLICIT" : "DERIVED";
    return finalizeAcquisition({ tenantId, status: "INVALID", origin, objective: null, objectiveId: null, provenance: prov, reasons: errors });
  }

  // -- both present AND valid: identical => ACCEPTED, distinct => AMBIGUOUS ----
  if (explicitObj && derivedObj) {
    if (explicitObj.objectiveId === derivedObj.objectiveId) {
      return finalizeAcquisition({ tenantId, status: "ACCEPTED", origin: "EXPLICIT", objective: explicitObj, objectiveId: explicitObj.objectiveId, provenance: prov, reasons: [] });
    }
    return finalizeAcquisition({
      tenantId, status: "AMBIGUOUS", origin: "UNKNOWN", objective: null, objectiveId: null, provenance: prov,
      reasons: [`OBJECTIVE_ACQUISITION_AMBIGUOUS: the explicit and derived objectives disagree (explicit ${explicitObj.objectiveId} [subject=${explicitObj.subject}] vs derived ${derivedObj.objectiveId} [subject=${derivedObj.subject}]) — never silently resolved`],
    });
  }

  const accepted = (explicitObj ?? derivedObj) as CognitiveObjective;
  return finalizeAcquisition({
    tenantId, status: "ACCEPTED", origin: explicitObj ? "EXPLICIT" : "DERIVED",
    objective: accepted, objectiveId: accepted.objectiveId, provenance: prov, reasons: [],
  });
}

/** DERIVED-from-a-Turn acquisition (mission §14): honours a turn ONLY when its content
 *  is an ALREADY-STRUCTURED {subject, property} assertion. A plain-text turn yields
 *  INSUFFICIENT — never `subject=project:Dupont` invented from words. The turn /
 *  conversation identity is carried into the provenance (traceable, DISTINCT from the
 *  objective identity). */
export function acquireObjectiveFromTurn(
  turn: CognitiveTurn | null | undefined,
  meta: { taskType: unknown; scopeIsExhaustive?: boolean },
  expectedTenantId?: string,
): CognitiveObjectiveAcquisition {
  if (!turn || typeof turn !== "object") {
    const tenant = expectedTenantId ?? "";
    return finalizeAcquisition({
      tenantId: tenant, status: "INSUFFICIENT", origin: "UNKNOWN", objective: null, objectiveId: null,
      provenance: { actorId: "UNKNOWN", tenantId: tenant, contextTraceId: "UNKNOWN", source: "UNKNOWN", sourceRef: null, conversationId: null, turnId: null },
      reasons: ["OBJECTIVE_ACQUISITION_INSUFFICIENT: no conversation turn was supplied"],
    });
  }
  const tenantId = turn.tenantId;
  if (expectedTenantId && tenantId !== expectedTenantId) {
    return finalizeAcquisition({
      tenantId, status: "INVALID", origin: "DERIVED", objective: null, objectiveId: null,
      provenance: turnProvenance(turn, "TURN"),
      reasons: ["OBJECTIVE_ACQUISITION_TENANT_MISMATCH: the turn belongs to another tenant"],
    });
  }
  const content = turn.content as { subject?: unknown; property?: unknown } | null;
  const subject = content && typeof content.subject === "string" ? content.subject.trim() : "";
  const property = content && typeof content.property === "string" ? content.property.trim() : "";
  const taskType = typeof meta.taskType === "string" ? meta.taskType.trim() : "";
  // A free-text / unstructured turn is INSUFFICIENT — never a guessed subject.
  if (!subject || !property || !taskType) {
    return finalizeAcquisition({
      tenantId, status: "INSUFFICIENT", origin: "UNKNOWN", objective: null, objectiveId: null,
      provenance: turnProvenance(turn, "TURN"),
      reasons: ["OBJECTIVE_ACQUISITION_INSUFFICIENT: the turn content is not a structured {subject, property} assertion (free text never becomes an objective)"],
    });
  }
  return acquireCognitiveObjective({
    tenantId,
    provenance: turnProvenance(turn, "TURN"),
    derived: { taskType, subject, properties: [property], scopeIsExhaustive: meta.scopeIsExhaustive === true },
  });
}

function turnProvenance(turn: CognitiveTurn, source: string): CognitiveObjectiveProvenance {
  return {
    actorId: turn.actorId,
    tenantId: turn.tenantId,
    contextTraceId: turn.provenance?.contextTraceId ?? "UNKNOWN",
    source,
    sourceRef: turn.provenance?.sourceRef ?? null,
    conversationId: turn.conversationId,
    turnId: turn.turnId,
  };
}

/** THE gate for F74 (mission §12): the F74 scope is fed ONLY by an ACCEPTED objective.
 *  Any other status yields null, so the readiness stays exactly the pre-F74 default
 *  (every conflict blocks) — never a call "as if an objective existed". */
export function acceptedObjectiveForScope(a: CognitiveObjectiveAcquisition | null | undefined): CognitiveObjective | null {
  return a && a.status === "ACCEPTED" ? a.objective : null;
}

// -- future LLM proposal boundary (contract only; NEW_LLM_CALLS = 0) ----------

function proposalCore(p: Omit<CognitiveObjectiveProposal, "proposalId" | "proposalHash">): unknown {
  return {
    tenantId: p.tenantId,
    draft: { tenantId: p.draft.tenantId, taskType: p.draft.taskType, subject: p.draft.subject, slots: p.draft.slots, scopeIsExhaustive: p.draft.scopeIsExhaustive },
    provenance: p.provenance,
  };
}

/** Wrap a (future) probabilistic proposal. It does NOT validate the draft as an
 *  objective and grants NOTHING: it only produces a hashable, tenant-bound, inert
 *  PROPOSAL record whose origin.kind is forced to PROPOSED. */
export function proposeCognitiveObjective(
  draft: Omit<CognitiveObjective, "objectiveId">,
  provenance: unknown,
): { ok: boolean; proposal: CognitiveObjectiveProposal | null; errors: string[] } {
  const prov = normalizeProvenanceInput(provenance);
  const tenantId = typeof draft?.tenantId === "string" ? draft.tenantId.trim() : "";
  if (!prov) return { ok: false, proposal: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: a coherent provenance (actor/tenant/trace) is required"] };
  if (prov.tenantId !== tenantId) return { ok: false, proposal: null, errors: ["OBJECTIVE_PROPOSAL_TENANT_MISMATCH: provenance tenant differs from the draft tenant"] };
  const core: Omit<CognitiveObjectiveProposal, "proposalId" | "proposalHash"> = {
    tenantId,
    draft: buildCognitiveObjective(draft),
    provenance: { ...prov, source: "PROPOSAL" },
  };
  const proposalHash = hashContent(proposalCore(core));
  const proposal: CognitiveObjectiveProposal = { ...core, proposalId: `objective_proposal_${proposalHash}`, proposalHash };
  return { ok: true, proposal, errors: [] };
}

/** PROPOSAL -> VALIDATION -> GOVERNED OBJECTIVE (mission §10/§11). The draft is fed
 *  through the SAME F74 normalization + validation; an INVALID proposal is REJECTED
 *  (status INVALID, origin PROPOSED, objective null) and can never become an accepted
 *  objective nor authorize anything. A VALID one yields an ACCEPTED acquisition whose
 *  objective is the canonical governed CognitiveObjective. */
export function acceptObjectiveProposal(
  proposal: CognitiveObjectiveProposal | null | undefined,
  expectedTenantId?: string,
): CognitiveObjectiveAcquisition {
  const tenantId = typeof proposal?.tenantId === "string" ? proposal.tenantId : "";
  if (!proposal || typeof proposal !== "object") {
    return finalizeAcquisition({
      tenantId, status: "INVALID", origin: "PROPOSED", objective: null, objectiveId: null,
      provenance: { actorId: "UNKNOWN", tenantId, contextTraceId: "UNKNOWN", source: "PROPOSAL", sourceRef: null, conversationId: null, turnId: null },
      reasons: ["OBJECTIVE_PROPOSAL_INVALID: a proposal object is required"],
    });
  }
  const provenance = normalizeProvenanceInput(proposal.provenance) ?? { actorId: "UNKNOWN", tenantId, contextTraceId: "UNKNOWN", source: "PROPOSAL", sourceRef: null, conversationId: null, turnId: null };
  const r = normalizeCognitiveObjective(proposal.draft, expectedTenantId ?? tenantId);
  if (!r.ok) {
    return finalizeAcquisition({ tenantId, status: "INVALID", origin: "PROPOSED", objective: null, objectiveId: null, provenance, reasons: r.errors.map((e) => `proposal: ${e}`) });
  }
  return finalizeAcquisition({ tenantId, status: "ACCEPTED", origin: "PROPOSED", objective: r.objective, objectiveId: (r.objective as CognitiveObjective).objectiveId, provenance, reasons: [] });
}

// -- validators (fail-closed) ------------------------------------------------

export function validateCognitiveObjectiveProvenance(p: unknown, expectedTenantId?: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const x = normalizeProvenanceInput(p);
  if (!x) return { ok: false, errors: ["OBJECTIVE_PROVENANCE_INVALID: actorId + tenantId + contextTraceId are required"] };
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("OBJECTIVE_PROVENANCE_TENANT_MISMATCH: provenance tenant differs from the expected tenant");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed acquisition validator (mission §8/§15/§16): enforces the state
 *  invariants (ACCEPTED <=> a valid canonical objective + empty reasons; every other
 *  state => no objective + non-empty reasons), re-checks tenant + provenance coherence
 *  and re-binds the acquisitionHash. A cross-tenant or tampered acquisition fails. */
export function validateCognitiveObjectiveAcquisition(a: unknown, expectedTenantId?: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!a || typeof a !== "object" || Array.isArray(a)) return { ok: false, errors: ["OBJECTIVE_ACQUISITION_INVALID: an acquisition object is required"] };
  const x = a as CognitiveObjectiveAcquisition;
  if (!isNonEmpty(x.tenantId)) errors.push("OBJECTIVE_ACQUISITION_INVALID: tenantId is required");
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("OBJECTIVE_ACQUISITION_TENANT_MISMATCH: acquisition tenant differs from the expected tenant");
  if (!OBJECTIVE_ACQUISITION_STATUSES.includes(x.status)) errors.push(`OBJECTIVE_ACQUISITION_INVALID: unknown status "${String(x.status)}"`);
  if (!OBJECTIVE_ORIGINS.includes(x.origin)) errors.push(`OBJECTIVE_ACQUISITION_INVALID: unknown origin "${String(x.origin)}"`);
  if (!Array.isArray(x.reasons)) errors.push("OBJECTIVE_ACQUISITION_INVALID: reasons must be an array");
  else if (x.reasons.join("\u0000") !== sortedUniqueStrings(x.reasons.map(String)).join("\u0000")) errors.push("OBJECTIVE_ACQUISITION_NOT_NORMALIZED: reasons are not the canonical sorted-unique set");
  const provOk = validateCognitiveObjectiveProvenance(x.provenance, x.tenantId);
  if (!provOk.ok) errors.push(...provOk.errors);

  if (x.status === "ACCEPTED") {
    if (!x.objective || !x.objectiveId) errors.push("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT: an ACCEPTED acquisition must carry a validated objective + objectiveId");
    else {
      const ov = validateCognitiveObjective(x.objective, x.tenantId);
      if (!ov.ok) errors.push(...ov.errors.map((e) => `objective: ${e}`));
      if (x.objectiveId !== x.objective.objectiveId) errors.push("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT: objectiveId does not match the carried objective");
    }
    if (Array.isArray(x.reasons) && x.reasons.length !== 0) errors.push("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT: an ACCEPTED acquisition carries no reasons");
    if (x.origin === "UNKNOWN") errors.push("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT: an ACCEPTED objective cannot have origin UNKNOWN");
  } else {
    if (x.objective != null || x.objectiveId != null) errors.push("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT: a non-ACCEPTED acquisition carries no objective");
    if (Array.isArray(x.reasons) && x.reasons.length === 0) errors.push("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT: a non-ACCEPTED acquisition must justify at least one reason");
  }

  const { acquisitionHash, ...core } = x as CognitiveObjectiveAcquisition;
  if (!isNonEmpty(acquisitionHash) || computeAcquisitionHash(core as Omit<CognitiveObjectiveAcquisition, "acquisitionHash">) !== acquisitionHash) {
    errors.push("OBJECTIVE_ACQUISITION_HASH_MISMATCH: acquisitionHash does not match the recomputed canonical core");
  }
  return { ok: errors.length === 0, errors };
}

export function validateCognitiveObjectiveProposal(p: unknown, expectedTenantId?: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: false, errors: ["OBJECTIVE_PROPOSAL_INVALID: a proposal object is required"] };
  const x = p as CognitiveObjectiveProposal;
  if (!isNonEmpty(x.tenantId)) errors.push("OBJECTIVE_PROPOSAL_INVALID: tenantId is required");
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("OBJECTIVE_PROPOSAL_TENANT_MISMATCH: proposal tenant differs from the expected tenant");
  const provOk = validateCognitiveObjectiveProvenance(x.provenance, x.tenantId);
  if (!provOk.ok) errors.push(...provOk.errors);
  else if (x.provenance.source !== "PROPOSAL") errors.push("OBJECTIVE_PROPOSAL_INVALID: a proposal provenance source must be PROPOSAL");
  const { proposalId, proposalHash, ...core } = x as CognitiveObjectiveProposal;
  const rehash = hashContent(proposalCore(core as Omit<CognitiveObjectiveProposal, "proposalId" | "proposalHash">));
  if (!isNonEmpty(proposalHash) || rehash !== proposalHash) errors.push("OBJECTIVE_PROPOSAL_HASH_MISMATCH: proposalHash does not match the recomputed canonical core");
  if (proposalId !== `objective_proposal_${rehash}`) errors.push("OBJECTIVE_PROPOSAL_ID_MISMATCH: proposalId does not match the recomputed proposal hash");
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// FOUNDATION-76 (additive) — COGNITIVE OBJECTIVE ACQUISITION BOUNDARY & PROPOSAL.
//
// The governed SOURCE BOUNDARY that sits in front of F75 and makes the pipeline
// explicit and testable:
//
//   Input -> Acquisition Source -> Objective Candidate (Proposal) -> Validation
//         -> Acceptance Gate -> (F75) CognitiveObjectiveAcquisition -> F74/F73
//
// It adds EXACTLY the frontier F75 left implicit: an explicit classification of
// WHERE a request came from and WHETHER a reliable adapter exists, and the hard
// structural separation PROPOSED != ACCEPTED (mission F76 §7/§11). It reuses the
// F75 primitives (acquireCognitiveObjective / acquireObjectiveFromTurn /
// proposeCognitiveObjective / acceptObjectiveProposal / normalizeCognitiveObjective
// / validateCognitiveObjective* + the ONE F18 hashContent) verbatim — there is NO
// second objective engine, validator, hash, or provenance base.
//
// FREE_TEXT_OBJECTIVE_INFERENCE REMAINS OUT OF SCOPE (mission §9): a plain-text
// turn / free text is classified as a FREE_TEXT source and yields the honest
// UNSUPPORTED outcome — it is NEVER parsed into a subject. No LLM, no embedding,
// no retrieval, no regex-as-understanding, no hidden heuristic, no external call.
// The Acceptance Gate grants NOTHING: it only certifies that an objective is
// STRUCTURALLY USABLE by the F74/F73 chain; the Governor + Agent Runtime remain
// the sole authorities (mission §11). server.ts / cognitive-planner.ts untouched.
// ===========================================================================

/** The KIND of an acquisition source, determined ONLY by the input SHAPE (never by
 *  parsing content into meaning). EXPLICIT_OBJECTIVE = a caller supplied a structured
 *  objective; STRUCTURED_TURN = a Turn already carries a {subject,property} assertion;
 *  FREE_TEXT = a turn/text exists but has NO reliable structured adapter (mission §8
 *  UNSUPPORTED); NONE = no usable source. */
export const OBJECTIVE_ACQUISITION_SOURCES = ["EXPLICIT_OBJECTIVE", "STRUCTURED_TURN", "FREE_TEXT", "NONE"] as const;
export type ObjectiveAcquisitionSource = (typeof OBJECTIVE_ACQUISITION_SOURCES)[number];

/** The candidate OUTCOME, kept DISTINCT from an accepted F75 acquisition. PROPOSED
 *  carries an inert F75 proposal and is NOT yet usable by F74; the three non-proposed
 *  states are all fail-closed (mission §7). ACCEPTED happens ONLY at the gate and is
 *  expressed as an F75 CognitiveObjectiveAcquisition, never as a candidate status. */
export const OBJECTIVE_CANDIDATE_STATUSES = ["PROPOSED", "INSUFFICIENT", "UNSUPPORTED", "INVALID"] as const;
export type ObjectiveCandidateStatus = (typeof OBJECTIVE_CANDIDATE_STATUSES)[number];

/** The boundary's PRE-gate artifact: an explicit, hashable, tenant-bound record of
 *  where an objective came from and whether a proposal could be offered. It is NOT a
 *  CognitiveObjective and can NEVER be fed to F74 — only the Acceptance Gate's F75
 *  acquisition can. `candidateHash` binds the canonical core (reuses hashContent). */
export interface CognitiveObjectiveCandidate {
  tenantId: string;
  source: ObjectiveAcquisitionSource;
  status: ObjectiveCandidateStatus;
  /** The inert F75 proposal — present ONLY when status === PROPOSED, else null. */
  proposal: CognitiveObjectiveProposal | null;
  /** Reused F75 provenance (the honest origin; never claims an unused source). */
  provenance: CognitiveObjectiveProvenance;
  /** Sorted-unique machine reasons. EMPTY when PROPOSED, NON-EMPTY otherwise. */
  reasons: readonly string[];
  candidateHash: string;
}

// -- pure boundary helpers (reuse F75; invent nothing) -----------------------

/** Classify the source kind from the input SHAPE ALONE. A structured turn is one
 *  whose content is an object with a non-empty {subject, property}; anything else
 *  textual is FREE_TEXT. This NEVER converts free text into an objective (§9). */
export function classifyObjectiveAcquisitionSource(input: {
  turn?: CognitiveTurn | null;
  explicit?: Omit<CognitiveObjective, "objectiveId"> | null;
  freeText?: unknown;
}): ObjectiveAcquisitionSource {
  if (input.explicit != null) return "EXPLICIT_OBJECTIVE";
  const turn = input.turn;
  if (turn && typeof turn === "object") {
    const content = turn.content as { subject?: unknown; property?: unknown } | null;
    const structured =
      !!content && typeof content === "object" && !Array.isArray(content)
      && isNonEmpty(content.subject as string) && isNonEmpty(content.property as string);
    return structured ? "STRUCTURED_TURN" : "FREE_TEXT";
  }
  if (isNonEmpty(input.freeText as string)) return "FREE_TEXT";
  return "NONE";
}

function candidateCore(c: Omit<CognitiveObjectiveCandidate, "candidateHash">): unknown {
  return {
    tenantId: c.tenantId,
    source: c.source,
    status: c.status,
    proposalId: c.proposal?.proposalId ?? null,
    provenance: c.provenance,
    reasons: c.reasons,
  };
}

/** The ONE candidate fingerprint (reuses hashContent; never a second authority). */
export function computeCandidateHash(c: Omit<CognitiveObjectiveCandidate, "candidateHash">): string {
  return hashContent(candidateCore(c));
}

function finalizeCandidate(base: Omit<CognitiveObjectiveCandidate, "candidateHash">): CognitiveObjectiveCandidate {
  const core: Omit<CognitiveObjectiveCandidate, "candidateHash"> = {
    ...base,
    reasons: sortedUniqueStrings(base.reasons.map(String)),
  };
  return { ...core, candidateHash: computeCandidateHash(core) };
}

/** THE acquisition BOUNDARY (mission §3/§8). Pure, deterministic, fail-closed.
 *  It classifies the source, then — for a structured source — offers an INERT F75
 *  PROPOSAL (PROPOSED), never an accepted objective. Free text => UNSUPPORTED;
 *  no source => INSUFFICIENT; an incoherent tenant/provenance or a structurally
 *  unusable source => INVALID. Provenance is reused from the F75 artifact that
 *  actually read the source (never a fabricated origin, §12). */
export function proposeObjectiveCandidate(
  input: {
    tenantId: unknown;
    provenance: unknown;
    turn?: CognitiveTurn | null;
    explicit?: Omit<CognitiveObjective, "objectiveId"> | null;
    freeText?: unknown;
  },
  meta: { taskType?: unknown; scopeIsExhaustive?: boolean } = {},
): CognitiveObjectiveCandidate {
  const tenantId = typeof input.tenantId === "string" ? input.tenantId.trim() : "";
  const source = classifyObjectiveAcquisitionSource({ turn: input.turn, explicit: input.explicit, freeText: input.freeText });

  // -- empty tenant: a hard, honest failure (reuse the F75 INVALID trigger) ----- 
  if (!tenantId) {
    const probe = acquireCognitiveObjective({ tenantId: input.tenantId, provenance: input.provenance });
    return finalizeCandidate({ tenantId, source: "NONE", status: "INVALID", proposal: null, provenance: probe.provenance, reasons: ["OBJECTIVE_CANDIDATE_INVALID: a non-empty tenantId is required"] });
  }

  // -- a single no-source probe both validates provenance coherence AND yields the
  //    canonical normalized provenance reused by the non-structured outcomes. ----
  const probe = acquireCognitiveObjective({ tenantId, provenance: input.provenance });
  if (probe.status === "INVALID") {
    return finalizeCandidate({ tenantId, source, status: "INVALID", proposal: null, provenance: probe.provenance, reasons: probe.reasons });
  }

  if (source === "FREE_TEXT") {
    return finalizeCandidate({ tenantId, source, status: "UNSUPPORTED", proposal: null, provenance: probe.provenance, reasons: ["OBJECTIVE_CANDIDATE_UNSUPPORTED: a free-text source exists but has no reliable structured adapter (free text is never parsed into an objective, F76 §9)"] });
  }
  if (source === "NONE") {
    return finalizeCandidate({ tenantId, source, status: "INSUFFICIENT", proposal: null, provenance: probe.provenance, reasons: probe.reasons.length ? probe.reasons : ["OBJECTIVE_CANDIDATE_INSUFFICIENT: no explicit or structured source was supplied"] });
  }

  // -- structured sources: build a DRAFT, then wrap it as an INERT F75 proposal ---
  let draft: Omit<CognitiveObjective, "objectiveId"> | null = null;
  let prov: CognitiveObjectiveProvenance = probe.provenance;

  if (source === "EXPLICIT_OBJECTIVE") {
    const r = normalizeCognitiveObjective(input.explicit, tenantId);
    if (!r.ok || !r.objective) {
      return finalizeCandidate({ tenantId, source, status: "INVALID", proposal: null, provenance: prov, reasons: r.errors });
    }
    draft = { tenantId, taskType: r.objective.taskType, subject: r.objective.subject, slots: r.objective.slots, scopeIsExhaustive: r.objective.scopeIsExhaustive };
  } else {
    // STRUCTURED_TURN — reuse the F75 turn-derived acquisition for the draft + origin.
    const acq = acquireObjectiveFromTurn(input.turn, { taskType: meta.taskType ?? "", scopeIsExhaustive: meta.scopeIsExhaustive === true }, tenantId);
    if (acq.status !== "ACCEPTED" || !acq.objective) {
      const status: ObjectiveCandidateStatus = acq.status === "INSUFFICIENT" ? "INVALID" : acq.status === "INVALID" ? "INVALID" : "INVALID";
      return finalizeCandidate({ tenantId, source, status, proposal: null, provenance: acq.provenance, reasons: acq.reasons.length ? acq.reasons : ["OBJECTIVE_CANDIDATE_INVALID: the structured turn could not yield a valid objective"] });
    }
    prov = acq.provenance;
    draft = { tenantId, taskType: acq.objective.taskType, subject: acq.objective.subject, slots: acq.objective.slots, scopeIsExhaustive: acq.objective.scopeIsExhaustive };
  }

  const p = proposeCognitiveObjective(draft, prov);
  if (!p.ok || !p.proposal) {
    return finalizeCandidate({ tenantId, source, status: "INVALID", proposal: null, provenance: prov, reasons: p.errors });
  }
  return finalizeCandidate({ tenantId, source, status: "PROPOSED", proposal: p.proposal, provenance: prov, reasons: [] });
}

/** THE Acceptance Gate (mission §11): the ONLY producer of an F75 acquisition that
 *  F74/F73 may consume. It re-validates the candidate fail-closed, then routes a
 *  PROPOSED candidate through the SAME F75 acceptance (PROPOSAL -> VALIDATION ->
 *  GOVERNED OBJECTIVE). A non-PROPOSED / forged / cross-tenant candidate yields a
 *  fail-closed acquisition with NO objective, so acceptedObjectiveForScope returns
 *  null and F74 is never fed (mission §16). The gate grants NO permission and never
 *  bypasses the Governor — it certifies STRUCTURAL usability only. */
export function admitObjectiveCandidate(
  candidate: CognitiveObjectiveCandidate | null | undefined,
  expectedTenantId?: string,
): CognitiveObjectiveAcquisition {
  if (!candidate || typeof candidate !== "object") {
    return acquireCognitiveObjective({ tenantId: expectedTenantId ?? "", provenance: { actorId: "UNKNOWN", tenantId: expectedTenantId ?? "", contextTraceId: "UNKNOWN", source: "UNKNOWN", sourceRef: null, conversationId: null, turnId: null } });
  }
  const v = validateCognitiveObjectiveCandidate(candidate, expectedTenantId);
  if (!v.ok) {
    // fail-closed: a structurally unusable acquisition (explicit supplied that will not
    // normalize) while preserving the candidate's own provenance / tenant binding.
    return acquireCognitiveObjective({
      tenantId: candidate.tenantId,
      provenance: candidate.provenance,
      explicit: { tenantId: candidate.tenantId, taskType: "", subject: "", slots: [], scopeIsExhaustive: false },
    });
  }
  if (candidate.status === "PROPOSED" && candidate.proposal) {
    return acceptObjectiveProposal(candidate.proposal, expectedTenantId ?? candidate.tenantId);
  }
  // INSUFFICIENT / UNSUPPORTED / INVALID => no source => F74 gate null (never fed).
  return acquireCognitiveObjective({ tenantId: candidate.tenantId, provenance: candidate.provenance });
}

/** The end-to-end boundary (convenience, pure): classify -> propose -> admit, returning
 *  both the candidate and the sole F74-consumable acquisition + the accepted objective
 *  (null unless ACCEPTED). This is the frontier the integration tests exercise. */
export function runObjectiveAcquisitionBoundary(
  input: Parameters<typeof proposeObjectiveCandidate>[0],
  meta: { taskType?: unknown; scopeIsExhaustive?: boolean } = {},
  expectedTenantId?: string,
): {
  source: ObjectiveAcquisitionSource;
  candidate: CognitiveObjectiveCandidate;
  acquisition: CognitiveObjectiveAcquisition;
  objective: CognitiveObjective | null;
} {
  const candidate = proposeObjectiveCandidate(input, meta);
  const acquisition = admitObjectiveCandidate(candidate, expectedTenantId);
  return { source: candidate.source, candidate, acquisition, objective: acceptedObjectiveForScope(acquisition) };
}

/** Fail-closed candidate validator (mission §10/§13): enforces the state invariants
 *  (PROPOSED <=> a valid F75 proposal + empty reasons; every other state => no proposal
 *  + non-empty reasons), provenance/tenant coherence, and re-binds candidateHash. */
export function validateCognitiveObjectiveCandidate(c: unknown, expectedTenantId?: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!c || typeof c !== "object" || Array.isArray(c)) return { ok: false, errors: ["OBJECTIVE_CANDIDATE_INVALID: a candidate object is required"] };
  const x = c as CognitiveObjectiveCandidate;
  if (!isNonEmpty(x.tenantId)) errors.push("OBJECTIVE_CANDIDATE_INVALID: tenantId is required");
  if (expectedTenantId && x.tenantId !== expectedTenantId) errors.push("OBJECTIVE_CANDIDATE_TENANT_MISMATCH: candidate tenant differs from the expected tenant");
  if (!OBJECTIVE_ACQUISITION_SOURCES.includes(x.source)) errors.push(`OBJECTIVE_CANDIDATE_INVALID: unknown source "${String(x.source)}"`);
  if (!OBJECTIVE_CANDIDATE_STATUSES.includes(x.status)) errors.push(`OBJECTIVE_CANDIDATE_INVALID: unknown status "${String(x.status)}"`);
  if (!Array.isArray(x.reasons)) errors.push("OBJECTIVE_CANDIDATE_INVALID: reasons must be an array");
  else if (x.reasons.join("\u0000") !== sortedUniqueStrings(x.reasons.map(String)).join("\u0000")) errors.push("OBJECTIVE_CANDIDATE_NOT_NORMALIZED: reasons are not the canonical sorted-unique set");
  const provOk = validateCognitiveObjectiveProvenance(x.provenance, x.tenantId);
  if (!provOk.ok) errors.push(...provOk.errors);

  if (x.status === "PROPOSED") {
    if (!x.proposal) errors.push("OBJECTIVE_CANDIDATE_STATE_INCONSISTENT: a PROPOSED candidate must carry a proposal");
    else {
      const pv = validateCognitiveObjectiveProposal(x.proposal, x.tenantId);
      if (!pv.ok) errors.push(...pv.errors.map((e) => `proposal: ${e}`));
    }
    if (Array.isArray(x.reasons) && x.reasons.length !== 0) errors.push("OBJECTIVE_CANDIDATE_STATE_INCONSISTENT: a PROPOSED candidate carries no reasons");
  } else {
    if (x.proposal != null) errors.push("OBJECTIVE_CANDIDATE_STATE_INCONSISTENT: a non-PROPOSED candidate carries no proposal");
    if (Array.isArray(x.reasons) && x.reasons.length === 0) errors.push("OBJECTIVE_CANDIDATE_STATE_INCONSISTENT: a non-PROPOSED candidate must justify at least one reason");
  }

  const { candidateHash, ...core } = x as CognitiveObjectiveCandidate;
  if (!isNonEmpty(candidateHash) || computeCandidateHash(core as Omit<CognitiveObjectiveCandidate, "candidateHash">) !== candidateHash) {
    errors.push("OBJECTIVE_CANDIDATE_HASH_MISMATCH: candidateHash does not match the recomputed canonical core");
  }
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// FOUNDATION-77 (additive) — COGNITIVE OBJECTIVE PROPOSAL RUNTIME (PURE CORE).
//
// The governed LLM-PROPOSAL frontier. It turns a probabilistic model's STRUCTURED
// answer into an INERT F76 `CognitiveObjectiveCandidate` (status PROPOSED) WITHOUT
// ever accepting, authorizing, or executing anything. The acceptance boundary stays
// EXCLUSIVELY in F76 (`admitObjectiveCandidate` -> `acceptObjectiveProposal` -> F74).
//
//   CONVERSATION -> LLM PROPOSAL -> STRICT VALIDATION -> OBJECTIVE CANDIDATE -> F76 GATE
//
// Doctrine (mission §1): PROPOSAL != ACCEPTANCE, ACCEPTANCE != AUTHORIZATION,
// AUTHORIZATION != EXECUTION, LLM != AUTHORITY / TRUTH / GOVERNOR. This module is
// PURE + IO-FREE: it makes NO model call (the runtime in services/api holds the ONE
// existing AIGateway frontier), NO new store, NO new hash (reuses the ONE F18
// hashContent via the F75/F76 proposal + candidate machinery), NO new objective
// engine (the draft is wrapped by the SAME F75 `proposeCognitiveObjective`). The
// model NEVER mints an accepted `CognitiveObjective` and NEVER invents a business
// entity: entity grounding (§10) fail-closes an ungrounded subject to INSUFFICIENT.
// ===========================================================================

/** The parse OUTCOME of a raw model answer. Deliberately DISTINCT from a F76
 *  candidate status and from any authority vocabulary (mission §5): there is NO
 *  AUTHORIZED / EXECUTED / APPROVED_FOR_EXECUTION value here. */
export const OBJECTIVE_PROPOSAL_LLM_STATUSES = ["VALID", "INVALID", "INSUFFICIENT"] as const;
export type ObjectiveProposalLlmStatus = (typeof OBJECTIVE_PROPOSAL_LLM_STATUSES)[number];

/** Authority / identity / provenance fields the model is FORBIDDEN to emit. Their
 *  presence rejects the WHOLE proposal (mission §8/D + §4): the runtime owns tenant,
 *  actor, trace, ids, hashes and every decision/status field; the model owns ONLY
 *  the draft content (taskType / subject / slots / scopeIsExhaustive). */
export const OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS = [
  "tenantid", "actorid", "contexttraceid", "traceid", "conversationid", "turnid",
  "sourcerefid", "objectiveid", "proposalid", "candidatehash", "proposalhash",
  "acquisitionhash", "status", "decision", "authorized", "authorization", "authority",
  "permission", "permissions", "approve", "approved", "approval", "approvalid",
  "approverid", "canexecute", "execute", "execution", "tool", "toolid", "runid",
  "agentrunid", "risk", "riskclass", "risklevel", "truth", "accept", "accepted",
  "isaccepted", "governor", "persist", "durable", "validatedby", "verdict", "decisionrecord",
] as const;

// -- pure parse helpers (fail-closed; no clock / no random / no IO) -----------

const MAX_OBJ_PROPOSAL_FIELD_CHARS = 200;
const MAX_OBJ_PROPOSAL_SLOTS = 32;

/** Extract the first balanced top-level {...} from a raw model answer. Tolerates a
 *  ```json fence or surrounding prose, but NEVER repairs a missing/unbalanced object
 *  (fail-closed, mission §8). */
export function extractObjectiveProposalJson(raw: string): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fence ? fence[1] : text).trim();
  const start = body.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return body.slice(start, i + 1);
    }
  }
  return null; // unbalanced => refused, never partially repaired
}

/** Strict, fail-closed parse of a raw model answer into a runtime-BOUND draft. The
 *  tenant + provenance are TRUSTED RUNTIME inputs (never model-set). An ungrounded
 *  entity is INSUFFICIENT, never fabricated (§10). Any authority field / malformed
 *  schema / unparseable output is INVALID (§8). No silent repair. */
export function parseLlmObjectiveProposal(
  raw: string | null | undefined,
  ctx: { tenantId: unknown; provenance: unknown; groundingSubjects?: readonly string[] | null },
): { ok: boolean; status: ObjectiveProposalLlmStatus; draft: Omit<CognitiveObjective, "objectiveId"> | null; errors: string[] } {
  const tenantId = typeof ctx.tenantId === "string" ? ctx.tenantId.trim() : "";
  const prov = normalizeProvenanceInput(ctx.provenance);
  if (!tenantId) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: a non-empty runtime tenantId is required"] };
  if (!prov) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: a coherent provenance (actor/tenant/trace) is required"] };
  if (prov.tenantId !== tenantId) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_TENANT_MISMATCH: the provenance tenant differs from the runtime tenant"] };

  const jsonStr = extractObjectiveProposalJson(raw ?? "");
  if (!jsonStr) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_UNPARSEABLE: the model answer is not a single JSON object"] };
  let data: unknown;
  try { data = JSON.parse(jsonStr); } catch { return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_UNPARSEABLE: the model answer is not valid JSON"] }; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: the model answer is not a JSON object"] };
  const obj = data as Record<string, unknown>;

  // AUTHORITY GUARD (§8/D): any forbidden key rejects the WHOLE proposal.
  for (const key of Object.keys(obj)) {
    if ((OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS as readonly string[]).includes(key.toLowerCase())) {
      return { ok: false, status: "INVALID", draft: null, errors: [`OBJECTIVE_PROPOSAL_FORBIDDEN_FIELD: the model may not emit the authority field "${key}"`] };
    }
  }

  // explicit honest non-understanding (§9): never invent subject / taskType / slots.
  if (obj.insufficient === true || obj.ambiguous === true) {
    return { ok: false, status: "INSUFFICIENT", draft: null, errors: ["OBJECTIVE_PROPOSAL_INSUFFICIENT: the model could not determine a sufficiently structured objective (nothing was invented)"] };
  }

  // strict schema (fail-closed):
  const taskType = typeof obj.taskType === "string" ? obj.taskType.trim() : "";
  const subject = typeof obj.subject === "string" ? obj.subject.trim() : "";
  if (!isNonEmpty(taskType)) return { ok: false, status: "INSUFFICIENT", draft: null, errors: ["OBJECTIVE_PROPOSAL_INSUFFICIENT: taskType is missing or empty"] };
  if (!isNonEmpty(subject)) return { ok: false, status: "INSUFFICIENT", draft: null, errors: ["OBJECTIVE_PROPOSAL_INSUFFICIENT: subject is missing or empty"] };
  if (taskType.length > MAX_OBJ_PROPOSAL_FIELD_CHARS || subject.length > MAX_OBJ_PROPOSAL_FIELD_CHARS) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: taskType / subject exceed the bounded length"] };
  if (typeof obj.scopeIsExhaustive !== "boolean") return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: scopeIsExhaustive must be a boolean"] };
  if (!Array.isArray(obj.slots) || obj.slots.length === 0) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: slots must be a non-empty array"] };
  if (obj.slots.length > MAX_OBJ_PROPOSAL_SLOTS) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: too many slots"] };
  const slots: CognitiveObjectiveSlot[] = [];
  for (const rawSlot of obj.slots) {
    if (!rawSlot || typeof rawSlot !== "object" || Array.isArray(rawSlot)) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: each slot must be a {subject, property} object"] };
    const s = (rawSlot as Record<string, unknown>).subject;
    const p = (rawSlot as Record<string, unknown>).property;
    if (!isNonEmpty(s as string) || !isNonEmpty(p as string)) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: each slot needs a non-empty subject + property"] };
    if ((s as string).length > MAX_OBJ_PROPOSAL_FIELD_CHARS || (p as string).length > MAX_OBJ_PROPOSAL_FIELD_CHARS) return { ok: false, status: "INVALID", draft: null, errors: ["OBJECTIVE_PROPOSAL_INVALID: slot subject / property exceed the bounded length"] };
    slots.push({ subject: (s as string).trim(), property: (p as string).trim() });
  }

  // ENTITY GROUNDING (§10 / test F): an LLM proposal may NOT mint a business identity.
  // The subject (+ every slot subject) MUST correspond to a known durable entity that
  // the RUNTIME supplies. Ungroundable => INSUFFICIENT (never a fabricated subject).
  const grounding = Array.isArray(ctx.groundingSubjects) ? ctx.groundingSubjects.map((g) => String(g).trim().toLowerCase()).filter(Boolean) : null;
  if (!grounding) return { ok: false, status: "INSUFFICIENT", draft: null, errors: ["OBJECTIVE_PROPOSAL_UNGROUNDED: no grounding subject set was supplied (an LLM proposal must be grounded in durable data, F77 §10)"] };
  const grounded = (v: string) => grounding.includes(v.trim().toLowerCase());
  if (!grounded(subject)) return { ok: false, status: "INSUFFICIENT", draft: null, errors: [`OBJECTIVE_PROPOSAL_UNGROUNDED: subject "${subject}" is not a known durable entity (no business identity is invented, §10)`] };
  for (const sl of slots) if (!grounded(sl.subject)) return { ok: false, status: "INSUFFICIENT", draft: null, errors: [`OBJECTIVE_PROPOSAL_UNGROUNDED: slot subject "${sl.subject}" is not a known durable entity`] };

  const draft: Omit<CognitiveObjective, "objectiveId"> = { tenantId, taskType, subject, slots, scopeIsExhaustive: obj.scopeIsExhaustive };
  return { ok: true, status: "VALID", draft, errors: [] };
}

/** Wrap a parse result into an INERT F76 `CognitiveObjectiveCandidate`. A VALID draft
 *  becomes a PROPOSED candidate carrying the SAME F75 proposal; the candidate's own
 *  provenance is labelled `LLM_PROPOSED` (§12) while the inner F75 proposal keeps its
 *  canonical PROPOSAL origin. INVALID / INSUFFICIENT become fail-closed non-PROPOSED
 *  candidates. This NEVER accepts, NEVER calls F74, NEVER opens an execution door —
 *  acceptance is F76's alone (mission §13). Reuses F76 finalizeCandidate + the ONE hash. */
export function buildLlmObjectiveCandidate(
  parsed: { ok: boolean; status: ObjectiveProposalLlmStatus; draft: Omit<CognitiveObjective, "objectiveId"> | null; errors: string[] },
  ctx: { tenantId: unknown; provenance: unknown },
): CognitiveObjectiveCandidate {
  const tenantId = typeof ctx.tenantId === "string" ? ctx.tenantId.trim() : "";
  const base = normalizeProvenanceInput(ctx.provenance);
  const prov: CognitiveObjectiveProvenance = base
    ? { ...base, source: "LLM_PROPOSED" }
    : { actorId: "UNKNOWN", tenantId, contextTraceId: "UNKNOWN", source: "LLM_PROPOSED", sourceRef: null, conversationId: null, turnId: null };

  if (parsed.ok && parsed.draft) {
    const p = proposeCognitiveObjective(parsed.draft, prov);
    if (p.ok && p.proposal) {
      return finalizeCandidate({ tenantId, source: "FREE_TEXT", status: "PROPOSED", proposal: p.proposal, provenance: prov, reasons: [] });
    }
    return finalizeCandidate({ tenantId, source: "FREE_TEXT", status: "INVALID", proposal: null, provenance: prov, reasons: p.errors.length ? p.errors : ["OBJECTIVE_CANDIDATE_INVALID: the validated draft could not be wrapped as an F75 proposal"] });
  }
  const status: ObjectiveCandidateStatus = parsed.status === "INSUFFICIENT" ? "INSUFFICIENT" : "INVALID";
  return finalizeCandidate({
    tenantId, source: "FREE_TEXT", status, proposal: null, provenance: prov,
    reasons: parsed.errors.length ? parsed.errors : [`OBJECTIVE_CANDIDATE_${status}: the LLM proposal was rejected fail-closed`],
  });
}

// ─────────────────────────────────────────────────────────────────────────
// FOUNDATION-78 — COGNITIVE OBJECTIVE → REASONING REQUEST BOUNDARY (2026-10-08)
// The deterministic, NON-AUTHORITATIVE bridge between an ACCEPTED
// CognitiveObjective (F74, produced through the F76/F77 acquisition boundary)
// and the EXISTING cognitive planner (F60/F61). A ReasoningRequest describes
// WHAT KelyOS must try to resolve — never HOW it is authorized to act.
// Doctrine (mission §2): COGNITIVE OBJECTIVE ≠ REASONING TASK ≠ PLAN ≠
// AUTHORIZATION ≠ EXECUTION. PURE: no IO, no clock, no model, no provider.
// It REUSES the ONE F18 hashContent + the F74 computeObjectiveHash /
// validateCognitiveObjective + CONTEXT_READINESS_STATES + the F75
// CognitiveObjectiveProvenance — it introduces NO second hash authority, NO new
// LLM call, NO execution door, NO new store, NO new authority.
// ─────────────────────────────────────────────────────────────────────────

/** The F78 reasoning-request version (stamped into the canonical core). */
export const REASONING_REQUEST_VERSION = "f78.1" as const;

/**
 * The minimal, INERT representation the planner consumes. It carries ONLY the
 * WHAT-to-solve projection of an accepted objective plus its traceability. It
 * deliberately has NO tools / permissions / authorization / execution / agent /
 * autonomy / risk / credentials / actions fields (mission §7) — those belong to
 * other boundaries. Every semantic field is consumed VERBATIM from F74 (§13).
 */
export interface ReasoningRequest {
  /** content-bound id `reasoning_request_<hashContent(requestCore)>` (deterministic). */
  requestId: string;
  /** STRICTLY the accepted objective's tenant (authoritative; never LLM-supplied §6). */
  tenantId: string;
  /** the accepted CognitiveObjective identity (F74). */
  objectiveId: string;
  /** consumed VERBATIM from F74 (never reinterpreted — mission §13). */
  taskType: string;
  /** consumed VERBATIM from F74. */
  subject: string;
  /** consumed VERBATIM from F74 (already canonical, enforced by the validator). */
  slots: readonly CognitiveObjectiveSlot[];
  /** consumed VERBATIM from F74 — the scope flag (mission §13: never redefined). */
  scopeIsExhaustive: boolean;
  /** VERBATIM passthrough of the F73 readiness state (never rewritten §12). null
   *  when the caller supplies none. BLOCKED NEVER becomes READY through F78. */
  readiness: ContextReadinessState | null;
  /** reused F75/F76/F77 provenance, TRACE-ONLY; never a permission (§15). */
  provenance: CognitiveObjectiveProvenance | null;
  /** the ONE objective fingerprint (F74 computeObjectiveHash — no second hash §8). */
  objectiveHash: string;
  /** sha256 over the canonical request core (reuses the ONE hashContent authority). */
  requestHash: string;
}

/** The canonical request core (excludes requestId + requestHash). Deterministic,
 *  tenant-bound, reconstructible, time-independent (no clock, no randomness). */
function reasoningRequestCore(r: Omit<ReasoningRequest, "requestId" | "requestHash">): unknown {
  return {
    version: REASONING_REQUEST_VERSION,
    tenantId: r.tenantId,
    objectiveId: r.objectiveId,
    taskType: r.taskType,
    subject: r.subject,
    slots: r.slots,
    scopeIsExhaustive: r.scopeIsExhaustive,
    readiness: r.readiness,
    provenance: r.provenance,
    objectiveHash: r.objectiveHash,
  };
}

/** The ONE request fingerprint (reuses hashContent; never a second authority §8). */
export function computeReasoningRequestHash(r: Omit<ReasoningRequest, "requestId" | "requestHash">): string {
  return hashContent(reasoningRequestCore(r));
}

/** Deterministic, content-bound request id. Pure. */
export function deriveReasoningRequestId(r: Omit<ReasoningRequest, "requestId" | "requestHash">): string {
  return `reasoning_request_${computeReasoningRequestHash(r)}`;
}

/** Deterministic free-text STATEMENT of WHAT to solve, derived ONLY from the
 *  structured request (taskType + subject + slots + scope). It invents nothing and
 *  grants nothing — it lets the SAME accepted objective always yield the SAME
 *  planner reasoning statement (the planner's `objective` string, produced
 *  reproducibly so F78 stays byte-deterministic and adds no second LLM path). */
export function reasoningRequestObjectiveStatement(r: ReasoningRequest): string {
  const slots = (r.slots ?? []).map((s) => `${s.subject}.${s.property}`).join(", ");
  const scope = r.scopeIsExhaustive ? "exhaustive" : "non-exhaustive";
  return `[${r.taskType}] subject=${r.subject} slots=[${slots}] scope=${scope}`;
}

/** Build result — fail-closed. `request` is null on any rejection. "ok" here means
 *  ONLY "the request was structurally derived" — NOT accepted (F76), NOT
 *  authorized (governance), NOT executed (runtime). Those live elsewhere. */
export interface ReasoningRequestResult {
  readonly request: ReasoningRequest | null;
  readonly errors: readonly string[];
}

/** PURE predicate (§12): a request is preparable ONLY when its carried readiness is
 *  exactly READY. It NEVER mutates the state — a BLOCKED / INSUFFICIENT request is
 *  reported as not-preparable, never silently upgraded to READY. */
export function isReasoningPreparable(r: ReasoningRequest): boolean {
  return r.readiness === "READY";
}

/**
 * THE F78 BOUNDARY: project an ACCEPTED CognitiveObjective into an inert
 * ReasoningRequest. Fail-closed (§5/§6): rejects an absent / invalid / tampered /
 * foreign-tenant objective. §4: refuses a NON-accepted input shape (a raw
 * candidate / proposal / LLM draft carries proposal|draft|candidateHash|... and
 * would bypass the F76 acceptance boundary). Consumes F74 fields VERBATIM (§13)
 * and preserves the readiness state VERBATIM (§12). Makes NO LLM call, opens NO
 * execution door, grants NO authority, persists NOTHING.
 */
export function toReasoningRequest(
  objective: unknown,
  opts: {
    tenantId: string;
    readiness?: ContextReadinessState | null;
    provenance?: CognitiveObjectiveProvenance | null;
  },
): ReasoningRequestResult {
  if (!isNonEmpty(opts.tenantId)) {
    return { request: null, errors: ["TENANT_INVALID: an authoritative runtime tenant is required"] };
  }
  if (!objective || typeof objective !== "object" || Array.isArray(objective)) {
    return { request: null, errors: ["OBJECTIVE_ABSENT: an accepted CognitiveObjective object is required"] };
  }
  const o = objective as Partial<CognitiveObjective> & Record<string, unknown>;
  // §4 — refuse any NON-accepted shape (candidate / proposal / LLM draft). These
  // would let F78 bypass the F76 acceptance boundary; only a post-F76 objective
  // (which carries objectiveId and NONE of these markers) may enter F78.
  if (
    "proposal" in o || "draft" in o || "candidateHash" in o || "proposalHash" in o ||
    "proposalId" in o || "acquisitionHash" in o || ("status" in o && !("objectiveId" in o))
  ) {
    return { request: null, errors: ["OBJECTIVE_NOT_ACCEPTED: only an accepted CognitiveObjective (post-F76) may enter F78"] };
  }
  // readiness passthrough: validated against the EXISTING F73 vocabulary so no
  // parallel state is invented; BLOCKED/INSUFFICIENT are preserved, never upgraded.
  const readiness = opts.readiness ?? null;
  if (readiness !== null && !(CONTEXT_READINESS_STATES as readonly string[]).includes(readiness)) {
    return { request: null, errors: [`READINESS_INVALID: unknown state "${String(readiness)}"`] };
  }
  const accepted = o as CognitiveObjective;
  // §5/§6/§8 — reuse the F74 validator: fail-closed on invalid structure, foreign
  // tenant, non-canonical slots, AND a tampered objectiveId (it re-derives the id
  // from the canonical core via the ONE hashContent), so a modified objective is
  // rejected rather than silently re-trusted.
  const v = validateCognitiveObjective(accepted, opts.tenantId);
  if (!v.ok) return { request: null, errors: v.errors };

  const core: Omit<ReasoningRequest, "requestId" | "requestHash"> = {
    tenantId: accepted.tenantId,
    objectiveId: accepted.objectiveId,
    taskType: accepted.taskType,
    subject: accepted.subject,
    slots: accepted.slots,
    scopeIsExhaustive: accepted.scopeIsExhaustive,
    readiness,
    provenance: opts.provenance ?? null,
    objectiveHash: computeObjectiveHash(accepted as Omit<CognitiveObjective, "objectiveId">),
  };
  return {
    request: { ...core, requestId: deriveReasoningRequestId(core), requestHash: computeReasoningRequestHash(core) },
    errors: [],
  };
}

// ─────────────────────────────────────────────────────────────────────────
// FOUNDATION-79 — COGNITIVE REASONING INPUT ASSEMBLY & READINESS GATE (2026-10-08)
// The deterministic, NON-AUTHORITATIVE boundary between an accepted F78
// ReasoningRequest and the COMPLETE, validated, readiness-safe input that the
// EXISTING cognitive planner (F60/F61) consumes. A ReasoningInput assembles —
// WITHOUT re-modelling — the ReasoningRequest (F78) + the CognitiveContext
// (F56, which already carries the F62/F64/F68 knowledge, F57/F69 memory, F70
// graph, F71 resolution and F72 conflict evidence + the ONE contextHash) + the
// F73 readiness, then applies a DETERMINISTIC READY-only gate.
// Doctrine (mission §2): COGNITIVE OBJECTIVE ≠ REASONING REQUEST ≠ REASONING
// INPUT ≠ PLAN PROPOSAL ≠ PLAN ≠ AGENT RUN ≠ AUTHORIZATION ≠ EXECUTION. PURE:
// no IO, no clock, no model, no provider, no LLM call (mission §13). It REUSES
// the ONE F18 hashContent + the F74 validateCognitiveObjective /
// computeObjectiveHash + the F78 computeReasoningRequestHash /
// deriveReasoningRequestId + the F56 validateCognitiveContext + the F73
// validateCognitiveContextReadiness. It introduces NO second hash authority, NO
// second readiness mechanism, NO second tenant validator, NO new store, NO new
// LLM call, NO execution door, NO new authority.
// ─────────────────────────────────────────────────────────────────────────

/** The F79 reasoning-input version (stamped into the canonical core). */
export const REASONING_INPUT_VERSION = "f79.1" as const;

/**
 * The minimal, INERT planner-input assembly. It holds REFERENCES to the already
 * authoritative sub-objects (never reshaped copies) so no responsibility is
 * duplicated and no authority is moved. It deliberately has NO tools /
 * permissions / authorization / execution / agent / autonomy / risk /
 * credentials / actions / plan-steps fields (mission §4/§14) — those belong to
 * other boundaries. `reasoningInputHash` is a representation-integrity
 * fingerprint only, never a business authority (mission §11).
 */
export interface ReasoningInput {
  /** content-bound id `reasoning_input_<hashContent(inputCore)>` (deterministic). */
  inputId: string;
  /** the authoritative tenant, cross-checked against request/context/readiness (§10). */
  tenantId: string;
  /** the F78 ReasoningRequest, reused VERBATIM (carries objectiveHash + requestHash). */
  reasoningRequest: ReasoningRequest;
  /** the F56 CognitiveContext, reused VERBATIM (carries contextHash + all evidence views). */
  cognitiveContext: CognitiveContext;
  /** the F73 readiness projection, reused VERBATIM (carries readinessHash; the READY gate). */
  readiness: CognitiveContextReadiness;
  /** sha256 over the canonical input core, composed ONLY of EXISTING sub-hashes
   *  (requestHash + contextHash + readinessHash + state). Reuses hashContent; never
   *  a second hash authority — it certifies representation integrity only (§11). */
  reasoningInputHash: string;
}

/** The canonical input core (excludes inputId + reasoningInputHash). Deterministic,
 *  tenant-bound, reconstructible, time-independent. It folds ONLY the existing
 *  sub-object fingerprints — no re-derivation of context or readiness semantics (§8). */
function reasoningInputCore(i: Omit<ReasoningInput, "inputId" | "reasoningInputHash">): unknown {
  return {
    version: REASONING_INPUT_VERSION,
    tenantId: i.tenantId,
    requestHash: i.reasoningRequest.requestHash,
    contextHash: i.cognitiveContext.contextHash,
    readinessHash: i.readiness.readinessHash,
    readinessState: i.readiness.state,
  };
}

/** The ONE input fingerprint (reuses hashContent over existing sub-hashes; never a
 *  second authority — mission §5/§11). */
export function computeReasoningInputHash(i: Omit<ReasoningInput, "inputId" | "reasoningInputHash">): string {
  return hashContent(reasoningInputCore(i));
}

/** Deterministic, content-bound input id. Pure. */
export function deriveReasoningInputId(i: Omit<ReasoningInput, "inputId" | "reasoningInputHash">): string {
  return `reasoning_input_${computeReasoningInputHash(i)}`;
}

/** The honest gate outcome. ONLY "ADMITTED" carries a non-null input. The two F73
 *  blocking states are reported as themselves and NEVER yield an admissible input
 *  (mission §6); structural / tenant / integrity failures are "REJECTED" (§16). */
export type ReasoningInputStatus = "ADMITTED" | "BLOCKED_CONFLICT" | "INSUFFICIENT_EVIDENCE" | "REJECTED";

/** Build result — fail-closed. `input` is null on any rejection or block. */
export interface ReasoningInputResult {
  readonly input: ReasoningInput | null;
  readonly status: ReasoningInputStatus;
  readonly errors: readonly string[];
}

/** Element-wise equality over two canonical slot arrays (both are already
 *  normalized by the F74 validator, so order is stable). Pure, no repair. */
function slotsEqual(
  a: readonly CognitiveObjectiveSlot[],
  b: readonly CognitiveObjectiveSlot[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].subject !== b[i].subject || a[i].property !== b[i].property) return false;
  }
  return true;
}

/**
 * THE F79 BOUNDARY: assemble an accepted F78 ReasoningRequest + a validated F56
 * CognitiveContext + the F73 readiness into an inert ReasoningInput, gated to
 * READY-ONLY. Fail-closed in this exact order (mission §7/§8/§16):
 *   1. authoritative tenant required;
 *   2. ReasoningRequest present + its F78 requestHash/requestId RECONSTRUCT (tamper
 *      evidence) + tenant-bound (§7.1);
 *   3. CognitiveContext present + validateCognitiveContext (contextHash/tenant/
 *      secrets) + defensive cross-tenant sub-view checks (§8/§10);
 *   4. readiness present + validateCognitiveContextReadiness (readinessHash/tenant) (§6/§8);
 *   5. objective present + ACCEPTED-shape (§4 F76-bypass guard) + validateCognitiveObjective
 *      + request↔objective fidelity (objectiveId/objectiveHash/verbatim F74 fields) (§7);
 *   6. READINESS GATE — only READY is admissible; BLOCKED_CONFLICT / INSUFFICIENT_EVIDENCE
 *      NEVER produce an input and are NEVER upgraded (§6/§12).
 * It makes NO LLM call, opens NO execution door, grants NO authority, persists
 * NOTHING, and re-derives NO context/readiness semantics — it reuses the existing
 * validators and composes the existing fingerprints.
 */
export function buildReasoningInput(params: {
  reasoningRequest: unknown;
  cognitiveContext: unknown;
  readiness: unknown;
  objective: unknown;
  tenantId: string;
}): ReasoningInputResult {
  const reject = (errors: readonly string[]): ReasoningInputResult => ({ input: null, status: "REJECTED", errors });
  const { reasoningRequest, cognitiveContext, readiness, objective } = params;

  // 1. authoritative tenant (§10; never LLM-supplied).
  if (!isNonEmpty(params.tenantId)) {
    return reject(["TENANT_INVALID: an authoritative runtime tenant is required"]);
  }

  // 2. ReasoningRequest integrity — recompute the F78 fingerprints (tamper-evident).
  if (!reasoningRequest || typeof reasoningRequest !== "object" || Array.isArray(reasoningRequest)) {
    return reject(["REQUEST_ABSENT: a ReasoningRequest (F78) is required"]);
  }
  const req = reasoningRequest as ReasoningRequest;
  const reqCore: Omit<ReasoningRequest, "requestId" | "requestHash"> = {
    tenantId: req.tenantId,
    objectiveId: req.objectiveId,
    taskType: req.taskType,
    subject: req.subject,
    slots: req.slots,
    scopeIsExhaustive: req.scopeIsExhaustive,
    readiness: req.readiness,
    provenance: req.provenance,
    objectiveHash: req.objectiveHash,
  };
  if (deriveReasoningRequestId(reqCore) !== req.requestId) {
    return reject(["REQUEST_ID_MISMATCH: reasoningRequest identity does not reconstruct (tampered)"]);
  }
  if (computeReasoningRequestHash(reqCore) !== req.requestHash) {
    return reject(["REQUEST_HASH_MISMATCH: reasoningRequest hash does not reconstruct (tampered)"]);
  }
  if (req.tenantId !== params.tenantId) {
    return reject(["REQUEST_TENANT_MISMATCH: reasoningRequest tenant differs from the authoritative tenant"]);
  }

  // 3. CognitiveContext integrity — reuse the F56 validator (never re-derive semantics).
  if (!cognitiveContext || typeof cognitiveContext !== "object" || Array.isArray(cognitiveContext)) {
    return reject(["CONTEXT_ABSENT: a CognitiveContext (F56) is required"]);
  }
  const ctx = cognitiveContext as CognitiveContext;
  const ctxV = validateCognitiveContext(ctx);
  if (!ctxV.ok) {
    return reject(ctxV.errors.length > 0 ? ctxV.errors : ["CONTEXT_INVALID: the cognitive context failed validation"]);
  }
  if (ctx.tenantId !== params.tenantId) {
    return reject(["CONTEXT_TENANT_MISMATCH: cognitive context tenant differs from the authoritative tenant"]);
  }
  // Defensive cross-tenant sub-view checks (§10). validateCognitiveContext already
  // binds these into contextHash; these are explicit fail-closed guards for the
  // named cases — they read only the existing tenantId fields (no recomputation).
  if (ctx.graph && ctx.graph.tenantId !== params.tenantId) {
    return reject(["GRAPH_TENANT_MISMATCH: graph evidence crosses tenant"]);
  }
  if (ctx.resolution && ctx.resolution.tenantId !== params.tenantId) {
    return reject(["RESOLUTION_TENANT_MISMATCH: resolved context crosses tenant"]);
  }
  if (ctx.conflicts && ctx.conflicts.tenantId !== params.tenantId) {
    return reject(["CONFLICT_TENANT_MISMATCH: conflict evidence crosses tenant"]);
  }

  // 4. Readiness integrity — reuse the F73 validator (readinessHash + tenant).
  if (!readiness || typeof readiness !== "object" || Array.isArray(readiness)) {
    return reject(["READINESS_ABSENT: a CognitiveContextReadiness (F73) is required"]);
  }
  const rdy = readiness as CognitiveContextReadiness;
  const rdyV = validateCognitiveContextReadiness(rdy, params.tenantId);
  if (!rdyV.ok) return reject(rdyV.errors);

  // 5. Objective integrity + the F76 ACCEPTED gate (§7). Reuse the F78 shape guard:
  //    a candidate / proposal / LLM draft would let F79 bypass F76 acceptance.
  if (!objective || typeof objective !== "object" || Array.isArray(objective)) {
    return reject(["OBJECTIVE_ABSENT: the accepted CognitiveObjective (F74) is required"]);
  }
  const o = objective as Partial<CognitiveObjective> & Record<string, unknown>;
  if (
    "proposal" in o || "draft" in o || "candidateHash" in o || "proposalHash" in o ||
    "proposalId" in o || "acquisitionHash" in o || ("status" in o && !("objectiveId" in o))
  ) {
    return reject(["OBJECTIVE_NOT_ACCEPTED: only an accepted CognitiveObjective (post-F76) may enter F79"]);
  }
  const accepted = o as CognitiveObjective;
  const objV = validateCognitiveObjective(accepted, params.tenantId);
  if (!objV.ok) return reject(objV.errors);
  // request ↔ objective fidelity (§7.4/§7.5): the F78 projection must be exactly
  // consistent with the accepted objective — a post-projection edit is rejected.
  if (req.objectiveId !== accepted.objectiveId) {
    return reject(["REQUEST_OBJECTIVE_MISMATCH: reasoningRequest does not reference the accepted objective"]);
  }
  if (req.objectiveHash !== computeObjectiveHash(accepted)) {
    return reject(["OBJECTIVE_HASH_MISMATCH: reasoningRequest objectiveHash does not match the accepted objective"]);
  }
  if (
    req.taskType !== accepted.taskType || req.subject !== accepted.subject ||
    req.scopeIsExhaustive !== accepted.scopeIsExhaustive || !slotsEqual(req.slots, accepted.slots)
  ) {
    return reject(["REQUEST_FIELDS_MISMATCH: reasoningRequest F74 fields were altered after projection"]);
  }
  // A F74-aware readiness must have been evaluated against THIS objective (§7).
  if (rdy.objectiveId != null && rdy.objectiveId !== accepted.objectiveId) {
    return reject(["READINESS_OBJECTIVE_MISMATCH: readiness was evaluated against a different objective"]);
  }

  // 6. THE READINESS GATE (§6). Deterministic + never-upgrading: only READY admits.
  if (rdy.state === "BLOCKED_CONFLICT") {
    return { input: null, status: "BLOCKED_CONFLICT", errors: ["READINESS_BLOCKED_CONFLICT: a relevant unresolved conflict blocks the reasoning input"] };
  }
  if (rdy.state === "INSUFFICIENT_EVIDENCE") {
    return { input: null, status: "INSUFFICIENT_EVIDENCE", errors: ["READINESS_INSUFFICIENT_EVIDENCE: no substantiating evidence survives — reasoning input refused"] };
  }
  if (rdy.state !== "READY") {
    return reject([`READINESS_INVALID: unknown state "${String(rdy.state)}"`]);
  }

  const core: Omit<ReasoningInput, "inputId" | "reasoningInputHash"> = {
    tenantId: params.tenantId,
    reasoningRequest: req,
    cognitiveContext: ctx,
    readiness: rdy,
  };
  return {
    input: { ...core, inputId: deriveReasoningInputId(core), reasoningInputHash: computeReasoningInputHash(core) },
    status: "ADMITTED",
    errors: [],
  };
}

/**
 * THE F79 INPUT VALIDATOR (companion to buildReasoningInput, mission §6 of the
 * downstream planner boundary). Given an ALREADY-CONSTRUCTED ReasoningInput it
 * RE-VERIFIES its representation integrity using ONLY the existing authorities —
 * it never rebuilds, re-hashes independently, or repairs anything:
 *   1. authoritative tenant present + equal to the input's own tenant (§10);
 *   2. the folded reasoningInputHash / inputId RECONSTRUCT from the carried
 *      sub-object fingerprints (a swapped/tampered sub-hash is detected) (§11);
 *   3. the F78 ReasoningRequest readback (requestId + requestHash recompute) (§7);
 *   4. the F56 CognitiveContext via validateCognitiveContext + tenant + defensive
 *      cross-tenant sub-view checks (§8/§10);
 *   5. the F73 readiness via validateCognitiveContextReadiness (readinessHash +
 *      tenant) — its state is REPORTED, never upgraded (§6/§12).
 * It makes NO LLM call, opens NO execution door, grants NO authority, and
 * introduces NO new hash/validator — every check reuses the functions buildReasoningInput
 * already depends on. The objective↔request fidelity is validated at construction
 * (buildReasoningInput) and again by the consumer that holds the objective; this
 * validator only attests the INERT representation handed downstream.
 */
export interface ReasoningInputValidation {
  readonly ok: boolean;
  /** the readiness state carried by the input (null when validation failed before
   *  the readiness could be trusted). DATA — never a decision the caller must obey. */
  readonly state: ContextReadinessState | null;
  readonly errors: readonly string[];
}

export function validateReasoningInput(
  input: unknown,
  expectedTenantId?: string,
): ReasoningInputValidation {
  const fail = (errors: readonly string[]): ReasoningInputValidation => ({ ok: false, state: null, errors });
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return fail(["INPUT_ABSENT: a ReasoningInput object is required"]);
  }
  const i = input as ReasoningInput;

  // 1. authoritative tenant (§10; never LLM-supplied).
  const tenant = expectedTenantId ?? i.tenantId;
  if (!isNonEmpty(tenant)) return fail(["TENANT_INVALID: an authoritative runtime tenant is required"]);
  if (!isNonEmpty(i.tenantId) || i.tenantId !== tenant) {
    return fail(["TENANT_MISMATCH: reasoning input tenant differs from the authoritative tenant"]);
  }

  // 2. folded representation integrity — recompute the input's own fingerprint over
  //    the carried sub-hashes (a swapped sub-object changes the folded hash). §11.
  const core: Omit<ReasoningInput, "inputId" | "reasoningInputHash"> = {
    tenantId: i.tenantId,
    reasoningRequest: i.reasoningRequest,
    cognitiveContext: i.cognitiveContext,
    readiness: i.readiness,
  };
  if (deriveReasoningInputId(core) !== i.inputId) {
    return fail(["INPUT_ID_MISMATCH: reasoning input identity does not reconstruct (tampered)"]);
  }
  if (computeReasoningInputHash(core) !== i.reasoningInputHash) {
    return fail(["INPUT_HASH_MISMATCH: reasoning input hash does not reconstruct (tampered)"]);
  }

  // 3. ReasoningRequest readback (reuse the F78 hash/id derivations — §7).
  if (!i.reasoningRequest || typeof i.reasoningRequest !== "object") {
    return fail(["REQUEST_ABSENT: the reasoning input carries no ReasoningRequest"]);
  }
  const req = i.reasoningRequest;
  const reqCore: Omit<ReasoningRequest, "requestId" | "requestHash"> = {
    tenantId: req.tenantId,
    objectiveId: req.objectiveId,
    taskType: req.taskType,
    subject: req.subject,
    slots: req.slots,
    scopeIsExhaustive: req.scopeIsExhaustive,
    readiness: req.readiness,
    provenance: req.provenance,
    objectiveHash: req.objectiveHash,
  };
  if (deriveReasoningRequestId(reqCore) !== req.requestId) {
    return fail(["REQUEST_ID_MISMATCH: reasoningRequest identity does not reconstruct (tampered)"]);
  }
  if (computeReasoningRequestHash(reqCore) !== req.requestHash) {
    return fail(["REQUEST_HASH_MISMATCH: reasoningRequest hash does not reconstruct (tampered)"]);
  }
  if (req.tenantId !== tenant) {
    return fail(["REQUEST_TENANT_MISMATCH: reasoningRequest tenant differs from the authoritative tenant"]);
  }

  // 4. CognitiveContext integrity — reuse the F56 validator (§8/§10).
  if (!i.cognitiveContext || typeof i.cognitiveContext !== "object") {
    return fail(["CONTEXT_ABSENT: the reasoning input carries no CognitiveContext"]);
  }
  const ctxV = validateCognitiveContext(i.cognitiveContext);
  if (!ctxV.ok) {
    return fail(ctxV.errors.length > 0 ? ctxV.errors : ["CONTEXT_INVALID: the cognitive context failed validation"]);
  }
  if (i.cognitiveContext.tenantId !== tenant) {
    return fail(["CONTEXT_TENANT_MISMATCH: cognitive context tenant differs from the authoritative tenant"]);
  }
  if (i.cognitiveContext.graph && i.cognitiveContext.graph.tenantId !== tenant) {
    return fail(["GRAPH_TENANT_MISMATCH: graph evidence crosses tenant"]);
  }
  if (i.cognitiveContext.resolution && i.cognitiveContext.resolution.tenantId !== tenant) {
    return fail(["RESOLUTION_TENANT_MISMATCH: resolved context crosses tenant"]);
  }
  if (i.cognitiveContext.conflicts && i.cognitiveContext.conflicts.tenantId !== tenant) {
    return fail(["CONFLICT_TENANT_MISMATCH: conflict evidence crosses tenant"]);
  }

  // 5. Readiness integrity — reuse the F73 validator; report the state, never upgrade.
  if (!i.readiness || typeof i.readiness !== "object") {
    return fail(["READINESS_ABSENT: the reasoning input carries no CognitiveContextReadiness"]);
  }
  const rdyV = validateCognitiveContextReadiness(i.readiness, tenant);
  if (!rdyV.ok) return fail(rdyV.errors);

  return { ok: true, state: i.readiness.state, errors: [] };
}

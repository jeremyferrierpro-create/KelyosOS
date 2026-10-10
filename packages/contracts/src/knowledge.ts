// @kelyos/contracts/knowledge — FOUNDATION-18 CONTEXT/KNOWLEDGE contracts.
// Represents knowledge SOURCES, structured RECORDS, selected CONTEXT ITEMS and
// IMMUTABLE CONTEXT SNAPSHOTS as pure data contracts + structural validators.
// It implements NO engine: no parsing, no ingestion, no embeddings, no
// retrieval, no RAG, no agents (mission §17/§18). It creates NO second
// authority: provenance values reuse the F16 Provenance contract, tenant
// presence reuses the contracts TENANT_MISSING principle, serializability
// reuses the single isSerializable walk. Pure: no IO, no network, no DB, no
// clock, no randomness, no provider.
//
// FOUNDATION-62 ADDITIONS (additive, no rewrite): KnowledgeChunk,
// EmbeddingVector, RetrievalQuery, RetrievalResult contracts + validators.
// These represent the SHAPE of retrieval data without implementing any
// ingestion, embedding, vector-search or reranking engine. The contracts
// remain pure: hashContent is the only runtime-effect import (already
// established by sibling modules in this package).
//
// FOUNDATION-63 ADDITIONS (additive, no rewrite): KnowledgeObjectRef — the
// Object Storage <-> knowledge integration contract (bucket/objectKey/tenant/
// hash/MIME/size metadata). Shape only: no upload/download/bucket API, no
// binary payload, no Ollama/provider coupling.
//
// Concept separation (§3) is strict: a KnowledgeRecord is NOT an IR, an IR is
// NOT an AiResult, none of them is an ExecutionProof, and nothing here
// authorizes or executes anything.

import type { Provenance } from "./intelligence.js";
import { isSerializable, validateProvenance } from "./intelligence.js";
import { hashContent } from "./context.js";
import type { ValidationResult } from "./index.js";

/** Version tag of the knowledge-plane structural validators. */
export const KNOWLEDGE_VALIDATOR_VERSION = "f68.1" as const;

/** Source kinds a context may reference (§8). The list is DERIVED from the
 *  mission's conceptual examples collapsed onto what the F16 contract already
 *  models (document-like content, database rows, user input, system output,
 *  external origins, model-generated) — plus the mandatory UNKNOWN sentinel:
 *  an unclassified origin stays UNKNOWN, never guessed. */
export const KNOWLEDGE_SOURCE_KINDS = [
  "DOCUMENT",
  "DATABASE",
  "USER_INPUT",
  "SYSTEM",
  "GENERATED",
  "UNKNOWN",
] as const;
export type KnowledgeSourceKind = (typeof KNOWLEDGE_SOURCE_KINDS)[number];

/** Lifecycle states (§2-7 "état"). Only ACTIVE knowledge is selectable; the
 *  Context Policy filter is the single consumer of these states. SUPERSEDED
 *  means a newer record version replaced it; ARCHIVED means withdrawn. */
export const SOURCE_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];
export const RECORD_STATUSES = ["ACTIVE", "SUPERSEDED", "ARCHIVED", "INVALID", "DELETED"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}
function ok(errors: string[]): ValidationResult {
  return {
    ok: errors.length === 0,
    errors,
    validatorVersion: KNOWLEDGE_VALIDATOR_VERSION,
  };
}

/** A KnowledgeSource (§6): an identifiable origin. Every field is justified —
 *  `sourceId` is the LOGICAL identifier (no uri: ingestion is a future
 *  engine, §17; adding a uri now would be an unjustified field). */
export interface KnowledgeSource {
  /** Stable logical identity, referenced by records and context provenance. */
  sourceId: string;
  /** Owning tenant — part of the identity, never inferred (§7). */
  tenantId: string;
  kind: KnowledgeSourceKind;
  /** Explicit version string of the source as a container (§2-6). */
  version: string;
  status: SourceStatus;
  /** Producer-supplied timestamp string or absent; the core NEVER reads a
   *  clock (§11: time only if explicitly provided). */
  createdAt?: string;
}

/** A KnowledgeRecord (§6): one structured unit of knowledge. Content is an
 *  opaque serializable value (NOT an IR — concept separation §3). Identity,
 *  source, tenant, version, integrity hash, provenance and status are all
 *  carried so a ContextItem can never lose them. */
export interface KnowledgeRecord {
  recordId: string;
  /** Source this record belongs to; must resolve to a provided KnowledgeSource. */
  sourceId: string;
  tenantId: string;
  /** Explicit record version (string, producer-defined scheme). */
  version: string;
  /** Serializable structured content. Never validated against a concrete
   *  domain schema here — that is the future engines' job (§17/§18). */
  content: unknown;
  /** sha256 hex over canonicalize(content) — integrity + the single hash
   *  authority of context.ts. Producers compute it via hashContent(). */
  contentHash: string;
  /** F16 Provenance contract, REQUIRED as an object; unknown lineage is
   *  carried with the UNKNOWN sentinel, never invented (§8). */
  provenance: Provenance;
  status: RecordStatus;
  /** F68: monotonic per-source version ordinal (1-based). Present when the
   *  record is created through the lifecycle write path; absent on legacy
   *  rows. Deterministic, derived from the persisted max, never a clock. */
  versionNumber?: number;
  /** F68: recordId of the prior version this record supersedes, or absent for
   *  the first version of a source. Makes the version chain explicit. */
  supersedes?: string;
  createdAt?: string;
}

/** A ContextItem (§6): one record AS SELECTED into a snapshot. It embeds the
 *  content it needs so the snapshot never aliases a live record — mutating the
 *  source record afterwards cannot alter an historical snapshot (§12). */
export interface ContextItem {
  recordId: string;
  sourceId: string;
  tenantId: string;
  recordVersion: string;
  contentHash: string;
  provenance: Provenance;
  content: unknown;
}

/** A ContextSnapshot (§6): the immutable, identified, versioned, hash-bound
 *  answer to "which EXACT context produced this request?". Reproducible: the
 *  same inputs + policy re-derive the identical snapshotHash. */
export interface ContextSnapshot {
  /** Content-derived stable identifier: "cs_" + snapshotHash prefix. */
  snapshotId: string;
  /** Snapshot schema version, checked against SUPPORTED lists downstream. */
  schemaVersion: string;
  tenantId: string;
  /** Frozen, deterministically ordered items (see buildContextSnapshot). */
  items: readonly ContextItem[];
  /** sha256 hex over the canonical snapshot core (items + tenant + version). */
  snapshotHash: string;
  /** Producer-supplied build timestamp string, or null => UNKNOWN (§11). */
  builtAt: string | null;
  /** Identity of the ContextPolicy that produced this snapshot. */
  policyId: string;
}

/** Fail-closed structural validation of a KnowledgeSource. Pure. */
export function validateKnowledgeSource(s: unknown): ValidationResult {
  const errors: string[] = [];
  if (!s || typeof s !== "object" || Array.isArray(s)) {
    return ok(["KNOWLEDGE_SOURCE: must be an object"]);
  }
  const x = s as Partial<KnowledgeSource>;
  if (!isStr(x.sourceId)) errors.push("KNOWLEDGE_SOURCE: sourceId is required");
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!x.kind || !KNOWLEDGE_SOURCE_KINDS.includes(x.kind))
    errors.push(`KNOWLEDGE_SOURCE: kind must be one of ${KNOWLEDGE_SOURCE_KINDS.join(",")}`);
  if (!isStr(x.version)) errors.push("KNOWLEDGE_SOURCE: version is required");
  if (!x.status || !SOURCE_STATUSES.includes(x.status))
    errors.push(`KNOWLEDGE_SOURCE: status must be one of ${SOURCE_STATUSES.join(",")}`);
  if (x.createdAt !== undefined && !isStr(x.createdAt))
    errors.push("KNOWLEDGE_SOURCE: createdAt must be a non-empty string when provided");
  return ok(errors);
}

/** Fail-closed structural validation of a KnowledgeRecord. Reuses the F16
 *  provenance authority; adds no parallel provenance rules. */
export function validateKnowledgeRecord(r: unknown): ValidationResult {
  const errors: string[] = [];
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    return ok(["KNOWLEDGE_RECORD: must be an object"]);
  }
  const x = r as Partial<KnowledgeRecord>;
  if (!isStr(x.recordId)) errors.push("KNOWLEDGE_RECORD: recordId is required");
  if (!isStr(x.sourceId)) errors.push("KNOWLEDGE_RECORD: sourceId is required");
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isStr(x.version)) errors.push("KNOWLEDGE_RECORD: version is required");
  if (!isStr(x.contentHash)) errors.push("KNOWLEDGE_RECORD: contentHash is required");
  if (!isSerializable(x.content))
    errors.push("KNOWLEDGE_RECORD: content must be serializable (no undefined/function/symbol/cycles)");
  if (!x.status || !RECORD_STATUSES.includes(x.status))
    errors.push(`KNOWLEDGE_RECORD: status must be one of ${RECORD_STATUSES.join(",")}`);
  const prov = validateProvenance(x.provenance);
  for (const e of prov.errors) errors.push(`KNOWLEDGE_RECORD: ${e}`);
  if (x.createdAt !== undefined && !isStr(x.createdAt))
    errors.push("KNOWLEDGE_RECORD: createdAt must be a non-empty string when provided");
  if (x.versionNumber !== undefined && (typeof x.versionNumber !== "number" || !Number.isInteger(x.versionNumber) || x.versionNumber < 1))
    errors.push("KNOWLEDGE_RECORD: versionNumber must be a positive integer when provided");
  if (x.supersedes !== undefined && !isStr(x.supersedes))
    errors.push("KNOWLEDGE_RECORD: supersedes must be a non-empty string when provided");
  return ok(errors);
}

/** Structural validation of a ContextItem (independent re-checkability). */
export function validateContextItem(i: unknown): ValidationResult {
  const errors: string[] = [];
  if (!i || typeof i !== "object" || Array.isArray(i)) {
    return ok(["CONTEXT_ITEM: must be an object"]);
  }
  const x = i as Partial<ContextItem>;
  if (!isStr(x.recordId)) errors.push("CONTEXT_ITEM: recordId is required");
  if (!isStr(x.sourceId)) errors.push("CONTEXT_ITEM: sourceId is required");
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isStr(x.recordVersion)) errors.push("CONTEXT_ITEM: recordVersion is required");
  if (!isStr(x.contentHash)) errors.push("CONTEXT_ITEM: contentHash is required");
  if (!isSerializable(x.content)) errors.push("CONTEXT_ITEM: content must be serializable");
  const prov = validateProvenance(x.provenance);
  for (const e of prov.errors) errors.push(`CONTEXT_ITEM: ${e}`);
  return ok(errors);
}

/** Structural validation of a ContextSnapshot. */
export function validateContextSnapshot(s: unknown): ValidationResult {
  const errors: string[] = [];
  if (!s || typeof s !== "object" || Array.isArray(s)) {
    return ok(["CONTEXT_SNAPSHOT: must be an object"]);
  }
  const x = s as Partial<ContextSnapshot>;
  if (!isStr(x.snapshotId)) errors.push("CONTEXT_SNAPSHOT: snapshotId is required");
  if (!isStr(x.schemaVersion)) errors.push("CONTEXT_SNAPSHOT: schemaVersion is required");
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isStr(x.snapshotHash)) errors.push("CONTEXT_SNAPSHOT: snapshotHash is required");
  if (!isStr(x.policyId)) errors.push("CONTEXT_SNAPSHOT: policyId is required");
  if (x.builtAt !== null && !isStr(x.builtAt))
    errors.push("CONTEXT_SNAPSHOT: builtAt must be a non-empty string or null (UNKNOWN)");
  if (!Array.isArray(x.items)) errors.push("CONTEXT_SNAPSHOT: items must be an array");
  else {
    for (const item of x.items) {
      const r = validateContextItem(item);
      errors.push(...r.errors);
      if (r.ok && item && typeof item === "object" && (item as ContextItem).tenantId !== x.tenantId)
        errors.push("TENANT_MISMATCH: every item tenantId must equal the snapshot tenantId");
    }
  }
  return ok(errors);
}

// =============================================================================
// FOUNDATION-62 — Knowledge Chunk / Embedding / Retrieval contracts (pure)
// =============================================================================

/** Chunk lifecycle states. */
export const CHUNK_STATUSES = ["ACTIVE", "STALE", "ARCHIVED"] as const;
export type ChunkStatus = (typeof CHUNK_STATUSES)[number];

/** Retrieval strategies. SIMILARITY requires real embeddings; METADATA is
 *  a lexical/token-overlap fallback; HYBRID combines both. */
export const RETRIEVAL_STRATEGIES = ["SIMILARITY", "METADATA", "HYBRID"] as const;
export type RetrievalStrategy = (typeof RETRIEVAL_STRATEGIES)[number];

/** A KnowledgeChunk (F62 §10): a deterministically-identified segment of a
 *  KnowledgeRecord's content. The chunkId is content-addressed. */
export interface KnowledgeChunk {
  /** Content-addressed ID: "chunk_" + hashContent(identity).slice(0,16). */
  chunkId: string;
  /** Parent KnowledgeRecord.recordId. */
  documentId: string;
  /** Parent KnowledgeSource.sourceId (denormalized for fast filtering). */
  sourceId: string;
  tenantId: string;
  /** 0-based sequential position within the document. */
  chunkIndex: number;
  /** The text content of this chunk segment. */
  content: string;
  /** hashContent(content) — integrity + dedup detection. */
  contentHash: string;
  /** Optional estimated token count. */
  tokenCount?: number;
  /** Optional retrieval-useful metadata. */
  metadata?: { page?: number; section?: string; range?: string };
  status: ChunkStatus;
  /** F68: denormalized version string of the parent record, for provenance.
   *  NOT part of the content-addressed chunkId input, so it never changes
   *  chunk identity. Absent on legacy rows. */
  version?: string;
  /** F68: denormalized parent versionNumber for provenance/display. */
  versionNumber?: number;
  createdAt?: string;
}

/** An EmbeddingVector (F62 §11): the opaque high-dimensional representation
 *  of a chunk. The contract is provider-agnostic: `provider` and `modelId`
 *  identify the origin; `dimensions` declares the vector width. */
export interface EmbeddingVector {
  chunkId: string;
  dimensions: number;
  values: readonly number[];
  modelId: string;
  provider: string;
  /** Embedding model version string. */
  version: string;
}

/** A RetrievalQuery (F62 §13): the input contract for a knowledge retrieval
 *  operation. Tenant-scoped, bounded, filterable. */
export interface RetrievalQuery {
  tenantId: string;
  query: string;
  /** Bounded max results (default 8, hard cap 50). */
  topK: number;
  filters?: { sourceId?: string; documentId?: string; kind?: KnowledgeSourceKind };
  /** Minimum score threshold [0, 1]; results below are excluded. */
  minScore?: number;
  strategy: RetrievalStrategy;
}

/** A RetrievalResult (F62 §13): one scored chunk with full provenance. */
export interface RetrievalResult {
  chunk: KnowledgeChunk;
  /** Normalized relevance score 0..1. */
  score: number;
  /** Provenance inherited from parent document/source. */
  provenance: Provenance;
  /** Present only when real embedding was used. */
  embedding?: EmbeddingVector;
}

/** Deterministic content-addressed chunk ID. */
export function chunkIdFor(args: {
  tenantId: string;
  documentId: string;
  chunkIndex: number;
  content: string;
}): string {
  const identity = hashContent({
    tenantId: args.tenantId,
    documentId: args.documentId,
    chunkIndex: args.chunkIndex,
    content: args.content,
  });
  return `chunk_${identity.slice(0, 16)}`;
}

/** Fail-closed structural validation of a KnowledgeChunk. */
export function validateKnowledgeChunk(c: unknown): ValidationResult {
  const errors: string[] = [];
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    return ok(["KNOWLEDGE_CHUNK: must be an object"]);
  }
  const x = c as Partial<KnowledgeChunk>;
  if (!isStr(x.chunkId)) errors.push("KNOWLEDGE_CHUNK: chunkId is required");
  if (!isStr(x.documentId)) errors.push("KNOWLEDGE_CHUNK: documentId is required");
  if (!isStr(x.sourceId)) errors.push("KNOWLEDGE_CHUNK: sourceId is required");
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (typeof x.chunkIndex !== "number" || x.chunkIndex < 0 || !Number.isInteger(x.chunkIndex))
    errors.push("KNOWLEDGE_CHUNK: chunkIndex must be a non-negative integer");
  if (typeof x.content !== "string") errors.push("KNOWLEDGE_CHUNK: content must be a string");
  if (!isStr(x.contentHash)) errors.push("KNOWLEDGE_CHUNK: contentHash is required");
  if (!x.status || !CHUNK_STATUSES.includes(x.status))
    errors.push(`KNOWLEDGE_CHUNK: status must be one of ${CHUNK_STATUSES.join(",")}`);
  if (x.tokenCount !== undefined && (typeof x.tokenCount !== "number" || x.tokenCount < 0))
    errors.push("KNOWLEDGE_CHUNK: tokenCount must be a non-negative number when provided");
  if (x.version !== undefined && !isStr(x.version))
    errors.push("KNOWLEDGE_CHUNK: version must be a non-empty string when provided");
  if (x.versionNumber !== undefined && (typeof x.versionNumber !== "number" || !Number.isInteger(x.versionNumber) || x.versionNumber < 1))
    errors.push("KNOWLEDGE_CHUNK: versionNumber must be a positive integer when provided");
  if (x.createdAt !== undefined && !isStr(x.createdAt))
    errors.push("KNOWLEDGE_CHUNK: createdAt must be a non-empty string when provided");
  return ok(errors);
}

/** Fail-closed structural validation of an EmbeddingVector. */
export function validateEmbeddingVector(v: unknown): ValidationResult {
  const errors: string[] = [];
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    return ok(["EMBEDDING_VECTOR: must be an object"]);
  }
  const x = v as Partial<EmbeddingVector>;
  if (!isStr(x.chunkId)) errors.push("EMBEDDING_VECTOR: chunkId is required");
  if (typeof x.dimensions !== "number" || x.dimensions <= 0 || !Number.isInteger(x.dimensions))
    errors.push("EMBEDDING_VECTOR: dimensions must be a positive integer");
  if (!Array.isArray(x.values)) errors.push("EMBEDDING_VECTOR: values must be an array");
  else {
    if (x.dimensions !== undefined && x.values.length !== x.dimensions)
      errors.push(`EMBEDDING_VECTOR: values length ${x.values.length} != dimensions ${x.dimensions}`);
    for (let i = 0; i < x.values.length; i++) {
      if (typeof x.values[i] !== "number" || !Number.isFinite(x.values[i])) {
        errors.push(`EMBEDDING_VECTOR: values[${i}] must be a finite number`);
        break;
      }
    }
  }
  if (!isStr(x.modelId)) errors.push("EMBEDDING_VECTOR: modelId is required");
  if (!isStr(x.provider)) errors.push("EMBEDDING_VECTOR: provider is required");
  if (!isStr(x.version)) errors.push("EMBEDDING_VECTOR: version is required");
  return ok(errors);
}

/** Fail-closed structural validation of a RetrievalQuery. */
export function validateRetrievalQuery(q: unknown): ValidationResult {
  const errors: string[] = [];
  if (!q || typeof q !== "object" || Array.isArray(q)) {
    return ok(["RETRIEVAL_QUERY: must be an object"]);
  }
  const x = q as Partial<RetrievalQuery>;
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isStr(x.query)) errors.push("RETRIEVAL_QUERY: query text is required");
  if (typeof x.topK !== "number" || x.topK <= 0 || x.topK > 50)
    errors.push("RETRIEVAL_QUERY: topK must be 1..50");
  if (!x.strategy || !RETRIEVAL_STRATEGIES.includes(x.strategy))
    errors.push(`RETRIEVAL_QUERY: strategy must be one of ${RETRIEVAL_STRATEGIES.join(",")}`);
  if (x.minScore !== undefined && (typeof x.minScore !== "number" || x.minScore < 0 || x.minScore > 1))
    errors.push("RETRIEVAL_QUERY: minScore must be 0..1 when provided");
  return ok(errors);
}

/** Fail-closed structural validation of a RetrievalResult. */
export function validateRetrievalResult(r: unknown): ValidationResult {
  const errors: string[] = [];
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    return ok(["RETRIEVAL_RESULT: must be an object"]);
  }
  const x = r as Partial<RetrievalResult>;
  const chunkVal = validateKnowledgeChunk(x.chunk);
  errors.push(...chunkVal.errors.map((e) => `RETRIEVAL_RESULT.chunk: ${e}`));
  if (typeof x.score !== "number" || x.score < 0 || x.score > 1)
    errors.push("RETRIEVAL_RESULT: score must be 0..1");
  if (!x.provenance) errors.push("RETRIEVAL_RESULT: provenance is required");
  else {
    const prov = validateProvenance(x.provenance);
    errors.push(...prov.errors.map((e) => `RETRIEVAL_RESULT.provenance: ${e}`));
  }
  if (x.embedding !== undefined) {
    const embVal = validateEmbeddingVector(x.embedding);
    errors.push(...embVal.errors.map((e) => `RETRIEVAL_RESULT.embedding: ${e}`));
  }
  return ok(errors);
}

// ============================================================================
// FOUNDATION-63 ADDITIONS (additive, no rewrite)
// ----------------------------------------------------------------------------
// KnowledgeObjectRef: the integration CONTRACT between Object Storage and the
// knowledge plane (spec §11). It maps a durable BINARY object (kept in Object
// Storage: bucket + object key) to its knowledge SOURCE identity and the
// integrity metadata PostgreSQL must retain. It carries NO binary payload and
// NO base64 — the file never lives in PostgreSQL when Object Storage exists.
// This is a shape contract only: it implements NO upload, NO download, NO
// bucket API. Real Object Storage connectivity is a separate, GATED-BLOCKED
// concern; nothing here fabricates it.
// ============================================================================

/** Object reference lifecycle status (metadata, never the object bytes). */
export const OBJECT_REF_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type ObjectRefStatus = (typeof OBJECT_REF_STATUSES)[number];

/** A KnowledgeObjectRef (F63 §11): metadata binding an Object Storage binary
 *  to a knowledge source. Binary stays in the bucket; PostgreSQL keeps this. */
export interface KnowledgeObjectRef {
  /** Content-addressed reference id: "obj_" + hashContent prefix (deterministic). */
  objectRefId: string;
  /** Owning tenant — part of the identity, never inferred. */
  tenantId: string;
  /** The KnowledgeSource this object is the durable origin of. */
  sourceId: string;
  /** Object Storage bucket name (e.g. "documents"). Never a secret. */
  bucket: string;
  /** Object key within the bucket. Never a signed URL / credential. */
  objectKey: string;
  /** hashContent over the raw bytes — integrity + dedup (the ONE hash). */
  contentHash: string;
  /** Declared MIME type of the binary (e.g. "application/pdf"). */
  mimeType: string;
  /** Byte size of the object. Non-negative integer. */
  sizeBytes: number;
  /** Explicit version string of this object revision. */
  version: string;
  status: ObjectRefStatus;
  createdAt?: string;
}

/** Deterministic content-addressed object reference ID. */
export function objectRefIdFor(args: {
  tenantId: string;
  bucket: string;
  objectKey: string;
  contentHash: string;
}): string {
  const identity = hashContent({
    tenantId: args.tenantId,
    bucket: args.bucket,
    objectKey: args.objectKey,
    contentHash: args.contentHash,
  });
  return `obj_${identity.slice(0, 16)}`;
}

/** Fail-closed structural validation of a KnowledgeObjectRef. */
export function validateKnowledgeObjectRef(o: unknown): ValidationResult {
  const errors: string[] = [];
  if (!o || typeof o !== "object" || Array.isArray(o)) {
    return ok(["KNOWLEDGE_OBJECT_REF: must be an object"]);
  }
  const x = o as Partial<KnowledgeObjectRef>;
  if (!isStr(x.objectRefId)) errors.push("KNOWLEDGE_OBJECT_REF: objectRefId is required");
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isStr(x.sourceId)) errors.push("KNOWLEDGE_OBJECT_REF: sourceId is required");
  if (!isStr(x.bucket)) errors.push("KNOWLEDGE_OBJECT_REF: bucket is required");
  if (!isStr(x.objectKey)) errors.push("KNOWLEDGE_OBJECT_REF: objectKey is required");
  if (!isStr(x.contentHash)) errors.push("KNOWLEDGE_OBJECT_REF: contentHash is required");
  if (!isStr(x.mimeType)) errors.push("KNOWLEDGE_OBJECT_REF: mimeType is required");
  if (typeof x.sizeBytes !== "number" || x.sizeBytes < 0 || !Number.isInteger(x.sizeBytes))
    errors.push("KNOWLEDGE_OBJECT_REF: sizeBytes must be a non-negative integer");
  if (!isStr(x.version)) errors.push("KNOWLEDGE_OBJECT_REF: version is required");
  if (!x.status || !OBJECT_REF_STATUSES.includes(x.status))
    errors.push(`KNOWLEDGE_OBJECT_REF: status must be one of ${OBJECT_REF_STATUSES.join(",")}`);
  if (x.createdAt !== undefined && !isStr(x.createdAt))
    errors.push("KNOWLEDGE_OBJECT_REF: createdAt must be a non-empty string when provided");
  return ok(errors);
}

// ============================================================================
// FOUNDATION-68 ADDITIONS (additive, no rewrite)
// ----------------------------------------------------------------------------
// Knowledge VERSION LIFECYCLE, transition rules and the provenance-chain
// contract. A KnowledgeRecord already IS a version (content-addressed identity,
// status, provenance). F68 adds the deterministic lifecycle state machine that
// lets KelyOS answer "which version is current, which is obsolete" and lets
// default retrieval exclude superseded/invalid/deleted knowledge. This is
// PURE SHAPE + DETERMINISTIC LOGIC: no engine, no IO, no clock, no store. The
// transitions map and validator are the single authority; retrieval filtering
// reuses the existing chunk.status='ACTIVE' mechanism (never a second engine).
// ============================================================================

/** Version lifecycle states (§ KelyOS-68). ACTIVE is the ONLY selectable
 *  version; SUPERSEDED means a newer version replaced it; INVALID marks a
 *  version withdrawn for correctness reasons; DELETED is terminal removal.
 *  ARCHIVED (a RecordStatus) remains the withdrawn-content state and is NOT
 *  re-listed here — the version machine covers the four transitions the
 *  lifecycle needs without inventing unnecessary statuses. */
export const VERSION_LIFECYCLE_STATUSES = [
  "ACTIVE",
  "SUPERSEDED",
  "INVALID",
  "DELETED",
] as const;
export type VersionLifecycleStatus = (typeof VERSION_LIFECYCLE_STATUSES)[number];

/** The single allowed-transition table. An empty array is terminal. A
 *  self-transition is treated as an idempotent no-op by canTransitionVersion
 *  (never an error), so re-applying an already-set status is safe. */
export const VERSION_TRANSITIONS: Readonly<
  Record<VersionLifecycleStatus, readonly VersionLifecycleStatus[]>
> = Object.freeze({
  ACTIVE: Object.freeze(["SUPERSEDED", "INVALID", "DELETED"]) as readonly VersionLifecycleStatus[],
  SUPERSEDED: Object.freeze(["INVALID", "DELETED"]) as readonly VersionLifecycleStatus[],
  INVALID: Object.freeze(["DELETED"]) as readonly VersionLifecycleStatus[],
  DELETED: Object.freeze([]) as readonly VersionLifecycleStatus[],
});

/** Deterministic, pure transition check. Same-state = allowed (idempotent).
 *  Otherwise allowed only if `to` is in the VERSION_TRANSITIONS[from] set.
 *  Unknown states are rejected fail-closed. */
export function canTransitionVersion(
  from: VersionLifecycleStatus,
  to: VersionLifecycleStatus,
): boolean {
  if (!VERSION_LIFECYCLE_STATUSES.includes(from) || !VERSION_LIFECYCLE_STATUSES.includes(to)) {
    return false;
  }
  if (from === to) return true;
  const allowed = VERSION_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

/** Fail-closed validation of a proposed transition. Returns the structured
 *  result; callers must treat NOT-ok as BLOCKED (never coerce to success). */
export function validateVersionTransition(
  from: VersionLifecycleStatus,
  to: VersionLifecycleStatus,
): ValidationResult {
  const errors: string[] = [];
  if (!VERSION_LIFECYCLE_STATUSES.includes(from))
    errors.push(`VERSION_TRANSITION: unknown from status '${String(from)}'`);
  if (!VERSION_LIFECYCLE_STATUSES.includes(to))
    errors.push(`VERSION_TRANSITION: unknown to status '${String(to)}'`);
  if (errors.length === 0 && !canTransitionVersion(from, to)) {
    errors.push(
      `VERSION_TRANSITION: illegal transition ${from} -> ${to} (allowed: ${VERSION_TRANSITIONS[from].join(",") || "none - terminal"})`,
    );
  }
  return ok(errors);
}

/** A KnowledgeProvenanceChain (F68): the durable, read-only answer to "which
 *  source/version/object produced this knowledge and what is its lifecycle
 *  state?". It is a projection over persisted rows — it owns no new identity
 *  and stores no bytes. Every field is justified by the provenance question. */
export interface KnowledgeProvenanceChain {
  tenantId: string;
  sourceId: string;
  recordId: string;
  version: string;
  versionNumber: number;
  contentHash: string;
  lifecycleStatus: RecordStatus;
  /** Prior recordId this version replaced, or null for the first version. */
  supersedes: string | null;
  /** Originating object reference id, or null when the source is not object-
   *  backed. Never a signed URL / credential / binary. */
  objectRefId: string | null;
}

/** Fail-closed structural validation of a provenance chain. Reuses the record
 *  status authority; introduces no parallel status vocabulary. */
export function validateKnowledgeProvenanceChain(p: unknown): ValidationResult {
  const errors: string[] = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    return ok(["KNOWLEDGE_PROVENANCE_CHAIN: must be an object"]);
  }
  const x = p as Partial<KnowledgeProvenanceChain>;
  if (!isStr(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!isStr(x.sourceId)) errors.push("KNOWLEDGE_PROVENANCE_CHAIN: sourceId is required");
  if (!isStr(x.recordId)) errors.push("KNOWLEDGE_PROVENANCE_CHAIN: recordId is required");
  if (!isStr(x.version)) errors.push("KNOWLEDGE_PROVENANCE_CHAIN: version is required");
  if (typeof x.versionNumber !== "number" || !Number.isInteger(x.versionNumber) || x.versionNumber < 1)
    errors.push("KNOWLEDGE_PROVENANCE_CHAIN: versionNumber must be a positive integer");
  if (!isStr(x.contentHash)) errors.push("KNOWLEDGE_PROVENANCE_CHAIN: contentHash is required");
  if (!x.lifecycleStatus || !RECORD_STATUSES.includes(x.lifecycleStatus))
    errors.push(`KNOWLEDGE_PROVENANCE_CHAIN: lifecycleStatus must be one of ${RECORD_STATUSES.join(",")}`);
  if (x.supersedes !== null && !isStr(x.supersedes))
    errors.push("KNOWLEDGE_PROVENANCE_CHAIN: supersedes must be a non-empty string or null");
  if (x.objectRefId !== null && !isStr(x.objectRefId))
    errors.push("KNOWLEDGE_PROVENANCE_CHAIN: objectRefId must be a non-empty string or null");
  return ok(errors);
}

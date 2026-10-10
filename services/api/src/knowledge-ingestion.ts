// services/api/knowledge-ingestion — FOUNDATION-62 INGESTION PIPELINE.
// Deterministic, idempotent ingestion: source text → normalize → hash → chunk
// → embed (if available) → persist.
//
// Architecture constraints:
// - Creates NO new authority. The store port is the existing DataStorePort or
//   a KnowledgeStore implementation.
// - Executes NO tool, calls NO LLM, bypasses NO Governor.
// - Reuses hashContent (the ONE hash authority) for all content hashing.
// - Embedding is OPTIONAL and provider-agnostic: when unavailable, the result
//   is honestly EMBEDDING_BLOCKED — never a fake vector.
// - Idempotent: same content + same tenant + same sourceId => DUPLICATE.

import type {
  KnowledgeSource,
  KnowledgeRecord,
  KnowledgeChunk,
  EmbeddingVector,
  Provenance,
} from "@kelyos/contracts";
import {
  hashContent,
  validateKnowledgeSource,
  validateKnowledgeRecord,
} from "@kelyos/contracts";
import { chunkDocument } from "./knowledge-chunking.js";
import type { KnowledgeStore } from "./knowledge-store.js";

/** Status of an ingestion attempt. */
export const INGESTION_STATUSES = [
  "INGESTED",
  "DUPLICATE",
  "EMBEDDING_BLOCKED",
  "FAILED",
] as const;
export type IngestionStatus = (typeof INGESTION_STATUSES)[number];

export interface IngestionResult {
  ok: boolean;
  status: IngestionStatus;
  document?: KnowledgeRecord;
  chunks?: readonly KnowledgeChunk[];
  error?: { code: string; message: string };
}

export interface IngestionArgs {
  tenantId: string;
  source: KnowledgeSource;
  text: string;
  version: string;
  /** Optional embed function. Returns null when embedding is unavailable. */
  embed?: (text: string) => Promise<EmbeddingVector | null>;
  /** Persistence port. When absent, ingestion is compute-only (no persist). */
  store?: KnowledgeStore;
  /** Optional producer-supplied provenance for the record. */
  provenance?: Provenance;
  /** Optional producer-supplied timestamp. */
  createdAt?: string;
  /** FOUNDATION-68 (additive): per-source monotonic version ordinal, set by the
   *  lifecycle wrapper. Ingestion itself never computes it — it just carries
   *  it onto the record so the ONE pipeline stays the only writer. */
  versionNumber?: number;
  /** FOUNDATION-68 (additive): recordId of the prior version this supersedes. */
  supersedes?: string;
}

/**
 * Ingest a text document as a KnowledgeRecord with chunks.
 *
 * Deterministic: same inputs + same tenant + same source => same result.
 * Idempotent: re-ingesting identical content returns DUPLICATE without
 * creating redundant records.
 */
export async function ingestKnowledgeDocument(
  args: IngestionArgs,
): Promise<IngestionResult> {
  const { tenantId, source, text, version, embed, store, provenance, createdAt, versionNumber, supersedes } = args;

  // --- Validate inputs ---
  if (!tenantId || tenantId.trim().length === 0) {
    return { ok: false, status: "FAILED", error: { code: "TENANT_MISSING", message: "tenantId is required" } };
  }
  if (!text || text.trim().length === 0) {
    return { ok: false, status: "FAILED", error: { code: "DOCUMENT_EMPTY", message: "text content is required" } };
  }
  const sourceValid = validateKnowledgeSource(source);
  if (!sourceValid.ok) {
    return { ok: false, status: "FAILED", error: { code: "SOURCE_INVALID", message: sourceValid.errors.join("; ") } };
  }

  // --- Compute content hash (reuse the ONE hash authority) ---
  const contentHash = hashContent(text);

  // --- Build a deterministic record ID ---
  const recordId = `kr_${hashContent({ tenantId, sourceId: source.sourceId, version, contentHash }).slice(0, 16)}`;

  // --- Idempotency check: same recordId already exists? ---
  if (store) {
    const existing = await store.findRecord(tenantId, recordId);
    if (existing) {
      // Same content already ingested — return DUPLICATE honestly.
      const existingChunks = await store.findChunksByDocument(tenantId, recordId);
      return {
        ok: true,
        status: existingChunks.length > 0 ? "DUPLICATE" : "EMBEDDING_BLOCKED",
        document: existing,
        chunks: existingChunks.length > 0 ? existingChunks : undefined,
      };
    }
  }

  // --- Build KnowledgeRecord ---
  const defaultProvenance: Provenance = provenance ?? {
    source: "kelyos-ingestion",
    provider: "kelyos-core",
    model: "deterministic-v1",
    modelVersion: "1",
    promptVersion: "n/a",
    irVersion: "n/a",
    validatorVersion: "f62.2",
    createdAt: createdAt ?? new Date().toISOString(),
    confidence: null,
  };

  const record: KnowledgeRecord = Object.freeze({
    recordId,
    sourceId: source.sourceId,
    tenantId,
    version,
    content: { text, contentType: "text/plain" },
    contentHash,
    provenance: defaultProvenance,
    status: "ACTIVE" as const,
    ...(createdAt ? { createdAt } : {}),
    ...(versionNumber !== undefined ? { versionNumber } : {}),
    ...(supersedes !== undefined ? { supersedes } : {}),
  });

  const recordValid = validateKnowledgeRecord(record);
  if (!recordValid.ok) {
    return { ok: false, status: "FAILED", error: { code: "RECORD_INVALID", message: recordValid.errors.join("; ") } };
  }

  // --- Chunk the text ---
  const chunks = chunkDocument({
    tenantId,
    documentId: recordId,
    sourceId: source.sourceId,
    text,
  });

  if (chunks.length === 0) {
    return { ok: false, status: "FAILED", error: { code: "CHUNKING_EMPTY", message: "chunking produced no segments" } };
  }

  // --- Embed (optional) ---
  let status: IngestionStatus = "INGESTED";
  const embeddings: Map<string, EmbeddingVector> = new Map();

  if (embed) {
    for (const chunk of chunks) {
      const emb = await embed(chunk.content);
      if (emb === null) {
        status = "EMBEDDING_BLOCKED";
        break;
      }
      embeddings.set(chunk.chunkId, emb);
    }
  } else {
    status = "EMBEDDING_BLOCKED";
  }

  // --- Persist ---
  if (store) {
    await store.putSource(source);
    await store.putRecord(record);
    await store.putChunks(chunks, embeddings.size > 0 ? embeddings : undefined);
  }

  return {
    ok: true,
    status,
    document: record,
    chunks,
  };
}

// services/api/knowledge-store - FOUNDATION-62 KNOWLEDGE PERSISTENCE PORT.
// Defines the storage interface for the knowledge plane and provides an
// in-memory implementation for contract validation and testing until a
// PostgreSQL/pgvector backend is available.
//
// ARCHITECTURE CONSTRAINTS:
// - NOT a second DataStorePort: this is a domain-specific sub-port for the
//   knowledge plane only. The existing PgDataStore manages runs/events/approvals;
//   this manages sources/records/chunks/embeddings.
// - The in-memory implementation is explicitly labeled: it does NOT claim
//   production durability. It exists for RUNTIME-PROVEN testing of the
//   ingestion -> retrieval pipeline without pgvector.
// - Token-overlap search is honestly a LEXICAL METADATA FALLBACK, not a
//   semantic search. It is deterministic, testable, and never presented as
//   embedding-based retrieval.
// - searchByVector computes REAL cosine similarity over stored EmbeddingVector
//   values when a real provider populated them. When no vectors are stored it
//   returns an empty set (the caller then uses the lexical fallback). It never
//   fabricates a vector to make a search "succeed".
// - FOUNDATION-63: the optional methods (searchByVector / putObject /
//   findObjectsByTenant) let a durable PostgreSQL/pgvector implementation
//   (knowledge-postgres-store.ts) satisfy the SAME port without breaking the
//   in-memory implementation. Optional = backward compatible.
// - Creates NO authority, NO executor, NO Governor bypass.

import type {
  KnowledgeSource,
  KnowledgeRecord,
  KnowledgeChunk,
  KnowledgeObjectRef,
  EmbeddingVector,
  RetrievalResult,
  Provenance,
  RecordStatus,
  ChunkStatus,
} from "@kelyos/contracts";

/** The knowledge-plane persistence port. */
export interface KnowledgeStore {
  putSource(source: KnowledgeSource): Promise<void>;
  putRecord(record: KnowledgeRecord): Promise<void>;
  putChunks(chunks: readonly KnowledgeChunk[], embeddings?: Map<string, EmbeddingVector>): Promise<void>;
  findRecord(tenantId: string, recordId: string): Promise<KnowledgeRecord | null>;
  findChunksByDocument(tenantId: string, documentId: string): Promise<readonly KnowledgeChunk[]>;
  findChunksByTenant(tenantId: string): Promise<readonly KnowledgeChunk[]>;
  /** Lexical token-overlap search. Honest metadata fallback until embeddings available. */
  searchByTokenOverlap(query: string, tenantId: string, topK: number): Promise<RetrievalResult[]>;
  counts(tenantId: string): Promise<{ sources: number; records: number; chunks: number }>;
  /** Optional: cosine similarity over REAL stored embeddings. Absent when the
   *  store has no vector capability (then the caller uses the lexical fallback). */
  searchByVector?(queryVector: readonly number[], tenantId: string, topK: number): Promise<RetrievalResult[]>;
  /** Optional: persist an Object Storage metadata reference (F63 §11). */
  putObject?(ref: KnowledgeObjectRef): Promise<void>;
  /** Optional: list Object Storage metadata references for a tenant. */
  findObjectsByTenant?(tenantId: string): Promise<readonly KnowledgeObjectRef[]>;
  /** FOUNDATION-68 optional lifecycle methods. Absent on stores that do not
   *  implement versioning; the lifecycle module then stays unavailable rather
   *  than degrading to a fake. All are tenant-scoped and never expose another
   *  tenant's rows. */
  /** Every version (record) of a source, ordered by versionNumber ascending
   *  (records without a versionNumber sort first, by recordId). */
  findVersionsBySource?(tenantId: string, sourceId: string): Promise<readonly KnowledgeRecord[]>;
  /** The single currently-ACTIVE version of a source, or null. */
  getActiveVersion?(tenantId: string, sourceId: string): Promise<KnowledgeRecord | null>;
  /** Greatest persisted versionNumber for a source (0 when none). */
  maxVersionNumber?(tenantId: string, sourceId: string): Promise<number>;
  /** Set a version's lifecycle status and cascade its chunks out of the
   *  ACTIVE retrieval pool when the version is no longer selectable. Illegal
   *  transitions must be rejected by the CALLER (knowledge-lifecycle) before
   *  invoking this; the store applies the given status faithfully. */
  setVersionStatus?(tenantId: string, recordId: string, status: RecordStatus): Promise<void>;
}

// -- In-memory implementation --------------------------------------------------

interface StoredChunk {
  chunk: KnowledgeChunk;
  embedding?: EmbeddingVector;
}

/** Creates a volatile in-memory KnowledgeStore. NOT durable: data is lost on
 *  process restart. For testing and contract proof only. */
export function createInMemoryKnowledgeStore(): KnowledgeStore {
  const sources = new Map<string, KnowledgeSource>();
  const records = new Map<string, KnowledgeRecord>();
  const chunks = new Map<string, StoredChunk>();
  const objects = new Map<string, KnowledgeObjectRef>();

  function recordKey(tenantId: string, recordId: string): string {
    return `${tenantId}::${recordId}`;
  }

  return {
    async putSource(source: KnowledgeSource): Promise<void> {
      sources.set(source.sourceId, Object.freeze({ ...source }));
    },

    async putRecord(record: KnowledgeRecord): Promise<void> {
      records.set(recordKey(record.tenantId, record.recordId), Object.freeze({ ...record }));
    },

    async putChunks(
      chunkList: readonly KnowledgeChunk[],
      embeddings?: Map<string, EmbeddingVector>,
    ): Promise<void> {
      for (const c of chunkList) {
        const stored: StoredChunk = { chunk: Object.freeze({ ...c }) };
        if (embeddings?.has(c.chunkId)) {
          stored.embedding = embeddings.get(c.chunkId);
        }
        chunks.set(c.chunkId, stored);
      }
    },

    async findRecord(tenantId: string, recordId: string): Promise<KnowledgeRecord | null> {
      return records.get(recordKey(tenantId, recordId)) ?? null;
    },

    async findChunksByDocument(tenantId: string, documentId: string): Promise<readonly KnowledgeChunk[]> {
      const result: KnowledgeChunk[] = [];
      for (const sc of chunks.values()) {
        if (sc.chunk.tenantId === tenantId && sc.chunk.documentId === documentId) {
          result.push(sc.chunk);
        }
      }
      result.sort((a, b) => a.chunkIndex - b.chunkIndex);
      return result;
    },

    async findChunksByTenant(tenantId: string): Promise<readonly KnowledgeChunk[]> {
      const result: KnowledgeChunk[] = [];
      for (const sc of chunks.values()) {
        if (sc.chunk.tenantId === tenantId) {
          result.push(sc.chunk);
        }
      }
      result.sort((a, b) => a.chunkIndex - b.chunkIndex);
      return result;
    },

    async searchByTokenOverlap(
      query: string,
      tenantId: string,
      topK: number,
    ): Promise<RetrievalResult[]> {
      const queryTokens = tokenize(query);
      const scored: Array<{ chunk: KnowledgeChunk; score: number }> = [];

      for (const sc of chunks.values()) {
        if (sc.chunk.tenantId !== tenantId) continue;
        if (sc.chunk.status !== "ACTIVE") continue;
        const chunkTokens = tokenize(sc.chunk.content);
        const score = tokenOverlapScore(queryTokens, chunkTokens);
        if (score > 0) {
          scored.push({ chunk: sc.chunk, score });
        }
      }

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.chunk.chunkId < b.chunk.chunkId ? -1 : 1;
      });

      const top = scored.slice(0, topK);
      return top.map(({ chunk, score }) => ({
        chunk,
        score,
        provenance: buildChunkProvenance(chunk, "lexical-token-overlap"),
      }));
    },

    // REAL cosine similarity over stored EmbeddingVector values. Returns []
    // when no chunk for this tenant carries a vector, so the caller can fall
    // back to lexical search. Never fabricates a score from an absent vector.
    async searchByVector(
      queryVector: readonly number[],
      tenantId: string,
      topK: number,
    ): Promise<RetrievalResult[]> {
      if (!Array.isArray(queryVector) || queryVector.length === 0) return [];
      const scored: Array<{ chunk: KnowledgeChunk; score: number; embedding: EmbeddingVector }> = [];
      for (const sc of chunks.values()) {
        if (sc.chunk.tenantId !== tenantId) continue;
        if (sc.chunk.status !== "ACTIVE") continue;
        if (!sc.embedding || sc.embedding.dimensions !== queryVector.length) continue;
        const sim = cosineSimilarity(queryVector, sc.embedding.values);
        // Cosine is [-1,1]; normalize to [0,1] for the RetrievalResult contract.
        const score = (sim + 1) / 2;
        if (score > 0) scored.push({ chunk: sc.chunk, score, embedding: sc.embedding });
      }
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.chunk.chunkId < b.chunk.chunkId ? -1 : 1;
      });
      const top = scored.slice(0, topK);
      return top.map(({ chunk, score, embedding }) => ({
        chunk,
        score,
        provenance: buildChunkProvenance(chunk, `vector-cosine:${embedding.modelId}`),
        embedding,
      }));
    },

    async putObject(ref: KnowledgeObjectRef): Promise<void> {
      objects.set(ref.objectRefId, Object.freeze({ ...ref }));
    },

    async findObjectsByTenant(tenantId: string): Promise<readonly KnowledgeObjectRef[]> {
      const result: KnowledgeObjectRef[] = [];
      for (const o of objects.values()) if (o.tenantId === tenantId) result.push(o);
      result.sort((a, b) => (a.objectRefId < b.objectRefId ? -1 : 1));
      return result;
    },

    async findVersionsBySource(tenantId: string, sourceId: string): Promise<readonly KnowledgeRecord[]> {
      const result: KnowledgeRecord[] = [];
      for (const r of records.values()) {
        if (r.tenantId === tenantId && r.sourceId === sourceId) result.push(r);
      }
      result.sort((a, b) => {
        const an = a.versionNumber ?? 0;
        const bn = b.versionNumber ?? 0;
        if (an !== bn) return an - bn;
        return a.recordId < b.recordId ? -1 : 1;
      });
      return result;
    },

    async getActiveVersion(tenantId: string, sourceId: string): Promise<KnowledgeRecord | null> {
      let best: KnowledgeRecord | null = null;
      for (const r of records.values()) {
        if (r.tenantId !== tenantId || r.sourceId !== sourceId || r.status !== "ACTIVE") continue;
        if (!best) { best = r; continue; }
        const an = r.versionNumber ?? 0;
        const bn = best.versionNumber ?? 0;
        if (an > bn || (an === bn && r.recordId > best.recordId)) best = r;
      }
      return best;
    },

    async maxVersionNumber(tenantId: string, sourceId: string): Promise<number> {
      let max = 0;
      for (const r of records.values()) {
        if (r.tenantId !== tenantId || r.sourceId !== sourceId) continue;
        const n = r.versionNumber ?? 0;
        if (n > max) max = n;
      }
      return max;
    },

    async setVersionStatus(tenantId: string, recordId: string, status: RecordStatus): Promise<void> {
      const key = recordKey(tenantId, recordId);
      const rec = records.get(key);
      if (!rec) return;
      records.set(key, Object.freeze({ ...rec, status }));
      // Cascade chunks out of the ACTIVE retrieval pool. A version that is not
      // ACTIVE must never be selectable by default retrieval (chunk.status).
      const cascade: ChunkCascade = chunkCascadeFor(status);
      if (cascade) {
        for (const sc of chunks.values()) {
          if (sc.chunk.tenantId === tenantId && sc.chunk.documentId === recordId) {
            chunks.set(sc.chunk.chunkId, {
              chunk: Object.freeze({ ...sc.chunk, status: cascade }),
              embedding: sc.embedding,
            });
          }
        }
      }
    },

    async counts(tenantId: string): Promise<{ sources: number; records: number; chunks: number }> {
      let src = 0, rec = 0, chk = 0;
      for (const s of sources.values()) if (s.tenantId === tenantId) src++;
      for (const r of records.values()) if (r.tenantId === tenantId) rec++;
      for (const sc of chunks.values()) if (sc.chunk.tenantId === tenantId) chk++;
      return { sources: src, records: rec, chunks: chk };
    },
  };
}

// -- Helpers -------------------------------------------------------------------

/** Chunk status a version cascades to when it leaves the selectable pool.
 *  ACTIVE keeps chunks as-is (null = no cascade). SUPERSEDED/INVALID mark
 *  chunks STALE (excluded from default retrieval); DELETED/ARCHIVED ARCHIVE
 *  them. Deterministic, single mapping shared by every store implementation. */
type ChunkCascade = ChunkStatus | null;
export function chunkCascadeFor(status: RecordStatus): ChunkCascade {
  switch (status) {
    case "ACTIVE":
      return null;
    case "SUPERSEDED":
    case "INVALID":
      return "STALE";
    case "DELETED":
    case "ARCHIVED":
      return "ARCHIVED";
    default:
      return null;
  }
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9\u00c0-\u024f]+/)
      .filter((t) => t.length >= 3),
  );
}

/** Jaccard-like overlap: |intersection| / |query tokens|. Score in [0, 1]. */
function tokenOverlapScore(queryTokens: Set<string>, chunkTokens: Set<string>): number {
  if (queryTokens.size === 0) return 0;
  let intersection = 0;
  for (const t of queryTokens) {
    if (chunkTokens.has(t)) intersection++;
  }
  return intersection / queryTokens.size;
}

function buildChunkProvenance(chunk: KnowledgeChunk, model: string): Provenance {
  return {
    source: "knowledge-retrieval",
    provider: "kelyos-core",
    model,
    modelVersion: "1",
    promptVersion: "n/a",
    irVersion: "n/a",
    validatorVersion: "f63.1",
    createdAt: chunk.createdAt ?? "1970-01-01T00:00:00.000Z",
    confidence: null,
  };
}

/** Cosine similarity of two equal-length numeric vectors. Returns 0 on any
 *  degenerate input (zero magnitude / mismatched length) — never a fake peak. */
function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

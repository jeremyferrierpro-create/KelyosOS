// services/api/knowledge-postgres-store — FOUNDATION-63 DURABLE KNOWLEDGE STORE.
// A real PostgreSQL + pgvector implementation of the SAME KnowledgeStore port
// the F62 in-memory store satisfies. It is the durable substrate that turns the
// F62 pipeline from in-memory RUNTIME-PROVEN into PostgreSQL-persisted storage.
//
// ARCHITECTURE CONSTRAINTS (all guard-tested):
// - It receives an ALREADY-OPENED PostgresPool (injected by the composition
//   root). It NEVER imports the `pg` driver and NEVER reads process.env: the
//   driver stays isolated to the @kelyos/data pool module (guard 14h) and the
//   environment stays the composition root's concern (guard 14an).
// - Every operation runs inside a tenant-scoped transaction
//   (pool.withTenant -> set_config('app.tenant_id')) AND binds tenant_id in
//   every WHERE clause (defense in depth, identical to PgDataStore). Cross-
//   tenant access is impossible by construction.
// - It creates NO authority, NO executor, NO Governor bypass, NO second
//   DataStorePort. It is a domain sub-store for the knowledge plane only.
// - Embeddings are written as pgvector and read back honestly. searchByVector
//   uses REAL cosine distance (`<=>`). It NEVER fabricates a vector: a chunk
//   without a stored embedding is simply not a semantic hit.
// - Binary object BYTES never land here: knowledge_objects stores Object
//   Storage METADATA only (bucket + key + hash + mime + size).

import type {
  KnowledgeSource,
  KnowledgeRecord,
  KnowledgeChunk,
  KnowledgeObjectRef,
  EmbeddingVector,
  RetrievalResult,
  Provenance,
  RecordStatus,
} from "@kelyos/contracts";
import { postgres } from "@kelyos/data";
import type { KnowledgeStore } from "./knowledge-store.js";
import { chunkCascadeFor } from "./knowledge-store.js";

type PgClient = postgres.PgClient;
type Row = postgres.QueryResultRow;

/** Convert a number[] to the pgvector text literal '[v1,v2,...]'. */
function toVectorLiteral(values: readonly number[]): string {
  return `[${values.join(",")}]`;
}

/** Parse a pgvector text literal back into number[]. */
function fromVectorLiteral(text: unknown): number[] | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (inner === "") return [];
  const parts = inner.split(",").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return parts;
}

const iso = (v: unknown): string | undefined => {
  if (v === null || v === undefined) return undefined;
  return v instanceof Date ? v.toISOString() : String(v);
};

function parseJson<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

function rowToChunk(r: Row): KnowledgeChunk {
  const chunk: KnowledgeChunk = {
    chunkId: String(r.chunk_id),
    documentId: String(r.document_id),
    sourceId: String(r.source_id),
    tenantId: String(r.tenant_id),
    chunkIndex: Number(r.chunk_index),
    content: String(r.content),
    contentHash: String(r.content_hash),
    status: r.status as KnowledgeChunk["status"],
  };
  const meta = parseJson<Record<string, unknown> | null>(r.metadata, null);
  if (meta && typeof meta === "object") {
    chunk.metadata = meta as KnowledgeChunk["metadata"];
  }
  const created = iso(r.created_at);
  if (created) chunk.createdAt = created;
  return chunk;
}

/** Build a deterministic retrieval provenance from the parent document row. */
function rowToRetrievalProvenance(r: Row, chunk: KnowledgeChunk): Provenance {
  const prov = parseJson<Provenance | null>(r.provenance, null);
  if (prov && typeof prov === "object") return prov;
  return {
    source: "knowledge-retrieval",
    provider: "kelyos-core",
    model: "postgres-pgvector",
    modelVersion: "1",
    promptVersion: "n/a",
    irVersion: "n/a",
    validatorVersion: "f63.1",
    createdAt: chunk.createdAt ?? "1970-01-01T00:00:00.000Z",
    confidence: null,
  };
}

/** Map a knowledge_documents row to a KnowledgeRecord (F68: includes the
 *  version ordinal + supersession link when persisted). Shared by find and
 *  the lifecycle queries so record shape never diverges. */
function rowToRecord(r: Row): KnowledgeRecord {
  const rec: KnowledgeRecord = {
    recordId: String(r.record_id),
    sourceId: String(r.source_id),
    tenantId: String(r.tenant_id),
    version: String(r.version),
    content: parseJson<unknown>(r.content, null),
    contentHash: String(r.content_hash),
    provenance: parseJson<Provenance>(r.provenance, {} as Provenance),
    status: r.status as KnowledgeRecord["status"],
  };
  if (r.version_number !== null && r.version_number !== undefined) {
    rec.versionNumber = Number(r.version_number);
  }
  if (r.supersedes_record_id !== null && r.supersedes_record_id !== undefined) {
    rec.supersedes = String(r.supersedes_record_id);
  }
  const created = iso(r.created_at);
  if (created) rec.createdAt = created;
  return rec;
}

export class PgKnowledgeStore implements KnowledgeStore {
  constructor(private readonly pool: postgres.PostgresPool) {}

  private tenant<T>(tenantId: string, fn: (c: PgClient) => Promise<T>): Promise<T> {
    return this.pool.withTenant(tenantId, fn);
  }

  async putSource(source: KnowledgeSource): Promise<void> {
    await this.tenant(source.tenantId, async (c) => {
      await c.query(
        `INSERT INTO knowledge_sources(source_id, tenant_id, kind, version, status, created_at)
         VALUES ($1,$2,$3,$4,$5, COALESCE($6::timestamptz, now()))
         ON CONFLICT (source_id) DO NOTHING`,
        [source.sourceId, source.tenantId, source.kind, source.version, source.status, source.createdAt ?? null],
      );
    });
  }

  async putRecord(record: KnowledgeRecord): Promise<void> {
    await this.tenant(record.tenantId, async (c) => {
      await c.query(
        `INSERT INTO knowledge_documents(record_id, source_id, tenant_id, version, content, content_hash, provenance, status, version_number, supersedes_record_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9,$10, COALESCE($11::timestamptz, now()), now())
         ON CONFLICT (record_id) DO NOTHING`,
        [
          record.recordId,
          record.sourceId,
          record.tenantId,
          record.version,
          JSON.stringify(record.content ?? null),
          record.contentHash,
          JSON.stringify(record.provenance),
          record.status,
          record.versionNumber ?? null,
          record.supersedes ?? null,
          record.createdAt ?? null,
        ],
      );
    });
  }

  async putChunks(chunks: readonly KnowledgeChunk[], embeddings?: Map<string, EmbeddingVector>): Promise<void> {
    if (chunks.length === 0) return;
    const tenantId = chunks[0]!.tenantId;
    await this.tenant(tenantId, async (c) => {
      for (const chunk of chunks) {
        const emb = embeddings?.get(chunk.chunkId);
        await c.query(
          `INSERT INTO knowledge_chunks(chunk_id, document_id, source_id, tenant_id, chunk_index, content, content_hash, metadata, embedding, embedding_model, embedding_dims, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::vector,$10,$11,$12, COALESCE($13::timestamptz, now()))
           ON CONFLICT (chunk_id) DO NOTHING`,
          [
            chunk.chunkId,
            chunk.documentId,
            chunk.sourceId,
            chunk.tenantId,
            chunk.chunkIndex,
            chunk.content,
            chunk.contentHash,
            chunk.metadata ? JSON.stringify(chunk.metadata) : null,
            emb ? toVectorLiteral(emb.values) : null,
            emb?.modelId ?? null,
            emb?.dimensions ?? null,
            chunk.status,
            chunk.createdAt ?? null,
          ],
        );
      }
    });
  }

  async findRecord(tenantId: string, recordId: string): Promise<KnowledgeRecord | null> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        "SELECT * FROM knowledge_documents WHERE record_id = $1 AND tenant_id = $2",
        [recordId, tenantId],
      );
      const r = res.rows[0];
      if (!r) return null;
      return rowToRecord(r);
    });
  }

  async findChunksByDocument(tenantId: string, documentId: string): Promise<readonly KnowledgeChunk[]> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        "SELECT * FROM knowledge_chunks WHERE tenant_id = $1 AND document_id = $2 ORDER BY chunk_index",
        [tenantId, documentId],
      );
      return res.rows.map(rowToChunk);
    });
  }

  async findChunksByTenant(tenantId: string): Promise<readonly KnowledgeChunk[]> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        "SELECT * FROM knowledge_chunks WHERE tenant_id = $1 ORDER BY chunk_index",
        [tenantId],
      );
      return res.rows.map(rowToChunk);
    });
  }

  async searchByTokenOverlap(query: string, tenantId: string, topK: number): Promise<RetrievalResult[]> {
    const tokens = query
      .toLowerCase()
      .split(/[^a-z0-9\u00c0-\u024f]+/)
      .filter((t) => t.length >= 3);
    if (tokens.length === 0) return [];
    return this.tenant(tenantId, async (c) => {
      // Lexical scoring in SQL: count how many distinct query tokens appear in
      // the chunk content. Honest metadata/lexical fallback, NOT semantic.
      const res = await c.query<Row>(
        `SELECT kc.*, kd.provenance AS provenance,
                (SELECT COUNT(*) FROM unnest($2::text[]) AS t WHERE lower(kc.content) LIKE '%' || t || '%')::float
                  / $3::float AS score
           FROM knowledge_chunks kc
           JOIN knowledge_documents kd ON kd.record_id = kc.document_id
           WHERE kc.tenant_id = $1 AND kc.status = 'ACTIVE'
           ORDER BY score DESC, kc.chunk_id ASC
           LIMIT $4`,
        [tenantId, tokens, tokens.length, Math.max(1, topK)],
      );
      return res.rows
        .filter((r) => Number(r.score) > 0)
        .map((r) => {
          const chunk = rowToChunk(r);
          return {
            chunk,
            score: Number(r.score),
            provenance: rowToRetrievalProvenance(r, chunk),
          };
        });
    });
  }

  /** REAL pgvector cosine retrieval. `embedding <=> $1::vector` is cosine
   *  DISTANCE in [0,2]; similarity = 1 - distance in [-1,1]; normalized to
   *  [0,1] for the contract. Chunks without an embedding are never returned. */
  async searchByVector(queryVector: readonly number[], tenantId: string, topK: number): Promise<RetrievalResult[]> {
    if (!Array.isArray(queryVector) || queryVector.length === 0) return [];
    const literal = toVectorLiteral(queryVector);
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        `SELECT kc.*, kd.provenance AS provenance,
                (1 - (embedding <=> $2::vector) + 1) / 2.0 AS score
           FROM knowledge_chunks kc
           JOIN knowledge_documents kd ON kd.record_id = kc.document_id
           WHERE kc.tenant_id = $1 AND kc.status = 'ACTIVE' AND kc.embedding IS NOT NULL
           ORDER BY embedding <=> $2::vector ASC
           LIMIT $3`,
        [tenantId, literal, Math.max(1, topK)],
      );
      return res.rows.map((r) => {
        const chunk = rowToChunk(r);
        const values = fromVectorLiteral(r.embedding) ?? [];
        const result: RetrievalResult = {
          chunk,
          score: Math.min(1, Math.max(0, Number(r.score))),
          provenance: rowToRetrievalProvenance(r, chunk),
        };
        if (values.length > 0) {
          result.embedding = {
            chunkId: chunk.chunkId,
            dimensions: values.length,
            values,
            modelId: String(r.embedding_model ?? "unknown"),
            provider: "postgres-pgvector",
            version: "1",
          };
        }
        return result;
      });
    });
  }

  async putObject(ref: KnowledgeObjectRef): Promise<void> {
    await this.tenant(ref.tenantId, async (c) => {
      await c.query(
        `INSERT INTO knowledge_objects(object_ref_id, tenant_id, source_id, bucket, object_key, content_hash, mime_type, size_bytes, version, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, COALESCE($11::timestamptz, now()))
         ON CONFLICT (object_ref_id) DO NOTHING`,
        [
          ref.objectRefId,
          ref.tenantId,
          ref.sourceId,
          ref.bucket,
          ref.objectKey,
          ref.contentHash,
          ref.mimeType,
          ref.sizeBytes,
          ref.version,
          ref.status,
          ref.createdAt ?? null,
        ],
      );
    });
  }

  async findObjectsByTenant(tenantId: string): Promise<readonly KnowledgeObjectRef[]> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        "SELECT * FROM knowledge_objects WHERE tenant_id = $1 ORDER BY object_ref_id",
        [tenantId],
      );
      return res.rows.map((r) => ({
        objectRefId: String(r.object_ref_id),
        tenantId: String(r.tenant_id),
        sourceId: String(r.source_id),
        bucket: String(r.bucket),
        objectKey: String(r.object_key),
        contentHash: String(r.content_hash),
        mimeType: String(r.mime_type),
        sizeBytes: Number(r.size_bytes),
        version: String(r.version),
        status: r.status as KnowledgeObjectRef["status"],
      }));
    });
  }

  async findVersionsBySource(tenantId: string, sourceId: string): Promise<readonly KnowledgeRecord[]> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        `SELECT * FROM knowledge_documents
           WHERE tenant_id = $1 AND source_id = $2
           ORDER BY version_number ASC NULLS FIRST, record_id ASC`,
        [tenantId, sourceId],
      );
      return res.rows.map(rowToRecord);
    });
  }

  async getActiveVersion(tenantId: string, sourceId: string): Promise<KnowledgeRecord | null> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        `SELECT * FROM knowledge_documents
           WHERE tenant_id = $1 AND source_id = $2 AND status = 'ACTIVE'
           ORDER BY version_number DESC NULLS LAST, record_id DESC
           LIMIT 1`,
        [tenantId, sourceId],
      );
      const r = res.rows[0];
      return r ? rowToRecord(r) : null;
    });
  }

  async maxVersionNumber(tenantId: string, sourceId: string): Promise<number> {
    return this.tenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        `SELECT COALESCE(MAX(version_number), 0)::int AS c
           FROM knowledge_documents WHERE tenant_id = $1 AND source_id = $2`,
        [tenantId, sourceId],
      );
      return Number(res.rows[0]?.c ?? 0);
    });
  }

  async setVersionStatus(tenantId: string, recordId: string, status: RecordStatus): Promise<void> {
    await this.tenant(tenantId, async (c) => {
      await c.query(
        `UPDATE knowledge_documents SET status = $3, updated_at = now()
          WHERE record_id = $1 AND tenant_id = $2`,
        [recordId, tenantId, status],
      );
      const cascade = chunkCascadeFor(status);
      if (cascade) {
        await c.query(
          `UPDATE knowledge_chunks SET status = $3
            WHERE document_id = $1 AND tenant_id = $2`,
          [recordId, tenantId, cascade],
        );
      }
    });
  }

  async counts(tenantId: string): Promise<{ sources: number; records: number; chunks: number }> {
    return this.tenant(tenantId, async (c) => {
      const one = async (sql: string): Promise<number> => Number((await c.query<Row>(sql, [tenantId])).rows[0]?.c ?? 0);
      return {
        sources: await one("SELECT COUNT(*)::int AS c FROM knowledge_sources WHERE tenant_id = $1"),
        records: await one("SELECT COUNT(*)::int AS c FROM knowledge_documents WHERE tenant_id = $1"),
        chunks: await one("SELECT COUNT(*)::int AS c FROM knowledge_chunks WHERE tenant_id = $1"),
      };
    });
  }
}

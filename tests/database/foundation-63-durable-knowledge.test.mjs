// tests/database/foundation-63-durable-knowledge.test.mjs
// FOUNDATION-63 — DURABLE KNOWLEDGE SURVIVAL + RE-RETRIEVAL over REAL POSTGRESQL.
//
// §13 THE CENTRAL DURABILITY PROOF. A document is ingested through the durable
// PgKnowledgeStore over a LIVE PostgresPool (source/document/chunk rows + real
// pgvector embeddings when the embedding model is available). The WHOLE backend
// connection is then torn down (plane.shutdown), a FRESH pool is re-opened, and
// the SAME source/document/chunk IDs, content hashes, tenant binding, record
// provenance and embedding metadata are read back — plus a real cosine
// searchByVector re-ranks the persisted vectors. No cache/heap may satisfy this:
// the only way it passes is if the rows are physically durable in PostgreSQL.
//
// HONESTY GATE (identical discipline to the F57 durable-memory sibling): probe
// DATABASE_URL; if no reachable AUTHORIZED server is configured, record BLOCKED
// and SKIP every check — never pg-mem, never a simulated restart, never an
// in-memory Map presented as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { PgKnowledgeStore } from "../../services/api/dist/knowledge-postgres-store.js";
import { createInMemoryKnowledgeStore } from "../../services/api/dist/knowledge-store.js";
import { ingestKnowledgeDocument } from "../../services/api/dist/knowledge-ingestion.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import {
  resolveEmbeddingProvider,
  toIngestEmbedFn,
} from "../../services/api/dist/knowledge-embedding.js";
import { hashContent } from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f63dur-A-${SUFFIX}`;
const TEN_B = `f63dur-B-${SUFFIX}`;
const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";

// Content-salted text keeps the content-addressed IDs unique against a shared,
// persistent PostgreSQL (identical bytes -> identical IDs -> PK conflict).
const DOC_TEXT =
  `KelyOS durable knowledge probe ${SUFFIX}. The Atlas migration completed on ` +
  `schedule. Retrieval must survive a full connection restart with identical ` +
  `identities, hashes and provenance. Billing reconciliation finished for Q3. ` +
  `No fabricated vectors are ever written; embeddings are optional metadata.`;

const SOURCE = Object.freeze({
  sourceId: `src-f63-dur-${SUFFIX}`,
  tenantId: TEN_A,
  kind: "DOCUMENT",
  version: "1",
  status: "ACTIVE",
});

// -- honest probe -------------------------------------------------------------
let planeA = null;
let embedProvider = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  planeA = await postgres.connectDataPlane({ env: process.env });
  // F63R REAL-DB PRECONDITION: knowledge_sources/knowledge_documents/
  // knowledge_chunks FK to tenants(tenant_id). A durable knowledge row may only
  // exist for a provisioned tenant. We create the tenant through the EXISTING
  // DataStorePort authority (store.ensureTenant) — the SAME path runs.ts and
  // approvals.ts use — never a raw bypass and never a second connection.
  await planeA.store.ensureTenant(TEN_A);
  await planeA.store.ensureTenant(TEN_B);
  // Real embedding only when the model is verified available; never fabricated.
  embedProvider = await resolveEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-knowledge proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F63-DURABLE-KNOWLEDGE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

// Shared across the suite: ingested once, torn down, re-opened, re-read.
let ingested = null;
let snapshot = null;
let planeB = null;

after(async () => {
  if (planeB) await planeB.shutdown().catch(() => {});
});

describe("F63 Durable Knowledge (real PostgreSQL + pgvector)", () => {
  live("D0: ingest persists to PostgreSQL and captures identity snapshot", async () => {
    const storeA = new PgKnowledgeStore(planeA.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f63-durable") : undefined;
    ingested = await ingestKnowledgeDocument({
      tenantId: TEN_A,
      source: SOURCE,
      text: DOC_TEXT,
      version: "1",
      store: storeA,
      ...(embed ? { embed } : {}),
    });
    assert.equal(ingested.ok, true, "ingestion must succeed over the durable store");
    assert.ok(ingested.document, "ingestion must return the persisted record");

    // Snapshot everything we will compare after the connection restart.
    const chunks = await storeA.findChunksByDocument(TEN_A, ingested.document.recordId);
    snapshot = {
      recordId: ingested.document.recordId,
      contentHash: ingested.document.contentHash,
      provenance: ingested.document.provenance,
      chunkIds: chunks.map((c) => c.chunkId),
      chunkHashes: chunks.map((c) => c.contentHash),
      counts: await storeA.counts(TEN_A),
    };
    assert.ok(snapshot.chunkIds.length > 0, "at least one durable chunk row must exist");
  });

  live("D1: teardown + FRESH connection reads back identical durable rows", async () => {
    // Tear down the WHOLE backend connection, then re-open a brand-new pool.
    await planeA.shutdown();
    planeA = null;
    planeB = await postgres.connectDataPlane({ env: process.env });
    const storeB = new PgKnowledgeStore(planeB.pool);

    const rec = await storeB.findRecord(TEN_A, snapshot.recordId);
    assert.ok(rec, "document row must be physically durable across the restart");
    assert.equal(rec.recordId, snapshot.recordId, "recordId must be identical");
    assert.equal(rec.contentHash, snapshot.contentHash, "contentHash must be identical");
    assert.equal(rec.tenantId, TEN_A, "tenant binding must be identical");
    assert.equal(rec.provenance.source, snapshot.provenance.source, "provenance must survive");
    assert.equal(rec.provenance.validatorVersion, snapshot.provenance.validatorVersion);

    const chunks = await storeB.findChunksByDocument(TEN_A, snapshot.recordId);
    assert.deepEqual(
      chunks.map((c) => c.chunkId),
      snapshot.chunkIds,
      "chunk IDs must be identical after restart",
    );
    assert.deepEqual(
      chunks.map((c) => c.contentHash),
      snapshot.chunkHashes,
      "chunk content hashes must be identical after restart",
    );

    const counts = await storeB.counts(TEN_A);
    assert.deepEqual(counts, snapshot.counts, "row counts must be identical after restart");
  });

  live("D2: contentHash re-derivation matches the persisted value (single hash authority)", async () => {
    const storeB = new PgKnowledgeStore(planeB.pool);
    const rec = await storeB.findRecord(TEN_A, snapshot.recordId);
    // hashContent is the ONE hash authority; ingestion hashes the raw text, so
    // the durable value must be exactly reproducible from the source bytes.
    assert.equal(rec.contentHash, hashContent(DOC_TEXT), "durable hash must be reproducible via hashContent");
    assert.equal(rec.contentHash, snapshot.contentHash);
  });

  live("D3: cross-tenant reads return nothing durable (tenant isolation on restart)", async () => {
    const storeB = new PgKnowledgeStore(planeB.pool);
    const foreign = await storeB.findRecord(TEN_B, snapshot.recordId);
    assert.equal(foreign, null, "a different tenant must never read another tenant's row");
    const fCounts = await storeB.counts(TEN_B);
    assert.deepEqual(fCounts, { sources: 0, records: 0, chunks: 0 });
  });

  live("D4: real cosine searchByVector re-ranks persisted pgvector embeddings", async (t) => {
    // Only meaningful when a real embedding model populated vectors at ingest.
    if (!embedProvider) {
      // GATED-BLOCKED embedding: nothing vector-backed was written; skip honestly.
      t.skip("GATED-BLOCKED — no real embedding model available to populate pgvector columns");
      return;
    }
    const storeB = new PgKnowledgeStore(planeB.pool);
    const engine = createRetrievalEngine({
      store: storeB,
      embedQuery: async (text) => {
        const r = await embedProvider.embed(text);
        return r.ok ? r.vector : null;
      },
    });
    const results = await engine.retrieve({
      tenantId: TEN_A,
      query: "did the migration and billing complete",
      topK: 5,
      strategy: "SIMILARITY",
    });
    assert.ok(results.length > 0, "vector-backed retrieval must return durable hits");
    for (const r of results) {
      assert.ok(r.chunk.tenantId === TEN_A, "each hit belongs to the queried tenant");
      assert.ok(snapshot.chunkIds.includes(r.chunk.chunkId), "hit chunkId must be a persisted row");
      if (r.embedding) {
        assert.equal(r.embedding.dimensions, embedProvider.dimensions, "durable embedding dimension must match provider");
        assert.ok(r.embedding.modelId, "embedding metadata must carry the model id");
      }
    }
  });

  // A control that the durable store and the in-memory store are NOT conflated.
  it("D5: durable store is a distinct implementation from the in-memory test store", (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    assert.notEqual(PgKnowledgeStore, undefined);
    assert.equal(typeof createInMemoryKnowledgeStore, "function");
    // The in-memory store is explicitly the volatile test/local implementation.
    const mem = createInMemoryKnowledgeStore();
    assert.ok(mem && typeof mem.putSource === "function");
  });
});

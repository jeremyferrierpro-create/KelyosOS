// tests/database/foundation-63r-durable-activation.test.mjs
// FOUNDATION-63R — DURABLE KNOWLEDGE ACTIVATION & PROOF (real Neon PostgreSQL).
//
// F63 built the durable knowledge plane but every DB-backed proof stayed
// honesty-gated-SKIPPED because DATABASE_URL was absent. In F63R the same
// abstractions are executed against a LIVE, authorized PostgreSQL + pgvector to
// promote each capability from GATED-BLOCKED to a REAL classification. NOTHING is
// simulated: an operation either executes against the server or the check SKIPs.
//
// Scope (all read/write through EXISTING authorities):
//   §6/§7 schema introspection: pgvector extension, vector(768) column, HNSW
//         cosine index, RLS enablement + tenant policy, the `<=>` operator.
//   §8    real nomic-embed-text embedding (non-empty, runtime dimension).
//   §9    durable write verified directly in PostgreSQL.
//   §11   idempotency: identical re-ingestion -> DUPLICATE, no row duplication.
//   §12   tenant isolation with real cross-tenant reads + fail-closed on an
//         UNPROVISIONED tenant (FK precondition).
//
// HONESTY GATE: probe DATABASE_URL; if no reachable authorized server, record
// BLOCKED and SKIP every check — never pg-mem, never a fabricated row/vector,
// never a BLOCKED reported as PASS. db-migrate stays the migration authority;
// this file issues NO DDL — only read-only introspection + data writes.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { PgKnowledgeStore } from "../../services/api/dist/knowledge-postgres-store.js";
import { ingestKnowledgeDocument } from "../../services/api/dist/knowledge-ingestion.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import {
  resolveEmbeddingProvider,
  toIngestEmbedFn,
} from "../../services/api/dist/knowledge-embedding.js";
import { hashContent } from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f63r-A-${SUFFIX}`;
const TEN_B = `f63r-B-${SUFFIX}`;
const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";

const docFor = (label) =>
  `KelyOS F63R activation probe ${SUFFIX} [${label}]. Migration completed. ` +
  `Billing reconciliation finished for Q3. Retrieval must be served from durable ` +
  `pgvector rows, never from an in-memory cache. ${label} ${SUFFIX}`;

const SOURCE_A = Object.freeze({
  sourceId: `src-f63r-A-${SUFFIX}`,
  tenantId: TEN_A,
  kind: "DOCUMENT",
  version: "1",
  status: "ACTIVE",
});
const SOURCE_B = Object.freeze({
  sourceId: `src-f63r-B-${SUFFIX}`,
  tenantId: TEN_B,
  kind: "DOCUMENT",
  version: "1",
  status: "ACTIVE",
});

// -- honest probe -------------------------------------------------------------
let plane = null;
let embedProvider = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
  // Tenant provisioning through the EXISTING DataStorePort authority (FK
  // precondition discovered only against real PostgreSQL). Never a bypass.
  await plane.store.ensureTenant(TEN_A);
  await plane.store.ensureTenant(TEN_B);
  embedProvider = await resolveEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}); F63R durable activation skipped, never faked.`;
  console.log(`\n  ⏸ F63R-DURABLE-ACTIVATION: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

after(async () => {
  if (plane) await plane.shutdown().catch(() => {});
});

describe("F63R Durable Knowledge Activation (real PostgreSQL + pgvector)", () => {
  // ---- §7 pgvector + schema introspection (read-only diagnostics) ----------
  live("R1: pgvector extension is installed and queryable", async () => {
    const r = await plane.pool.query("SELECT extname, extversion FROM pg_extension WHERE extname = 'vector'");
    assert.ok(r.rows.length === 1, "vector extension must be present in pg_extension");
    assert.equal(r.rows[0].extname, "vector");
  });

  live("R2: knowledge_chunks.embedding column is physically vector(768)", async () => {
    const r = await plane.pool.query(
      `SELECT format_type(atttypid, atttypmod) AS t
         FROM pg_attribute
        WHERE attrelid = 'knowledge_chunks'::regclass AND attname = 'embedding'`,
    );
    assert.equal(String(r.rows[0]?.t), "vector(768)", "embedding column must be vector(768)");
  });

  live("R3: an HNSW cosine index exists on the embedding column", async () => {
    const r = await plane.pool.query(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'knowledge_chunks' AND indexdef ILIKE '%hnsw%'`,
    );
    assert.ok(r.rows.length > 0, "HNSW index must exist on knowledge_chunks");
    assert.match(String(r.rows[0].indexdef), /vector_cosine_ops/, "index uses cosine ops");
  });

  live("R4: RLS is enabled with a tenant_isolation policy on the knowledge tables", async () => {
    const cls = await plane.pool.query(
      `SELECT relname, relrowsecurity FROM pg_class
        WHERE relname IN ('knowledge_sources','knowledge_documents','knowledge_chunks')`,
    );
    assert.equal(cls.rows.length, 3);
    for (const row of cls.rows) {
      assert.equal(row.relrowsecurity, true, `${row.relname} must have RLS enabled`);
    }
    const pol = await plane.pool.query(
      `SELECT DISTINCT tablename FROM pg_policies WHERE policyname = 'tenant_isolation'
         AND tablename IN ('knowledge_sources','knowledge_documents','knowledge_chunks')`,
    );
    assert.equal(pol.rows.length, 3, "tenant_isolation policy on all three knowledge tables");
  });

  live("R5: the cosine operator `<=>` executes against the server (no fabrication)", async () => {
    const r = await plane.pool.query(
      `SELECT (1 - ('[1,0,0,0]'::vector <=> '[1,0,0,0]'::vector))::float8 AS same,
              (1 - ('[1,0,0,0]'::vector <=> '[0,1,0,0]'::vector))::float8 AS orth`,
    );
    assert.ok(Math.abs(Number(r.rows[0].same) - 1) < 1e-6, "identical vectors -> cosine similarity 1");
    assert.ok(Math.abs(Number(r.rows[0].orth)) < 1e-6, "orthogonal vectors -> cosine similarity 0");
  });

  // ---- §8 real embedding ---------------------------------------------------
  live("E1: the real embedding provider produces a non-empty 768-dim vector", async (t) => {
    if (!embedProvider) {
      t.skip("GATED-BLOCKED — no real embedding model reachable to produce a vector");
      return;
    }
    const res = await embedProvider.embed("KelyOS durable activation embedding sanity check.");
    assert.equal(res.ok, true, "provider must return an embedding");
    assert.ok(Array.isArray(res.vector) && res.vector.length > 0, "vector must be non-empty");
    assert.equal(res.vector.length, embedProvider.dimensions, "vector length must equal provider dimensions");
    assert.equal(embedProvider.dimensions, 768, "nomic-embed-text dimension is 768 (verified runtime)");
    assert.ok(res.vector.every((n) => Number.isFinite(n)), "no NaN/Infinity in a real embedding");
  });

  // ---- §9 durable write verified directly ----------------------------------
  let ingested = null;
  live("W1: ingestion writes durable source/document/chunk rows to PostgreSQL", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f63r") : undefined;
    ingested = await ingestKnowledgeDocument({
      tenantId: TEN_A, source: SOURCE_A, text: docFor("A"), version: "1", store,
      ...(embed ? { embed } : {}),
    });
    assert.equal(ingested.ok, true, "durable ingestion must succeed");
    const c = await store.counts(TEN_A);
    assert.ok(c.sources >= 1 && c.records >= 1 && c.chunks >= 1, "physical rows must exist");

    // Directly confirm the chunk row is in PostgreSQL (single-statement read).
    const raw = await plane.pool.query(
      `SELECT COUNT(*)::int AS n FROM knowledge_chunks WHERE tenant_id = $1`,
      [TEN_A],
    );
    assert.ok(Number(raw.rows[0].n) >= 1, "chunk row physically present in knowledge_chunks");

    // §7/§8 combined: the persisted embedding is physically 768-dim. Parse the
    // pgvector text literal (avoids depending on the vector_dims() helper,
    // which is only present in newer pgvector builds).
    if (embedProvider) {
      const vr = await plane.pool.query(
        `SELECT embedding::text AS e FROM knowledge_chunks
          WHERE tenant_id = $1 AND embedding IS NOT NULL LIMIT 1`,
        [TEN_A],
      );
      if (vr.rows.length > 0) {
        const inner = String(vr.rows[0].e).trim().replace(/^\[|\]$/g, "");
        const dims = inner === "" ? 0 : inner.split(",").length;
        assert.equal(dims, 768, "stored pgvector must be 768 dimensions");
      }
    }
  });

  // ---- §11 idempotency -----------------------------------------------------
  live("I1: identical re-ingestion is DUPLICATE with no logical row duplication", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const before = await store.counts(TEN_A);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f63r") : undefined;
    const again = await ingestKnowledgeDocument({
      tenantId: TEN_A, source: SOURCE_A, text: docFor("A"), version: "1", store,
      ...(embed ? { embed } : {}),
    });
    assert.equal(again.ok, true);
    assert.equal(again.status, "DUPLICATE", "content-addressed idempotency must dedupe");
    assert.equal(again.document.recordId, ingested.document.recordId, "same content -> same recordId");
    const after2 = await store.counts(TEN_A);
    assert.deepEqual(after2, before, "re-ingestion must not add rows");
  });

  // ---- §12 tenant isolation (real writes both ways + fail-closed) ----------
  live("T1: cross-tenant reads return nothing durable (A cannot read B, B cannot read A)", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f63r") : undefined;
    const ingB = await ingestKnowledgeDocument({
      tenantId: TEN_B, source: SOURCE_B, text: docFor("B"), version: "1", store,
      ...(embed ? { embed } : {}),
    });
    assert.equal(ingB.ok, true);

    const aSeesB = await store.findRecord(TEN_A, ingB.document.recordId);
    const bSeesA = await store.findRecord(TEN_B, ingested.document.recordId);
    assert.equal(aSeesB, null, "tenant A must never read tenant B's durable row");
    assert.equal(bSeesA, null, "tenant B must never read tenant A's durable row");

    const ownA = await store.findRecord(TEN_A, ingested.document.recordId);
    const ownB = await store.findRecord(TEN_B, ingB.document.recordId);
    assert.ok(ownA && ownB, "each tenant reads back only its own durable row");
  });

  live("T2: pgvector retrieval is tenant-scoped (a vector query returns only its own tenant's hits)", async (t) => {
    if (!embedProvider) {
      t.skip("GATED-BLOCKED — no embedding -> no vector-backed retrieval to scope");
      return;
    }
    const store = new PgKnowledgeStore(plane.pool);
    const engine = createRetrievalEngine({
      store,
      embedQuery: async (text) => {
        const r = await embedProvider.embed(text);
        return r.ok ? r.vector : null;
      },
    });
    const hitsA = await engine.retrieve({
      tenantId: TEN_A, query: "did the migration and billing complete", topK: 10, strategy: "SIMILARITY",
    });
    assert.ok(hitsA.length > 0, "semantic retrieval must return durable hits for TEN_A");
    assert.ok(hitsA.every((h) => h.chunk.tenantId === TEN_A), "every hit belongs to TEN_A only");
  });

  live("T3: fail-closed — ingesting for an UNPROVISIONED tenant is rejected (FK precondition)", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const ghost = `f63r-ghost-${SUFFIX}`; // deliberately NOT ensured in tenants
    const ghostSource = { sourceId: `src-ghost-${SUFFIX}`, tenantId: ghost, kind: "DOCUMENT", version: "1", status: "ACTIVE" };
    await assert.rejects(
      () => ingestKnowledgeDocument({ tenantId: ghost, source: ghostSource, text: docFor("ghost"), version: "1", store }),
      /foreign key|tenant/i,
      "a durable write for a missing tenant must fail closed, never fabricate a row",
    );
  });

  // ---- §10 honest retrieval source (never the lexical fallback for vector) --
  live("X1: vector retrieval provenance reflects the PostgreSQL/pgvector backend", async (t) => {
    if (!embedProvider) {
      t.skip("GATED-BLOCKED — vector-backed provenance needs a real embedding");
      return;
    }
    const store = new PgKnowledgeStore(plane.pool);
    const literalVec = (await embedProvider.embed("billing reconciliation Q3 migration")).vector;
    const hits = await store.searchByVector(literalVec, TEN_A, 5);
    assert.ok(hits.length > 0, "searchByVector must return persisted rows");
    // searchByVector IS the pgvector code path; its embedding metadata is the
    // honest durability signal. The retrieval PROVENANCE is the durable
    // document's stored (content-addressed) provenance, not a synthetic tag.
    assert.ok(hits[0].provenance && typeof hits[0].provenance === "object", "each hit carries provenance");
    const vecHit = hits.find((h) => h.embedding);
    assert.ok(vecHit, "at least one durable hit must carry its persisted embedding");
    assert.equal(vecHit.embedding.provider, "postgres-pgvector", "embedding read back from pgvector");
    assert.equal(vecHit.embedding.dimensions, 768, "durable embedding is 768-dim");
  });

  // ---- control: hash authority (reuse of hashContent, no second hash) -------
  live("H1: the durable content hash is reproducible from the source bytes", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const rec = await store.findRecord(TEN_A, ingested.document.recordId);
    assert.equal(rec.contentHash, hashContent(docFor("A")), "hashContent is the single hash authority");
  });
});

// ============================================================================
// F63R §17 SECURITY — fail-closed config + redaction. These need NO database
// (they run even when BLOCKED above) and touch only a DUMMY URL, never a secret.
// ============================================================================
describe("F63R Security fail-closed (no DB required)", () => {
  it("S1: absent DATABASE_URL => not configured + readDatabaseConfig throws (never fabricates)", () => {
    assert.equal(postgres.isDatabaseConfigured({}), false, "no DATABASE_URL => not configured");
    assert.throws(() => postgres.readDatabaseConfig({}), (e) => e.code === "DATABASE_NOT_CONFIGURED");
  });

  it("S2: malformed (non-postgres) DATABASE_URL => INVALID_CONFIG, fail closed", () => {
    assert.throws(
      () => postgres.readDatabaseConfig({ DATABASE_URL: "mysql://user:pass@host/db" }),
      (e) => e.code === "INVALID_CONFIG",
    );
  });

  it("S3: describeDatabaseTarget REDACTS the password (secret never in a log-safe view)", () => {
    const cfg = postgres.readDatabaseConfig({
      DATABASE_URL: "postgres://some_user:SUPER_SECRET_PW@db.example.com:5432/somedb",
    });
    const t = postgres.describeDatabaseTarget(cfg);
    assert.equal(t.host, "db.example.com");
    assert.equal(t.user, "some_user");
    const blob = JSON.stringify(t);
    assert.ok(!blob.includes("SUPER_SECRET_PW"), "redacted view must never contain the password");
    assert.ok(t.redactedUrl.includes("some_user@") && !t.redactedUrl.includes("SUPER_SECRET_PW"));
  });
});

// tests/integration/foundation-63-knowledge.test.mjs
// FOUNDATION-63 - KNOWLEDGE PERSISTENCE & VECTOR RETRIEVAL proof.
//
// Scope (incremental over F62): the F63 additions only. F62's own suite remains
// the baseline for contracts/ingestion/chunking/lexical retrieval.
//
// Classification discipline (spec §19) — derived strictly from REAL evidence:
// - KnowledgeObjectRef contract ............ CONTRACT-PROVEN (pure, deterministic)
// - Object metadata tenant isolation ....... RUNTIME-PROVEN (in-memory store)
// - REAL semantic retrieval ................ RUNTIME-PROVEN when nomic-embed-text
//                                            is live; GATED-BLOCKED (skipped) otherwise
// - searchByVector no-fabrication .......... RUNTIME-PROVEN (returns [] with no vectors)
// - PgKnowledgeStore durable roundtrip ..... GATED-BLOCKED (needs DATABASE_URL)
// - Composition-root wiring (HTTP e2e) ..... RUNTIME-PROVEN (AVAILABLE / CONTRACT_ONLY /
//                                            NOT_AVAILABLE through the real route)
//
// Honesty gate: nothing here fabricates a vector, a database, or an Object
// Storage connection. When an environmental dependency is absent the dependent
// check is SKIPPED (recorded BLOCKED), never forced to a fake PASS.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
// Strip block + line comments so guards inspect executable text only.
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

import {
  validateKnowledgeObjectRef,
  objectRefIdFor,
  OBJECT_REF_STATUSES,
  hashContent,
} from "../../packages/contracts/dist/index.js";

import { createInMemoryKnowledgeStore } from
  "../../services/api/dist/knowledge-store.js";
import { PgKnowledgeStore } from
  "../../services/api/dist/knowledge-postgres-store.js";
import { chunkDocument } from
  "../../services/api/dist/knowledge-chunking.js";
import { ingestKnowledgeDocument } from
  "../../services/api/dist/knowledge-ingestion.js";
import { createRetrievalEngine, DEFAULT_CONTEXT_BUDGET_CHARS, MAX_CHUNKS_PER_DOCUMENT as RETRIEVAL_DOC_MAX } from
  "../../services/api/dist/knowledge-retrieval.js";
import {
  createOllamaEmbeddingProvider,
  probeEmbeddingModel,
  resolveEmbeddingProvider,
  DEFAULT_EMBEDDING_MODEL,
  NOMIC_EMBED_TEXT_DIMENSIONS,
} from "../../services/api/dist/knowledge-embedding.js";
import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";
const TEN_A = "t-f63-alpha";
const TEN_B = "t-f63-beta";

// A model-independent embedding provider is created but availability is PROBED
// at runtime; semantic assertions only run when the probe says the model is live.
let EMBED_AVAILABLE = false;
try {
  EMBED_AVAILABLE = await probeEmbeddingModel(EMBED_ENDPOINT, DEFAULT_EMBEDDING_MODEL);
} catch {
  EMBED_AVAILABLE = false;
}

/** Build a real EmbeddingVector for a chunk via the live provider, or null. */
async function embedChunk(provider, chunk) {
  const r = await provider.embed(chunk.content);
  if (!r.ok || r.vector === null) return null;
  return {
    chunkId: chunk.chunkId,
    dimensions: r.vector.length,
    values: r.vector,
    modelId: provider.modelId,
    provider: provider.providerName,
    version: "f63-integration",
  };
}

// ============================================================================
// SECTION 1: KnowledgeObjectRef CONTRACT (pure, deterministic, fail-closed)
// ============================================================================
describe("F63 KnowledgeObjectRef contract", () => {
  const base = {
    tenantId: TEN_A,
    sourceId: "src-f63-obj",
    bucket: "documents",
    objectKey: "2026/q3/report.pdf",
    contentHash: hashContent("raw-bytes"),
    mimeType: "application/pdf",
    sizeBytes: 20480,
    version: "1",
    status: "ACTIVE",
  };

  it("O1: objectRefIdFor is deterministic and content-addressed", () => {
    const a = objectRefIdFor(base);
    const b = objectRefIdFor(base);
    assert.equal(a, b, "same identity -> same id");
    assert.match(a, /^obj_[0-9a-f]{16}$/);
    // Different key -> different id.
    const c = objectRefIdFor({ ...base, objectKey: "other.pdf" });
    assert.notEqual(a, c);
  });

  it("O2: a fully-formed ref passes fail-closed validation", () => {
    const ref = { objectRefId: objectRefIdFor(base), ...base };
    const v = validateKnowledgeObjectRef(ref);
    assert.equal(v.ok, true, `errors: ${v.errors.join(", ")}`);
  });

  it("O3: missing tenant fails TENANT_MISSING (never inferred)", () => {
    const { tenantId, ...rest } = base;
    const v = validateKnowledgeObjectRef({ objectRefId: "obj_x", ...rest });
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("TENANT_MISSING")), v.errors.join(", "));
  });

  it("O4: negative / non-integer sizeBytes fails", () => {
    const ref = { objectRefId: objectRefIdFor(base), ...base, sizeBytes: -5 };
    assert.equal(validateKnowledgeObjectRef(ref).ok, false);
    ref.sizeBytes = 1.5;
    assert.equal(validateKnowledgeObjectRef(ref).ok, false);
  });

  it("O5: unknown status fails (closed enum)", () => {
    const ref = { objectRefId: objectRefIdFor(base), ...base, status: "DELETED" };
    assert.equal(validateKnowledgeObjectRef(ref).ok, false);
    assert.deepEqual([...OBJECT_REF_STATUSES], ["ACTIVE", "ARCHIVED"]);
  });

  it("O6: the contract exposes NO binary payload field (bytes stay in Object Storage)", () => {
    // Spec §11: PostgreSQL keeps Object Storage METADATA only. The contract shape
    // must carry NO binary container field. sizeBytes is a metadata integer, not
    // a payload; the deny-list targets actual byte/blob carriers.
    const ref = { objectRefId: objectRefIdFor(base), ...base };
    const BINARY_DENY = ["bytes", "binary", "base64", "blob", "payload", "data", "content", "rawBytes"];
    const keys = Object.keys(ref).map((k) => k.toLowerCase());
    for (const deny of BINARY_DENY) {
      assert.ok(!keys.includes(deny.toLowerCase()), `contract must not carry binary field '${deny}'`);
    }
    // And validation still passes on the pure-metadata shape.
    assert.equal(validateKnowledgeObjectRef(ref).ok, true);
  });
});

// ============================================================================
// SECTION 2: OBJECT METADATA tenant isolation (in-memory durable-shaped store)
// ============================================================================
describe("F63 Object metadata tenant isolation (in-memory store)", () => {
  const mk = (tenantId, key) => {
    const identity = { tenantId, sourceId: `src-${tenantId}`, bucket: "documents", objectKey: key, contentHash: hashContent(`${tenantId}/${key}`), mimeType: "text/plain", sizeBytes: 10, version: "1", status: "ACTIVE" };
    return { objectRefId: objectRefIdFor(identity), ...identity };
  };

  it("M1: putObject / findObjectsByTenant are scoped to the owning tenant", async () => {
    const store = createInMemoryKnowledgeStore();
    assert.ok(typeof store.putObject === "function" && typeof store.findObjectsByTenant === "function");
    await store.putObject(mk(TEN_A, "a1.txt"));
    await store.putObject(mk(TEN_A, "a2.txt"));
    await store.putObject(mk(TEN_B, "b1.txt"));

    const a = await store.findObjectsByTenant(TEN_A);
    const b = await store.findObjectsByTenant(TEN_B);
    assert.equal(a.length, 2, "tenant A sees only its objects");
    assert.equal(b.length, 1, "tenant B sees only its object");
    assert.ok(a.every((o) => o.tenantId === TEN_A));
    assert.ok(b.every((o) => o.tenantId === TEN_B));
  });

  it("M2: putObject is idempotent by content-addressed objectRefId", async () => {
    const store = createInMemoryKnowledgeStore();
    const ref = mk(TEN_A, "dup.txt");
    await store.putObject(ref);
    await store.putObject(ref);
    const list = await store.findObjectsByTenant(TEN_A);
    assert.equal(list.filter((o) => o.objectRefId === ref.objectRefId).length, 1);
  });
});

// ============================================================================
// SECTION 3: REAL semantic retrieval (probe-driven; RUNTIME-PROVEN when live)
// ============================================================================
describe("F63 Semantic retrieval (real embedding when available)", () => {
  // Two topically distinct documents so cosine genuinely separates them.
  const DOC_BILLING = "Invoice reconciliation and payment terms. The accounts receivable ledger records customer payments, overdue balances, and currency settlement for the quarter.";
  const DOC_DEPLOY = "Kubernetes rollout and container orchestration. The deployment pipeline runs canary releases, health probes, and automatic rollback of failed services.";

  async function buildStore(withVectors) {
    const store = createInMemoryKnowledgeStore();
    const provider = createOllamaEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
    const docs = [
      { sourceId: "src-billing", tenantId: TEN_A, text: DOC_BILLING, docKey: "billing" },
      { sourceId: "src-deploy", tenantId: TEN_A, text: DOC_DEPLOY, docKey: "deploy" },
    ];
    for (const d of docs) {
      const recordId = `kr_${d.docKey}`;
      const chunks = chunkDocument({ tenantId: d.tenantId, documentId: recordId, sourceId: d.sourceId, text: d.text });
      const embeddings = new Map();
      if (withVectors) {
        for (const ch of chunks) {
          const ev = await embedChunk(provider, ch);
          if (ev) embeddings.set(ch.chunkId, ev);
        }
      }
      await store.putChunks(chunks, embeddings.size > 0 ? embeddings : undefined);
    }
    return { store, provider };
  }

  it("S1: searchByVector returns [] when no embeddings stored (never fabricates)", async () => {
    const { store } = await buildStore(false);
    const hits = await store.searchByVector([0.1, 0.2, 0.3], TEN_A, 5);
    assert.deepEqual(hits, [], "no stored vectors -> empty result, never a fake score");
  });

  it("S2: searchByVector with an empty query vector returns []", async () => {
    const { store } = await buildStore(true);
    assert.deepEqual(await store.searchByVector([], TEN_A, 5), []);
  });

  it("S3: cosine ranks the topically-relevant chunk first (REAL embedding)", async (t) => {
    if (!EMBED_AVAILABLE) { t.skip(`GATED-BLOCKED — ${DEFAULT_EMBEDDING_MODEL} not available at ${EMBED_ENDPOINT}`); return; }
    const { store, provider } = await buildStore(true);
    const qRes = await provider.embed("How do we settle customer invoices and overdue payments?");
    assert.equal(qRes.ok, true);
    const hits = await store.searchByVector(qRes.vector, TEN_A, 5);
    assert.ok(hits.length > 0, "semantic hits expected");
    assert.ok(hits[0].chunk.content.toLowerCase().includes("payment") || hits[0].chunk.content.toLowerCase().includes("invoice"),
      `top hit should be billing-related, got: ${hits[0].chunk.content.slice(0, 60)}`);
    assert.ok(hits[0].score >= hits[hits.length - 1].score, "results must be ordered by descending score");
    assert.ok(hits[0].embedding, "vector hits carry the stored embedding");
    assert.equal(hits[0].provenance.model.startsWith("vector-cosine:"), true, "vector provenance must name the cosine model");
  });

  it("S4: dimension-mismatched query never matches stored vectors", async (t) => {
    if (!EMBED_AVAILABLE) { t.skip(`GATED-BLOCKED — ${DEFAULT_EMBEDDING_MODEL} not available`); return; }
    const { store } = await buildStore(true);
    const hits = await store.searchByVector(new Array(3).fill(0.5), TEN_A, 5); // 3-dim vs 768 stored
    assert.deepEqual(hits, [], "mismatched dimension must be excluded, never a fake peak");
  });
});

// ============================================================================
// SECTION 4: retrieval-engine path selection + preserved F62 guarantees
// ============================================================================
describe("F63 Retrieval engine (vector path + guarantees preserved)", () => {
  const TEXT =
    "Retrieval guarantees must survive the semantic upgrade. Tenant isolation is enforced. " +
    "Duplicate chunks are removed by content hash. No document contributes more than three chunks. " +
    "The total returned context stays under the character budget. Provenance is always attached.";

  it("G1: engine uses the vector path when embedQuery resolves and vectors exist", async (t) => {
    if (!EMBED_AVAILABLE) { t.skip(`GATED-BLOCKED — ${DEFAULT_EMBEDDING_MODEL} not available`); return; }
    const store = createInMemoryKnowledgeStore();
    const provider = createOllamaEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
    const chunks = chunkDocument({ tenantId: TEN_A, documentId: "kr-g1", sourceId: "src-g1", text: TEXT });
    const embeddings = new Map();
    for (const ch of chunks) { const ev = await embedChunk(provider, ch); if (ev) embeddings.set(ch.chunkId, ev); }
    await store.putChunks(chunks, embeddings);

    const engine = createRetrievalEngine({
      store,
      embedQuery: async (text) => { const r = await provider.embed(text); return r.ok ? r.vector : null; },
    });
    const res = await engine.retrieve({ tenantId: TEN_A, query: "tenant isolation and provenance", topK: 3, strategy: "SIMILARITY" });
    assert.ok(res.length > 0);
    assert.ok(res.every((r) => r.provenance.model.startsWith("vector-cosine:")), "vector path provenance expected");
  });

  it("G2: engine falls back to lexical when embedQuery is absent (honest, NOT semantic)", async () => {
    const store = createInMemoryKnowledgeStore();
    const chunks = chunkDocument({ tenantId: TEN_A, documentId: "kr-g2", sourceId: "src-g2", text: TEXT });
    await store.putChunks(chunks);
    const engine = createRetrievalEngine({ store });
    const res = await engine.retrieve({ tenantId: TEN_A, query: "tenant isolation provenance", topK: 3, strategy: "METADATA" });
    assert.ok(res.length > 0, "lexical fallback still retrieves");
    assert.ok(res.every((r) => r.provenance.model === "lexical-token-overlap"), "lexical provenance honestly labeled");
  });

  it("G3: guarantees preserved on the vector path — dedup, per-doc cap, budget, tenant", async (t) => {
    if (!EMBED_AVAILABLE) { t.skip(`GATED-BLOCKED — ${DEFAULT_EMBEDDING_MODEL} not available`); return; }
    const store = createInMemoryKnowledgeStore();
    const provider = createOllamaEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
    // Build one doc with MANY chunks to exercise the per-document cap (3).
    const long = Array.from({ length: 12 }, (_, i) =>
      `Segment ${i} about deployment orchestration and rollback of services with health probes.`).join(" ");
    const chunks = chunkDocument({ tenantId: TEN_A, documentId: "kr-g3", sourceId: "src-g3", text: long });
    const embeddings = new Map();
    for (const ch of chunks) { const ev = await embedChunk(provider, ch); if (ev) embeddings.set(ch.chunkId, ev); }
    await store.putChunks(chunks, embeddings);

    const engine = createRetrievalEngine({
      store,
      embedQuery: async (text) => { const r = await provider.embed(text); return r.ok ? r.vector : null; },
    });
    const res = await engine.retrieve({ tenantId: TEN_A, query: "deployment rollback health probes", topK: 10, strategy: "SIMILARITY" });
    // Single document -> at most MAX_CHUNKS_PER_DOCUMENT (3) chunks returned.
    assert.ok(res.length <= RETRIEVAL_DOC_MAX, `per-doc cap violated: ${res.length}`);
    let chars = 0;
    for (const r of res) chars += r.chunk.content.length;
    assert.ok(chars <= DEFAULT_CONTEXT_BUDGET_CHARS, "budget respected");
    // Cross-tenant query returns nothing.
    const foreign = await engine.retrieve({ tenantId: TEN_B, query: "deployment rollback", topK: 5, strategy: "SIMILARITY" });
    assert.equal(foreign.length, 0, "cross-tenant retrieval impossible");
  });
});

// ============================================================================
// SECTION 5: PgKnowledgeStore honesty gate (durable roundtrip needs DATABASE_URL)
// ============================================================================
// The connection probe runs at module top-level (await is illegal inside the
// synchronous describe callback). When DATABASE_URL is absent the whole section
// is recorded BLOCKED and every check is skipped, never faked.
let PG_PLANE = null;
let PG_BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  PG_PLANE = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  PG_BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}); durable Pg roundtrip skipped, never faked.`;
  console.log(`\n  ⏸ F63-PG-STORE: ${PG_BLOCKED}\n`);
}
after(async () => { if (PG_PLANE) await PG_PLANE.shutdown().catch(() => {}); });
describe("F63 PgKnowledgeStore (durable, honesty-gated)", () => {
  function live(name, fn) {
    it(name, async (t) => { if (PG_BLOCKED) { t.skip(PG_BLOCKED); return; } await fn(t); });
  }

  it("P0: PgKnowledgeStore implements the KnowledgeStore port surface", () => {
    const proto = PgKnowledgeStore.prototype;
    for (const m of ["putSource", "putRecord", "putChunks", "findRecord", "findChunksByDocument", "findChunksByTenant", "searchByTokenOverlap", "searchByVector", "putObject", "findObjectsByTenant", "counts"]) {
      assert.equal(typeof proto[m], "function", `PgKnowledgeStore.${m} must exist`);
    }
  });

  live("P1: durable put -> find roundtrip preserves identity, hash, tenant, provenance", async () => {
    const SUFFIX = randomUUID().slice(0, 8);
    const tenantId = `f63pg-${SUFFIX}`;
    // F63R REAL-DB precondition: knowledge tables FK to tenants via the existing
    // DataStorePort authority (same as runs.ts / approvals.ts) — never a bypass.
    await PG_PLANE.store.ensureTenant(tenantId);
    const store = new PgKnowledgeStore(PG_PLANE.pool);
    const text = `Durable Pg roundtrip ${SUFFIX}: content must be read back identical after write.`;
    const source = { sourceId: `src-${SUFFIX}`, tenantId, kind: "DOCUMENT", version: "1", status: "ACTIVE" };
    const ing = await ingestKnowledgeDocument({ tenantId, source, text, version: "1", store });
    assert.equal(ing.ok, true);
    const rec = await store.findRecord(tenantId, ing.document.recordId);
    assert.ok(rec, "durable document row must exist");
    assert.equal(rec.recordId, ing.document.recordId);
    assert.equal(rec.contentHash, hashContent(text), "single hash authority preserved");
    assert.equal(rec.tenantId, tenantId);
    assert.equal(rec.provenance.validatorVersion, ing.document.provenance.validatorVersion);
    const chunks = await store.findChunksByDocument(tenantId, ing.document.recordId);
    assert.equal(chunks.length, ing.chunks.length, "all chunks durable");
    assert.deepEqual(chunks.map((c) => c.chunkId), [...ing.chunks].map((c) => c.chunkId).sort((a, b) => (a < b ? -1 : 1)));
  });

  live("P2: durable object metadata roundtrip", async () => {
    const SUFFIX = randomUUID().slice(0, 8);
    const tenantId = `f63obj-${SUFFIX}`;
    await PG_PLANE.store.ensureTenant(tenantId);
    const store = new PgKnowledgeStore(PG_PLANE.pool);
    const identity = { tenantId, sourceId: `src-${SUFFIX}`, bucket: "documents", objectKey: `k-${SUFFIX}.pdf`, contentHash: hashContent(`obj-${SUFFIX}`), mimeType: "application/pdf", sizeBytes: 123, version: "1", status: "ACTIVE" };
    // knowledge_objects.source_id FKs knowledge_sources: the source identity must
    // exist first (real FK revealed only against live PostgreSQL).
    await store.putSource({ sourceId: identity.sourceId, tenantId, kind: "DOCUMENT", version: "1", status: "ACTIVE" });
    await store.putObject({ objectRefId: objectRefIdFor(identity), ...identity });
    const list = await store.findObjectsByTenant(tenantId);
    assert.equal(list.length, 1);
    assert.equal(list[0].objectKey, identity.objectKey);
    assert.equal(list[0].sizeBytes, 123);
    // A different tenant cannot see it.
    assert.equal((await store.findObjectsByTenant(`other-${SUFFIX}`)).length, 0);
  });
});

// ============================================================================
// SECTION 6: End-to-end composition-root wiring (real HTTP route)
// ============================================================================
describe("F63 Composition-root wiring (HTTP e2e)", () => {
  const SECRET = `f63-wire-${randomUUID().slice(0, 8)}`;
  const PW = "correct horse battery staple";
  const TEN = `f63e2e-${randomUUID().slice(0, 8)}`;
  const SCOPES = ["knowledge:ingest", "project:read"];
  let svc = null;
  let knowledgeStore = null;
  const base = () => `http://127.0.0.1:${svc.port}`;

  async function token() {
    const res = await fetch(base() + "/api/auth/token", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantId: TEN, actorId: "actor", password: PW }),
    });
    return res.status === 200 ? (await res.json()).token : null;
  }
  async function post(path, payload, tk) {
    const res = await fetch(base() + path, {
      method: "POST", headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}) },
      body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  it("W0: ingest route -> cognitive/context route -> AVAILABLE knowledge seam", async (t) => {
    knowledgeStore = createInMemoryKnowledgeStore();
    svc = await startService(0, {
      auth: { secret: SECRET, users: [{ tenantId: TEN, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }] },
      knowledgeStore,
      ...(EMBED_AVAILABLE ? { embeddingEndpoint: EMBED_ENDPOINT } : {}),
    });
    try {
      const tk = await token();
      assert.ok(tk, "real bearer issued");

      // Ingest through the wired route (uses the composition-root selected store).
      const ing = await post("/api/knowledge/ingest", {
        sourceId: "src-e2e", version: "1",
        text: "The KelyOS planner produces structured plans and the Governor decides admission. Retrieval enriches the CognitiveContext with provenance.",
      }, tk);
      assert.equal(ing.status, 200, JSON.stringify(ing.body));
      assert.ok(["INGESTED", "EMBEDDING_BLOCKED"].includes(ing.body.status), `unexpected status: ${ing.body.status}`);

      // Cognitive context WITH a knowledge query -> seam becomes AVAILABLE.
      const ctx = await post("/api/cognitive/context", {
        request: "plan admission", knowledgeQuery: "planner Governor admission CognitiveContext", traceId: "trace-e2e",
      }, tk);
      assert.equal(ctx.status, 200, JSON.stringify(ctx.body));
      const knowledge = ctx.body.context.knowledge;
      assert.ok(knowledge, "knowledge seam present");
      assert.equal(knowledge.status, "AVAILABLE", "wired engine + hits -> AVAILABLE");
      // The immutable context deliberately does NOT inline the source array
      // (buildCognitiveContext keeps the context core byte-stable/secret-free);
      // the honest retrieval signal is the provenance ledger entry's chunk count.
      const kprov = (ctx.body.context.provenance || []).find((p) => p.field === "knowledge");
      assert.ok(kprov, "knowledge provenance entry present");
      assert.equal(kprov.kind, "FACT", "AVAILABLE knowledge is a FACT, not UNKNOWN");
      const nMatch = /^n=(\d+)/.exec(kprov.ref || "");
      assert.ok(nMatch && Number(nMatch[1]) > 0, `expected retrieved chunk count > 0, got ref: ${kprov.ref}`);
    } finally {
      if (svc) await new Promise((r) => svc.server.close(() => r()));
    }
  });

  it("W1: no knowledgeQuery -> seam stays NOT_AVAILABLE (backward compatible)", async (t) => {
    knowledgeStore = createInMemoryKnowledgeStore();
    svc = await startService(0, {
      auth: { secret: SECRET, users: [{ tenantId: TEN, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }] },
      knowledgeStore,
    });
    try {
      const tk = await token();
      const ctx = await post("/api/cognitive/context", { request: "hello", traceId: "trace-none" }, tk);
      assert.equal(ctx.status, 200, JSON.stringify(ctx.body));
      assert.equal(ctx.body.context.knowledge.status, "NOT_AVAILABLE");
    } finally {
      if (svc) await new Promise((r) => svc.server.close(() => r()));
    }
  });

  it("W2: engine wired but no matching content -> CONTRACT_ONLY", async (t) => {
    knowledgeStore = createInMemoryKnowledgeStore();
    svc = await startService(0, {
      auth: { secret: SECRET, users: [{ tenantId: TEN, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }] },
      knowledgeStore,
    });
    try {
      const tk = await token();
      const ctx = await post("/api/cognitive/context", {
        request: "x", knowledgeQuery: "zzzz nonexistent quuxxy zzyzx", traceId: "trace-empty",
      }, tk);
      assert.equal(ctx.status, 200, JSON.stringify(ctx.body));
      assert.equal(ctx.body.context.knowledge.status, "CONTRACT_ONLY", "engine present but zero hits -> CONTRACT_ONLY");
    } finally {
      if (svc) await new Promise((r) => svc.server.close(() => r()));
    }
  });
});

// ============================================================================
// SECTION 7: FOUNDATION-63 ARCHITECTURE GUARDS
// ============================================================================
// These guard the NEW durable surface. They are static source inspections: a
// violation is a build-time fact, independent of any running database.
describe("F63 Architecture Guards", () => {
  const PG_STORE = "services/api/src/knowledge-postgres-store.ts";
  const CONTRACTS = "packages/contracts/src/knowledge.ts";
  const f63KnowledgeFiles = [
    PG_STORE,
    "services/api/src/knowledge-store.ts",
    "services/api/src/knowledge-retrieval.ts",
    "services/api/src/knowledge-embedding.ts",
  ];

  it("63a: PgKnowledgeStore uses ONLY the injected pool seam (no raw pg, no env)", () => {
    const src = strip(read(PG_STORE));
    assert.ok(!/from\s+"pg"|from\s+'pg'|require\("pg"\)/.test(src), "must not import the pg driver directly (guard 14h)");
    assert.ok(!/process\.env/.test(src), "must not read process.env (composition root only)");
    assert.ok(!/DATABASE_URL/.test(src), "must not reference DATABASE_URL");
    assert.ok(/from\s+"@kelyos\/data"/.test(src), "must consume the pool via @kelyos/data");
    assert.ok(/withTenant/.test(src), "must run every op inside a tenant-scoped transaction");
  });

  it("63b: every durable table access binds tenant_id (cross-tenant impossible)", () => {
    const src = read(PG_STORE);
    // Each SELECT/INSERT/UPDATE that touches a knowledge_ table carries tenant_id.
    const tableRefs = (src.match(/knowledge_(sources|documents|chunks|objects)/g) || []).length;
    const tenantBindings = (src.match(/tenant_id/g) || []).length;
    assert.ok(tenantBindings >= tableRefs, `tenant_id bindings (${tenantBindings}) must cover table references (${tableRefs})`);
    // No knowledge_ query is allowed to omit a tenant predicate: assert none of
    // the SELECT...FROM knowledge_ lines lacks tenant_id on the same statement.
    for (const m of src.matchAll(/SELECT[^;]*?FROM\s+knowledge_\w+[^;]*?;/gi)) {
      assert.ok(/tenant_id\s*=/.test(m[0]), `unbound tenant read: ${m[0].slice(0, 60)}`);
    }
  });

  it("63c: the durable store never writes a binary payload (metadata only)", () => {
    const src = strip(read(PG_STORE));
    assert.ok(!/BYTEA|bytea|base64|Buffer\.from|\\x[0-9a-fA-F]/.test(src), "no binary column may be written to PostgreSQL");
  });

  it("63d: knowledge contracts are provider-free and IO-free (no Ollama coupling)", () => {
    const src = strip(read(CONTRACTS));
    assert.ok(!/fetch\s*\(|11434|ollama|Ollama|XMLHttpRequest|WebSocket|axios/.test(src), "no network/provider coupling in contracts");
    assert.ok(!/node:fs|node:net|from\s+"pg"|DATABASE_URL|process\.env/.test(src), "no fs/db/env in contracts");
  });

  it("63e: no fabricated vectors — embedding path never invents numbers", () => {
    // A real provider is the ONLY source of vector values; nothing here can emit
    // Math.random() (the fingerprint of a fake embedding) into a stored vector.
    for (const f of f63KnowledgeFiles) {
      assert.ok(!/Math\.random\(/.test(strip(read(f))), `${f}: no fabricated randomness`);
    }
    const emb = strip(read("services/api/src/knowledge-embedding.ts"));
    assert.ok(/return null/.test(emb), "resolveEmbeddingProvider fails closed to null when unavailable");
  });

  it("63f: F57 Memory and F62/F63 Knowledge planes are NOT merged", () => {
    const src = strip(read(PG_STORE));
    assert.ok(!/memory-vertical|projectMemoryForContext|\bmem_[0-9a-f]/.test(src), "knowledge store must not touch the memory vertical");
    assert.ok(!/CREATE TABLE\s+memory|FROM\s+memory_|FROM\s+runs\b/.test(src), "knowledge store must not read memory/run tables");
  });

  it("63g: no executor, Governor bypass, or new authority class", () => {
    for (const f of f63KnowledgeFiles) {
      const src = strip(read(f));
      assert.ok(!/\b(runTool|executeTool|ToolExecutor|runOrchestration|runAgent)\b/.test(src), `${f}: no executor symbol`);
      assert.ok(!/decideAdmission|ResourceGovernor|\.decide\(/.test(src), `${f}: no Governor bypass`);
      assert.ok(!/\bclass\s+\w*(Authority|Governor|Executor|Runtime|Registry)\b/.test(src), `${f}: no new authority class`);
    }
  });

  it("63h: composition root selects the durable store only when a DB is wired (no silent authority)", () => {
    const server = read("services/api/src/server.ts");
    assert.ok(/new PgKnowledgeStore\(/.test(server), "composition root must construct PgKnowledgeStore when pooled");
    assert.ok(/opts\.knowledgeStore\s*\?\?\s*\(resolved\.pool/.test(server) || /resolved\.pool[\s\S]{0,120}PgKnowledgeStore/.test(server),
      "PgKnowledgeStore is chosen only from the resolved pool (else in-memory)");
  });
});

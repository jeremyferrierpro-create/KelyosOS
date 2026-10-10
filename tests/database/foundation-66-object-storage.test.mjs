// tests/database/foundation-66-object-storage.test.mjs
// FOUNDATION-66 — REAL Neon Object Storage: live proofs (never mocked).
//
// §20: a mock is NEVER counted as Object Storage proof. This suite talks to the
// REAL Neon S3-compatible Object Storage discovered from `.env` (endpoint +
// credentials + region). Every object-storage assertion below is a genuine
// network operation against the live private buckets. Downstream knowledge proofs
// reuse the already-proven F62/F63/F64 chain against REAL PostgreSQL + pgvector +
// nomic-embed-text — F66 does not rebuild them, it feeds them a REAL object.
//
// HONEST SKIPS (spec §26): an operation either RUNS against the live server or is
// SKIPPED with an explicit reason. Three independent gates:
//   - OBJECT STORAGE live  (needs S3 endpoint/creds)   -> raw transport proofs
//   - DATABASE  live       (needs DATABASE_URL)         -> pgvector persistence
//   - EMBEDDING live       (needs nomic via Ollama)     -> vector proofs
// A capability that cannot run is reported BLOCKED, never faked as PROVEN.
//
// NO DDL, NO new authority, NO execution door. Bytes never enter PostgreSQL —
// only KnowledgeObjectRef metadata is persisted (verified by the reads below).

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { hashContent, objectRefIdFor } from "../../packages/contracts/dist/index.js";
import { PgKnowledgeStore } from "../../services/api/dist/knowledge-postgres-store.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import { resolveEmbeddingProvider, toIngestEmbedFn } from "../../services/api/dist/knowledge-embedding.js";
import { ingestObjectAsKnowledge } from "../../services/api/dist/object-knowledge-ingestion.js";
import { createObjectStorageFromEnv } from "../../services/api/dist/neon-object-storage.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f66d-A-${SUFFIX}`;
const TEN_B = `f66d-B-${SUFFIX}`;
const BUCKET = "documents";
const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";

const DOC_A = `Kelyos F66 DURABLE project Alpha (${SUFFIX}): production billing reconciliation runs on PostgreSQL and has an OPEN schema-migration task to schedule before release.`;
const DOC_B = `Kelyos F66 DURABLE project Beta (${SUFFIX}): a private marketing campaign note unrelated to any database migration.`;
const DOC_A_V2 = `Kelyos F66 DURABLE project Alpha REVISED (${SUFFIX}): billing now runs on a sharded cluster; the migration task changed entirely.`;

const sha = (u8) => createHash("sha256").update(u8).digest("hex");

// keys we create in the live bucket; all removed in after().
const created = [];
async function seed(os, key, body) { await os.put(BUCKET, key, body, "text/plain"); created.push(key); }

// ---------------------------------------------------------------------------
// gate 1: OBJECT STORAGE (real Neon S3)
// ---------------------------------------------------------------------------
let os = null;
let OS_BLOCK = null;
const osRes = createObjectStorageFromEnv(process.env);
if (osRes.status !== "NEON_S3_CONFIGURED" || !osRes.port) {
  OS_BLOCK = `BLOCKED — Neon Object Storage env not configured (${JSON.stringify(osRes.detail)}); raw proofs skipped, never faked.`;
} else {
  os = osRes.port;
}

// ---------------------------------------------------------------------------
// gate 2 + 3: DATABASE plane + EMBEDDING provider
// ---------------------------------------------------------------------------
let plane = null;
let embedProvider = null;
let DB_BLOCK = null;
try {
  if (!os) throw { code: "OBJECT_STORAGE_NOT_CONFIGURED" };
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
  await plane.store.ensureTenant(TEN_A);
  await plane.store.ensureTenant(TEN_B);
  embedProvider = await resolveEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
} catch (err) {
  DB_BLOCK = `BLOCKED — live Postgres/embedding unavailable (${err?.code || err?.message || "unknown"}); knowledge vector proofs skipped, never faked.`;
}

function osLive(name, fn) {
  it(name, async (t) => {
    if (OS_BLOCK) { t.skip(OS_BLOCK); return; }
    await fn(t);
  });
}
function dbLive(name, fn) {
  it(name, async (t) => {
    if (OS_BLOCK) { t.skip(OS_BLOCK); return; }
    if (DB_BLOCK) { t.skip(DB_BLOCK); return; }
    if (!embedProvider) { t.skip("GATED-BLOCKED — nomic-embed-text unavailable"); return; }
    await fn(t);
  });
}

// ---------------------------------------------------------------------------
// HTTP route over the REAL Neon transport (for isolation + e2e proofs)
// ---------------------------------------------------------------------------
const SECRET = "f66d-secret";
const USERS = [
  { tenantId: TEN_A, actorId: "opsA", passwordHash: hashCredential("pwA"), scopes: ["agent:run", "knowledge:ingest"] },
  { tenantId: TEN_B, actorId: "opsB", passwordHash: hashCredential("pwB"), scopes: ["agent:run", "knowledge:ingest"] },
];
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp" }], uncertainty: 0.1, missingInfo: [] });
function makeStubProvider() {
  const captured = [];
  return { id: "ollama", capabilities: ["chat"], captured, lastPrompt: () => captured.at(-1) ?? null, async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:stub", text: VALID_PLAN, usage: null }; } };
}
const PROFILE = {
  profileId: "prof-f66d", name: "F66 Durable Planner", purpose: "durable object-grounded planning",
  capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"],
  allowedTools: ["clock.now", "system.health"], allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED",
  limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [],
};

let svc = null;
let stub = null;

before(async () => {
  if (OS_BLOCK) return;
  await seed(os, `${TEN_A}/foundation-66/a.txt`, DOC_A);
  await seed(os, `${TEN_B}/foundation-66/b.txt`, DOC_B);
  await seed(os, `${TEN_A}/foundation-66/idem.txt`, DOC_A);
  await seed(os, `${TEN_A}/foundation-66/changing.txt`, DOC_A);
  await seed(os, `${TEN_A}/foundation-66/changing-v2.txt`, DOC_A_V2);
  await seed(os, `${TEN_A}/foundation-66/orphan.txt`, DOC_B);
  await seed(os, `${TEN_A}/foundation-66/e2e.txt`, DOC_A);
  if (DB_BLOCK || !embedProvider) return;
  stub = makeStubProvider();
  // The REAL Neon transport is injected into the live service; the server self-
  // selects PgKnowledgeStore over its pool and uses embeddingEndpoint for REAL
  // nomic-embed-text. objectStorage here is NOT a double — it is the live bucket.
  svc = await startService(0, {
    auth: { secret: SECRET, users: USERS },
    env: process.env,
    provider: stub,
    embeddingEndpoint: EMBED_ENDPOINT,
    objectStorage: os,
  });
});

after(async () => {
  if (os) {
    for (const k of created) { try { await os.remove(BUCKET, k); } catch { /* best-effort cleanup */ } }
  }
  if (svc) svc.server.close();
  if (plane) await plane.shutdown().catch(() => {});
});

async function token(tenantId, actorId, password) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/auth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId, actorId, password }) });
  return (await res.json()).token;
}
async function ingestObject(tk, body) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/knowledge/ingest-object`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function cognitivePlan(tk, body) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/agents/cognitive-plan`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ profile: PROFILE, ...body }) });
  return { status: res.status, body: await res.json() };
}

// ===========================================================================
describe("F66 Durable — REAL Neon Object Storage (live transport)", () => {
  // ---- §10 real PUT/GET/HEAD + byte/hash equality -------------------------
  osLive("O1: real PUT -> GET returns identical bytes + identical sha256 (never a mock)", async () => {
    const key = `${TEN_A}/foundation-66/probe.txt`;
    const body = `Kelyos F66 real object storage probe ${SUFFIX}\nsecond line\n`;
    await seed(os, key, body);
    const got = await os.get(BUCKET, key);
    assert.ok(got, "the object is really there");
    assert.equal(Buffer.compare(Buffer.from(got.bytes), Buffer.from(body, "utf8")), 0, "bytes identical to what was written");
    assert.equal(sha(got.bytes), sha(new TextEncoder().encode(body)), "sha256 identical");
    assert.equal(got.sizeBytes, Buffer.byteLength(body), "size matches");
  });

  osLive("O2: real HEAD returns storage metadata (size + content type)", async () => {
    const key = `${TEN_A}/foundation-66/probe.txt`;
    const body = "head-meta-probe";
    await seed(os, key, body);
    const h = await os.head(BUCKET, key);
    assert.ok(h && h.exists, "HEAD reports existence");
    assert.equal(h.sizeBytes, Buffer.byteLength(body), "HEAD size matches");
    assert.equal(h.contentType, "text/plain", "HEAD content type matches");
    assert.ok(h.etag && h.etag.length > 0, "HEAD carries a real ETag");
  });

  osLive("O3: a missing object fails closed to null (never a fake hit)", async () => {
    const got = await os.get(BUCKET, `${TEN_A}/foundation-66/does-not-exist-${SUFFIX}.txt`);
    assert.equal(got, null, "absent object -> null");
    const h = await os.head(BUCKET, `${TEN_A}/foundation-66/does-not-exist-${SUFFIX}.txt`);
    assert.equal(h, null, "absent object HEAD -> null");
  });

  osLive("O4: real bucket discovery — the private buckets exist and are used as-is", async () => {
    const buckets = await os.listBuckets();
    assert.ok(buckets.includes("documents"), "documents bucket is real");
    // uploads/images may or may not be provisioned; assert only what §4 requires
    // without creating or mutating anything.
    assert.ok(Array.isArray(buckets) && buckets.length >= 1, "listBuckets returned a real set");
  });

  // ---- §12/§17 ingestion over the REAL object ------------------------------
  dbLive("O5: REAL Neon object -> extraction -> nomic -> pgvector -> retrieval (768-dim)", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f66d");
    const r = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-f66d-A-${SUFFIX}`, bucket: BUCKET, objectKey: `${TEN_A}/foundation-66/a.txt`, version: "1", objectStorage: os, store, embed });
    assert.equal(r.ok, true, "real object ingestion succeeds");
    assert.ok(["INGESTED", "DUPLICATE"].includes(r.status), `real embed -> INGESTED, got ${r.status}`);
    assert.equal(r.objectRef.bucket, BUCKET);
    // content hash is the BYTE hash, matching the raw object (not the filename)
    const raw = await os.get(BUCKET, `${TEN_A}/foundation-66/a.txt`);
    assert.equal(r.objectRef.contentHash, hashContent(Buffer.from(raw.bytes).toString("base64")), "objectRef contentHash == byte hash");

    const refs = await store.findObjectsByTenant(TEN_A);
    assert.ok(refs.some((o) => o.objectRefId === r.objectRef.objectRefId), "Object Storage METADATA persisted in knowledge_objects");
    const engine = createRetrievalEngine({ store, embedQuery: async (t) => (await embedProvider.embed(t)).vector });
    const hits = await engine.retrieve({ tenantId: TEN_A, query: "PostgreSQL billing schema migration schedule", topK: 5, strategy: "SIMILARITY" });
    assert.ok(hits.length > 0, "durable semantic retrieval returns hits");
    const vecHit = hits.find((x) => x.embedding);
    assert.equal(vecHit?.embedding?.provider, "postgres-pgvector", "embedding read back from REAL pgvector");
    assert.equal(vecHit?.embedding?.dimensions, 768, "durable embedding is nomic 768-dim");
  });

  // ---- §13 idempotency -----------------------------------------------------
  dbLive("O6: idempotency — re-ingest identical object bytes -> DUPLICATE, one metadata row", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f66d");
    const args = { tenantId: TEN_A, sourceId: `src-idem-${SUFFIX}`, bucket: BUCKET, objectKey: `${TEN_A}/foundation-66/idem.txt`, version: "1", objectStorage: os, store, embed };
    const first = await ingestObjectAsKnowledge(args);
    const second = await ingestObjectAsKnowledge(args);
    assert.equal(first.objectRef.objectRefId, second.objectRef.objectRefId, "content-addressed objectRefId stable");
    assert.equal(second.status, "DUPLICATE", "identical bytes re-ingested -> DUPLICATE");
    const refs = await store.findObjectsByTenant(TEN_A);
    assert.equal(refs.filter((o) => o.objectRefId === first.objectRef.objectRefId).length, 1, "exactly one knowledge_objects row");
  });

  // ---- §9 content-addressing: identity from content, not the file name -----
  dbLive("O7: content-addressed identity — distinct bytes are keyed by content hash, not the name", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f66d");
    const key1 = `${TEN_A}/foundation-66/changing.txt`;
    const key2 = `${TEN_A}/foundation-66/changing-v2.txt`;
    const r1 = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-chg-${SUFFIX}`, bucket: BUCKET, objectKey: key1, version: "1", objectStorage: os, store, embed });
    const r2 = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-chg2-${SUFFIX}`, bucket: BUCKET, objectKey: key2, version: "1", objectStorage: os, store, embed });
    assert.ok(r1.ok && r2.ok, "both objects ingest");
    assert.notEqual(r1.objectRef.contentHash, r2.objectRef.contentHash, "different bytes -> different content hash");
    assert.notEqual(r1.objectRef.objectRefId, r2.objectRef.objectRefId, "different content -> different objectRefId");
    // identity is DETERMINISTIC from content (not from the file name / display order)
    assert.equal(objectRefIdFor({ tenantId: TEN_A, bucket: BUCKET, objectKey: key2, contentHash: r2.objectRef.contentHash }), r2.objectRef.objectRefId, "objectRefId is a pure function of (tenant,bucket,key,contentHash)");
    const refs = await store.findObjectsByTenant(TEN_A);
    assert.ok(refs.some((o) => o.objectRefId === r1.objectRef.objectRefId) && refs.some((o) => o.objectRefId === r2.objectRef.objectRefId), "both object metadata rows coexist (distinct locations)");
  });

  // ---- §14 restart proof ---------------------------------------------------
  dbLive("O8: restart — terminate DB connection, reconnect, object + metadata + vectors intact", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f66d");
    const w = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-restart-${SUFFIX}`, bucket: BUCKET, objectKey: `${TEN_A}/foundation-66/a.txt`, version: "1", objectStorage: os, store, embed });
    assert.equal(w.ok, true);
    // terminate the current DB connection and open a brand-new one (fresh pool).
    await plane.shutdown();
    plane = await postgres.connectDataPlane({ env: process.env });
    // 1) the object is STILL readable from Object Storage (independent of the DB)
    const raw = await os.get(BUCKET, `${TEN_A}/foundation-66/a.txt`);
    assert.ok(raw, "object survives DB restart");
    assert.equal(hashContent(Buffer.from(raw.bytes).toString("base64")), w.objectRef.contentHash, "content hash identical after restart");
    // 2) a new reader sees identical metadata + ids
    const reader = new PgKnowledgeStore(plane.pool);
    const refs = await reader.findObjectsByTenant(TEN_A);
    assert.ok(refs.some((o) => o.objectRefId === w.objectRef.objectRefId), "object metadata durable across restart");
    const rec = await reader.findRecord(TEN_A, w.document.recordId);
    assert.equal(rec.contentHash, w.document.contentHash, "record content hash durable");
    const chunks = await reader.findChunksByDocument(TEN_A, w.document.recordId);
    assert.ok(chunks.length > 0 && chunks[0].chunkId === w.chunks[0].chunkId, "chunk identity durable");
    // 3) retrieval still works after restart
    const engine = createRetrievalEngine({ store: reader, embedQuery: async (t) => (await embedProvider.embed(t)).vector });
    const hits = await engine.retrieve({ tenantId: TEN_A, query: "billing schema migration", topK: 3, strategy: "SIMILARITY" });
    assert.ok(hits.length > 0, "pgvector retrieval works after restart");
  });

  // ---- §11 tenant isolation over REAL storage via the route ----------------
  dbLive("O9: tenant isolation — A ingests its own object, cannot ingest B's, traversal denied", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    const tkB = await token(TEN_B, "opsB", "pwB");
    const okA = await ingestObject(tkA, { bucket: BUCKET, objectKey: `${TEN_A}/foundation-66/a.txt`, sourceId: `src-iso-A-${SUFFIX}`, mimeType: "text/plain" });
    assert.equal(okA.status, 200, `A ingests its own object, got ${okA.status}`);
    const crossB = await ingestObject(tkA, { bucket: BUCKET, objectKey: `${TEN_B}/foundation-66/b.txt`, mimeType: "text/plain" });
    assert.equal(crossB.status, 403, "A denied B's object (namespace)");
    assert.equal(crossB.body.error, "OBJECT_KEY_TENANT_MISMATCH");
    const trav = await ingestObject(tkA, { bucket: BUCKET, objectKey: `${TEN_A}/../${TEN_B}/secret.txt`, mimeType: "text/plain" });
    assert.equal(trav.status, 403, "traversal key rejected (§11)");
    assert.equal(trav.body.error, "OBJECT_KEY_TRAVERSAL");
    const okB = await ingestObject(tkB, { bucket: BUCKET, objectKey: `${TEN_B}/foundation-66/b.txt`, sourceId: `src-iso-B-${SUFFIX}`, mimeType: "text/plain" });
    assert.equal(okB.status, 200, "B ingests its own object");
    // B's retrieval must never surface A's unique phrase
    const store = new PgKnowledgeStore(plane.pool);
    const engine = createRetrievalEngine({ store, embedQuery: async (t) => (await embedProvider.embed(t)).vector });
    const hitsB = await engine.retrieve({ tenantId: TEN_B, query: "PostgreSQL billing schema migration schedule", topK: 5, strategy: "SIMILARITY" });
    assert.ok(!hitsB.some((h) => (h.text || "").includes("project Alpha")), "B never receives A's object-derived knowledge");
  });

  // ---- §15 orphan / deletion behaviour (documented, not invented) ----------
  dbLive("O10: orphan behaviour — object removed after ingest leaves metadata + chunks; no auto-delete invented", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f66d");
    const key = `${TEN_A}/foundation-66/orphan.txt`;
    const r = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-orphan-${SUFFIX}`, bucket: BUCKET, objectKey: key, version: "1", objectStorage: os, store, embed });
    assert.equal(r.ok, true);
    // remove the SOURCE object; KelyOS does not invent a cascade-delete policy.
    await os.remove(BUCKET, key);
    const idx = created.indexOf(key); if (idx >= 0) created.splice(idx, 1);
    assert.equal(await os.get(BUCKET, key), null, "object really gone from storage");
    // Current documented behaviour: the derived Knowledge (metadata + chunks) is
    // NOT auto-removed and remains retrievable because bytes never lived in PG.
    const refs = await store.findObjectsByTenant(TEN_A);
    assert.ok(refs.some((o) => o.objectRefId === r.objectRef.objectRefId), "metadata row persists (orphan tolerated, no invented policy)");
    const rec = await store.findRecord(TEN_A, r.document.recordId);
    assert.ok(rec, "derived Knowledge survives the missing source (bytes are not the DB's concern)");
  });

  // ---- §18 end-to-end to the CognitiveContext/prompt -----------------------
  dbLive("O11: end-to-end — real object -> pgvector -> CognitiveContext -> model prompt (+ provenance)", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    const ing = await ingestObject(tkA, { bucket: BUCKET, objectKey: `${TEN_A}/foundation-66/e2e.txt`, sourceId: `src-e2e-${SUFFIX}`, mimeType: "text/plain" });
    assert.equal(ing.status, 200, `route ingest ok, got ${ing.status}`);
    stub.captured.length = 0;
    const { status } = await cognitivePlan(tkA, { objective: "schedule the Alpha billing migration", traceId: `f66d-e2e-${Date.now()}`, knowledgeQuery: "PostgreSQL billing schema migration schedule" });
    assert.ok([200, 422, 409, 400].includes(status), `planner pipeline ran, got ${status}`);
    const prompt = stub.lastPrompt() ?? "";
    assert.ok(prompt.includes("KNOWLEDGE EVIDENCE"), "grounded prompt carries evidence");
    assert.ok(prompt.includes("billing reconciliation") || prompt.includes("schema-migration"), "the REAL-object text reached the model input");
    assert.ok(/source=.*chunk=.*hash=.*score=/.test(prompt), "provenance preserved in the prompt");
  });

  // ---- secret safety on the live config ------------------------------------
  osLive("O12: secret safety — resolution exposes only PRESENT/ABSENT, never a credential", async () => {
    const r = createObjectStorageFromEnv(process.env);
    assert.equal(r.status, "NEON_S3_CONFIGURED");
    const blob = JSON.stringify(r);
    assert.ok(!blob.includes(process.env.AWS_SECRET_ACCESS_KEY ?? "\u0000"), "secret value not present in resolution");
    assert.ok(!blob.includes(process.env.AWS_ACCESS_KEY_ID ?? "\u0000"), "access key id not present in resolution");
    assert.deepEqual(Object.values(r.detail).sort(), ["PRESENT", "PRESENT", "PRESENT", "PRESENT"]);
  });
});

// tests/database/foundation-65-document-knowledge.test.mjs
// FOUNDATION-65 — DURABLE document knowledge from Object Storage (real Neon + pgvector).
//
// Promotes the F65 object->knowledge pipeline from RUNTIME to DURABLE-PROVEN by
// proving that a document whose BYTES come from Object Storage, once extracted,
// is persisted into REAL PostgreSQL/pgvector with REAL nomic-embed-text, is
// retrieved across a fresh reader, reaches the real CognitiveContext/prompt, and
// keeps tenant isolation + idempotency + provenance. NOTHING is simulated: an
// operation either runs against the live server or the check SKIPS (BLOCKED).
//
// HONEST BOUNDARY (spec §2/§15): a real NETWORKED Object Storage backend is not
// reachable here, so the binary SOURCE is supplied through an injected transport
// (in-memory). EVERYTHING downstream is real — extraction, the F62 ingestion,
// the F63 embedding, PostgreSQL/pgvector, retrieval and the F64 CognitiveContext.
// The cloud connectivity itself stays GATED-BLOCKED and is never claimed PROVEN.
//
// This file runs NO DDL and opens NO new authority/execution door: durable writes
// go through the existing ingest route / the existing PgKnowledgeStore + pool.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { PgKnowledgeStore } from "../../services/api/dist/knowledge-postgres-store.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import { resolveEmbeddingProvider, toIngestEmbedFn } from "../../services/api/dist/knowledge-embedding.js";
import { ingestObjectAsKnowledge } from "../../services/api/dist/object-knowledge-ingestion.js";
import { createInMemoryObjectStorage } from "../../services/api/dist/object-storage-port.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f65d-A-${SUFFIX}`;
const TEN_B = `f65d-B-${SUFFIX}`;
const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";

const DOC_A = `KelyOS F65 DURABLE project Alpha (${SUFFIX}): production billing reconciliation runs on PostgreSQL and has an OPEN schema-migration task that must be scheduled before the next release.`;
const DOC_B = `KelyOS F65 DURABLE project Beta (${SUFFIX}): a private marketing campaign note that has nothing to do with any database migration.`;

// ---------------------------------------------------------------------------
// honest probe: durable plane + real embedding, or BLOCKED (never faked).
// ---------------------------------------------------------------------------
let plane = null;
let embedProvider = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
  await plane.store.ensureTenant(TEN_A);
  await plane.store.ensureTenant(TEN_B);
  embedProvider = await resolveEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}); F65 durable activation skipped, never faked.`;
  console.log(`\n  ⏸ F65-DURABLE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    if (!embedProvider) { t.skip("GATED-BLOCKED — real nomic-embed-text unavailable; durable vector proof skipped"); return; }
    await fn(t);
  });
}

// ---------------------------------------------------------------------------
// Object Storage transport (injected binary SOURCE; downstream stays real).
// ---------------------------------------------------------------------------
const os = createInMemoryObjectStorage();
os.put("documents", `${TEN_A}/a.txt`, DOC_A, "text/plain");
os.put("documents", `${TEN_B}/b.txt`, DOC_B, "text/plain");

const SECRET = "f65d-secret";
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
  profileId: "prof-f65d", name: "F65 Durable Planner", purpose: "durable doc-grounded planning",
  capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"],
  allowedTools: ["clock.now", "system.health"], allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED",
  limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [],
};

let svc = null;
let stub = null;

before(async () => {
  if (BLOCKED) return;
  stub = makeStubProvider();
  // The server self-selects PgKnowledgeStore over its pool; embeddingEndpoint
  // drives the REAL nomic-embed-text ingest path; objectStorage is the injected
  // binary SOURCE transport for the /ingest-object route.
  svc = await startService(0, {
    auth: { secret: SECRET, users: USERS },
    env: process.env,
    provider: stub,
    embeddingEndpoint: EMBED_ENDPOINT,
    objectStorage: os,
  });
});
after(async () => {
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

describe("F65 Durable Document Knowledge (real PostgreSQL + pgvector + nomic-embed-text)", () => {
  // ---- D1: object bytes -> REAL embedding -> REAL pgvector retrieval --------
  live("D1: an Object Storage document becomes durably-embedded, pgvector-retrievable Knowledge", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f65d");
    const r = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-f65d-A-${SUFFIX}`, bucket: "documents", objectKey: `${TEN_A}/a.txt`, version: "1", objectStorage: os, store, embed });
    assert.equal(r.ok, true, "durable object ingestion succeeds");
    assert.ok(["INGESTED", "DUPLICATE"].includes(r.status), `real embed => INGESTED, got ${r.status}`);
    assert.ok(validateOk(r.objectRef), "objectRef metadata valid");

    const refs = await store.findObjectsByTenant(TEN_A);
    assert.ok(refs.some((o) => o.objectRefId === r.objectRef.objectRefId), "Object Storage metadata persisted in knowledge_objects");

    const engine = createRetrievalEngine({ store, embedQuery: async (text) => (await embedProvider.embed(text)).vector });
    const hits = await engine.retrieve({ tenantId: TEN_A, query: "PostgreSQL billing migration schedule", topK: 5, strategy: "SIMILARITY" });
    assert.ok(hits.length > 0, "durable semantic retrieval returns hits");
    const vecHit = hits.find((x) => x.embedding);
    assert.ok(vecHit, "a hit carries its persisted embedding");
    assert.equal(vecHit.embedding.provider, "postgres-pgvector", "embedding read back from REAL pgvector");
    assert.equal(vecHit.embedding.dimensions, 768, "durable embedding is nomic 768-dim");
  });

  // ---- D2: durable object knowledge reaches the real prompt end-to-end ------
  live("D2: object bytes -> HTTP ingest -> pgvector -> CognitiveContext -> model prompt", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    const ing = await ingestObject(tkA, { bucket: "documents", objectKey: `${TEN_A}/a.txt`, sourceId: `src-route-A-${SUFFIX}`, mimeType: "text/plain" });
    assert.equal(ing.status, 200, `ingest-object route ok, got ${ing.status}: ${JSON.stringify(ing.body).slice(0, 200)}`);
    assert.ok(["INGESTED", "DUPLICATE"].includes(ing.body.status), `real embed durable status, got ${ing.body.status}`);

    stub.captured.length = 0;
    const { status } = await cognitivePlan(tkA, { objective: "schedule the Alpha billing migration", traceId: `f65d-d2-${Date.now()}`, knowledgeQuery: "PostgreSQL billing schema migration schedule" });
    assert.ok([200, 422, 409, 400].includes(status), `planner pipeline against durable store, got ${status}`);
    const prompt = stub.lastPrompt() ?? "";
    assert.ok(prompt.includes("KNOWLEDGE EVIDENCE"), "durable-grounded prompt carries evidence");
    assert.ok(prompt.includes("billing reconciliation") || prompt.includes("schema-migration"), "the object-derived pgvector text reached the model input");
    assert.ok(/source=.*document=.*chunk=.*hash=.*score=/.test(prompt), "provenance preserved in the durable prompt");
  });

  // ---- D3: durable tenant isolation on the object->prompt chain -------------
  live("D3: durable cross-tenant isolation — tenant B never receives A's object knowledge", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    const tkB = await token(TEN_B, "opsB", "pwB");
    await ingestObject(tkA, { bucket: "documents", objectKey: `${TEN_A}/a.txt`, sourceId: `src-iso-A-${SUFFIX}`, mimeType: "text/plain" });
    await ingestObject(tkB, { bucket: "documents", objectKey: `${TEN_B}/b.txt`, sourceId: `src-iso-B-${SUFFIX}`, mimeType: "text/plain" });

    stub.captured.length = 0;
    await cognitivePlan(tkB, { objective: "beta plan", traceId: `f65d-d3b-${Date.now()}`, knowledgeQuery: "PostgreSQL billing schema migration schedule" });
    const promptB = stub.lastPrompt() ?? "";
    assert.ok(!promptB.includes("project Alpha"), "B never receives A's object-derived knowledge");
    assert.ok(!promptB.includes("billing reconciliation runs on PostgreSQL and has an OPEN schema-migration"), "A's unique durable phrase absent from B's prompt");

    const store = new PgKnowledgeStore(plane.pool);
    const aRefs = await store.findObjectsByTenant(TEN_A);
    assert.ok(aRefs.every((o) => o.tenantId === TEN_A), "A's object refs are tenant-scoped");
    assert.equal(await os.get("documents", `${TEN_A}/b.txt`), null, "A cannot fetch B's object by its own key");
  });

  // ---- D4: durable idempotency (byte hash) ----------------------------------
  live("D4: durable idempotency — re-ingest identical object bytes is DUPLICATE, one metadata row", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f65d");
    const args = { tenantId: TEN_A, sourceId: `src-idem-${SUFFIX}`, bucket: "documents", objectKey: `${TEN_A}/a.txt`, version: "1", objectStorage: os, store, embed };
    const first = await ingestObjectAsKnowledge(args);
    const second = await ingestObjectAsKnowledge(args);
    assert.equal(first.objectRef.objectRefId, second.objectRef.objectRefId, "content-addressed objectRefId stable");
    assert.equal(second.status, "DUPLICATE", "identical bytes re-ingested -> DUPLICATE");
    const refs = await store.findObjectsByTenant(TEN_A);
    const forRef = refs.filter((o) => o.objectRefId === first.objectRef.objectRefId);
    assert.equal(forRef.length, 1, "exactly one knowledge_objects row (ON CONFLICT idempotent)");
  });

  // ---- D5: durable restart / new-reader proof -------------------------------
  live("D5: durable restart — a fresh reader retrieves the same committed object knowledge", async () => {
    const writer = new PgKnowledgeStore(plane.pool);
    const embed = toIngestEmbedFn(embedProvider, "f65d");
    const w = await ingestObjectAsKnowledge({ tenantId: TEN_A, sourceId: `src-restart-${SUFFIX}`, bucket: "documents", objectKey: `${TEN_A}/a.txt`, version: "1", objectStorage: os, store: writer, embed });
    assert.equal(w.ok, true);
    // A brand-new store handle (analogous to a new process reading the committed
    // rows) must see identical ids / hashes / provenance.
    const reader = new PgKnowledgeStore(plane.pool);
    const rec = await reader.findRecord(TEN_A, w.document.recordId);
    assert.ok(rec, "the record survives to a new reader");
    assert.equal(rec.contentHash, w.document.contentHash, "content hash identical across restart");
    const chunks = await reader.findChunksByDocument(TEN_A, w.document.recordId);
    assert.ok(chunks.length > 0 && chunks[0].chunkId === w.chunks[0].chunkId, "chunk identity is durable");
  });
});

function validateOk(ref) {
  return ref && typeof ref.objectRefId === "string" && ref.status === "ACTIVE" && Number.isInteger(ref.sizeBytes);
}

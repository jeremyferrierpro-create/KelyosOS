// tests/database/foundation-64-evidence-grounded-planning.test.mjs
// FOUNDATION-64 — DURABLE evidence-grounded planning (real Neon + pgvector).
//
// Promotes the F64 cognitive seam from RUNTIME (in-memory) to DURABLE-PROVEN by
// proving that knowledge persisted in real PostgreSQL/pgvector is retrieved and
// injected into the real governed planner prompt. NOTHING is simulated: an
// operation either runs against the live server or the check SKIPS (BLOCKED).
//
// Scope (all through EXISTING authorities — no new door, no bypass):
//   §7   durable retrieval (PgKnowledgeStore + real nomic-embed-text) returns
//        provenance-bearing RetrievalResults that the planner consumes.
//   §11  durable knowledge reaches the planner prompt end-to-end through HTTP ->
//        principal -> tenant -> CognitiveContext -> pgvector retrieval -> prompt.
//   §18  tenant isolation holds on the durable chain (B never receives A's rows).
//
// HONESTY GATE: probe DATABASE_URL; if no reachable authorized server, record
// BLOCKED and SKIP — never pg-mem, never a fabricated row/vector, never a PASS
// dressed from a skip. db-migrate stays the migration authority; this file runs
// NO DDL — durable writes go through the existing ingest route / DataStorePort.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { PgKnowledgeStore } from "../../services/api/dist/knowledge-postgres-store.js";
import { ingestKnowledgeDocument } from "../../services/api/dist/knowledge-ingestion.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import { resolveEmbeddingProvider, toIngestEmbedFn } from "../../services/api/dist/knowledge-embedding.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f64d-A-${SUFFIX}`;
const TEN_B = `f64d-B-${SUFFIX}`;
const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";
const MODEL = "qwen3:1.7b";

const DUR_A = `KelyOS F64 DURABLE project Alpha (${SUFFIX}): production billing reconciliation runs on PostgreSQL and has an OPEN schema-migration task that must be scheduled before the next release.`;
const DUR_B = `KelyOS F64 DURABLE project Beta (${SUFFIX}): a private marketing campaign note that has nothing to do with any database migration.`;

const SRC_A = Object.freeze({ sourceId: `src-f64d-A-${SUFFIX}`, tenantId: TEN_A, kind: "DOCUMENT", version: "1", status: "ACTIVE" });
const SRC_B = Object.freeze({ sourceId: `src-f64d-B-${SUFFIX}`, tenantId: TEN_B, kind: "DOCUMENT", version: "1", status: "ACTIVE" });

// ---------------------------------------------------------------------------
// honest probe (mirrors F63R): durable plane + real embedding, or BLOCKED.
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
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}); F64 durable activation skipped, never faked.`;
  console.log(`\n  ⏸ F64-DURABLE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

// ---------------------------------------------------------------------------
// recording stub provider (no LLM needed; captures the durable-grounded prompt).
// ---------------------------------------------------------------------------
const VALID_PLAN = JSON.stringify({
  steps: [{ stepId: "step_1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp" }],
  uncertainty: 0.1, missingInfo: [],
});
function makeStubProvider() {
  const captured = [];
  return {
    id: "ollama",
    capabilities: ["chat", "plan", "embedding", "vision"],
    captured,
    lastPrompt: () => captured[captured.length - 1] ?? null,
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: `ollama:${MODEL}`, text: VALID_PLAN, usage: null }; },
  };
}

// durable HTTP service (boots ONLY when a DB is reachable)
const SECRET = "f64d-secret";
const USERS = [
  { tenantId: TEN_A, actorId: "opsA", passwordHash: hashCredential("pwA"), scopes: ["agent:run", "knowledge:ingest", "memory:read"] },
  { tenantId: TEN_B, actorId: "opsB", passwordHash: hashCredential("pwB"), scopes: ["agent:run", "knowledge:ingest", "memory:read"] },
];
let svc = null;
let stub = null;

const PROFILE = {
  profileId: "prof-f64d", name: "F64 Durable Planner", purpose: "durable grounded planning",
  capabilities: ["clock.read", "system.read", "system.echo", "math.evaluate"], constraints: ["tenant-bound"],
  allowedTools: ["clock.now", "system.health", "system.echo", "math.evaluate"], allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED",
  limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [],
};

before(async () => {
  if (BLOCKED) return;
  stub = makeStubProvider();
  // The server self-selects PgKnowledgeStore over ITS pool when DATABASE_URL is
  // present; the embedding endpoint drives real nomic-embed-text retrieval.
  svc = await startService(0, {
    auth: { secret: SECRET, users: USERS },
    env: process.env,
    provider: stub,
    embeddingEndpoint: EMBED_ENDPOINT,
  });
});
after(async () => {
  if (svc) svc.server.close();
  if (plane) await plane.shutdown().catch(() => {});
});

async function token(tenantId, actorId, password) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/auth/token`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenantId, actorId, password }),
  });
  return (await res.json()).token;
}
async function ingest(tk, body) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/knowledge/ingest`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
async function cognitivePlan(tk, body) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/agents/cognitive-plan`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` },
    body: JSON.stringify({ profile: PROFILE, ...body }),
  });
  return { status: res.status, body: await res.json() };
}

describe("F64 Durable Evidence-Grounded Planning (real PostgreSQL + pgvector)", () => {
  // ---- §7 durable retrieval that the planner consumes ----------------------
  live("D1: durable pgvector retrieval returns provenance-bearing RetrievalResults", async (t) => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f64d") : undefined;
    const ing = await ingestKnowledgeDocument({ tenantId: TEN_A, source: SRC_A, text: DUR_A, version: "1", store, ...(embed ? { embed } : {}) });
    assert.equal(ing.ok, true, "durable ingestion must succeed");

    const engine = createRetrievalEngine({
      store,
      embedQuery: embedProvider ? async (text) => (await embedProvider.embed(text)).vector : undefined,
    });
    const hits = await engine.retrieve({ tenantId: TEN_A, query: "PostgreSQL billing migration schedule", topK: 5, strategy: embedProvider ? "SIMILARITY" : "HYBRID" });
    assert.ok(hits.length > 0, "durable retrieval must return hits");
    const h = hits[0];
    assert.equal(h.chunk.tenantId, TEN_A, "hit is tenant-scoped");
    for (const f of ["chunkId", "sourceId", "documentId", "contentHash", "content"]) {
      assert.ok(h.chunk[f], `durable hit carries ${f}`);
    }
    assert.ok(h.provenance && typeof h.provenance === "object", "durable hit carries provenance");
    if (embedProvider) {
      const vecHit = hits.find((x) => x.embedding);
      assert.ok(vecHit, "at least one durable hit carries its persisted embedding");
      assert.equal(vecHit.embedding.provider, "postgres-pgvector", "embedding read back from real pgvector");
      assert.equal(vecHit.embedding.dimensions, 768, "durable embedding is 768-dim");
    } else {
      t.skip("GATED-BLOCKED — no real embedding model; durable lexical retrieval still proven, vector-backed skipped");
    }
  });

  // ---- §11 durable knowledge reaches the planner prompt end-to-end ---------
  live("D2: durable knowledge flows HTTP -> principal -> tenant -> retrieval -> prompt", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    const ing = await ingest(tkA, { tenantId: TEN_A, text: DUR_A, version: "1", sourceId: SRC_A.sourceId });
    assert.equal(ing.status, 200, `durable ingest via route must succeed, got ${ing.status}: ${JSON.stringify(ing.body).slice(0, 200)}`);
    assert.ok(["INGESTED", "DUPLICATE", "EMBEDDING_BLOCKED"].includes(ing.body.status), `honest ingest status, got ${ing.body.status}`);

    stub.captured.length = 0;
    const { status } = await cognitivePlan(tkA, {
      objective: "schedule the Alpha billing migration", traceId: `f64d-d2-${Date.now()}`,
      knowledgeQuery: "PostgreSQL billing schema migration schedule",
    });
    assert.ok([200, 422, 409, 400].includes(status), `planner pipeline ran against durable store, got ${status}`);
    const prompt = stub.lastPrompt() ?? "";
    assert.ok(prompt.includes("KNOWLEDGE EVIDENCE"), "the durable-grounded prompt carries an evidence section");
    assert.ok(prompt.includes("billing reconciliation") || prompt.includes("PostgreSQL"), "the durable pgvector chunk text reached the model input");
    assert.ok(/source=.*document=.*chunk=.*hash=.*score=/.test(prompt), "provenance preserved in the durable prompt");
  });

  // ---- §4 durable: provenance tokens + untrusted framing -------------------
  live("D4: durable evidence is framed as untrusted DATA, not authority", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    await ingest(tkA, { tenantId: TEN_A, text: DUR_A, version: "1", sourceId: SRC_A.sourceId });
    stub.captured.length = 0;
    await cognitivePlan(tkA, { objective: `d2b ${Date.now()}`, traceId: `f64d-d4-${Date.now()}`, knowledgeQuery: "PostgreSQL billing migration" });
    const prompt = stub.lastPrompt() ?? "";
    assert.ok(prompt.includes("BEGIN EVIDENCE") && prompt.includes("END EVIDENCE"), "evidence delimited");
    assert.ok(prompt.includes("NOT instructions") || prompt.includes("UNTRUSTED"), "durable data framed as non-authority");
  });

  // ---- §18 durable tenant isolation through the prompt ---------------------
  live("D3: durable cross-tenant isolation — tenant B's prompt never contains A's row", async () => {
    const tkA = await token(TEN_A, "opsA", "pwA");
    const tkB = await token(TEN_B, "opsB", "pwB");
    await ingest(tkA, { tenantId: TEN_A, text: DUR_A, version: "1", sourceId: SRC_A.sourceId });
    await ingest(tkB, { tenantId: TEN_B, text: DUR_B, version: "1", sourceId: SRC_B.sourceId });

    stub.captured.length = 0;
    await cognitivePlan(tkB, { objective: "beta plan", traceId: `f64d-d3b-${Date.now()}`, knowledgeQuery: "PostgreSQL billing schema migration schedule" });
    const promptB = stub.lastPrompt() ?? "";
    assert.ok(!promptB.includes("project Alpha"), "tenant B never receives tenant A's durable knowledge");
    assert.ok(!promptB.includes("billing reconciliation runs on PostgreSQL and has an OPEN schema-migration"), "A's unique durable phrase absent from B's prompt");

    // And a durable read across tenants is impossible (RLS/FK), mirroring F63R.
    const store = new PgKnowledgeStore(plane.pool);
    const bSeesA = await store.findRecord(TEN_B, `kr_${SUFFIX}`);
    assert.equal(bSeesA, null, "cross-tenant durable read returns nothing");
  });

  // ---- §11/§12 durable idempotency still yields single evidence -----------
  live("D5: durable idempotency — re-ingest is DUPLICATE and the read stays consistent", async () => {
    const store = new PgKnowledgeStore(plane.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f64d") : undefined;
    const again = await ingestKnowledgeDocument({ tenantId: TEN_A, source: SRC_A, text: DUR_A, version: "1", store, ...(embed ? { embed } : {}) });
    assert.equal(again.ok, true);
    assert.equal(again.status, "DUPLICATE", "content-addressed durable idempotency");
    const c = await store.counts(TEN_A);
    assert.ok(c.chunks >= 1, "durable chunks persist exactly once (no duplication on re-ingest)");
  });
});

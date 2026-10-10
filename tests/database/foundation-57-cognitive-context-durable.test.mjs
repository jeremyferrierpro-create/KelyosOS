// tests/database/foundation-57-cognitive-context-durable.test.mjs
// FOUNDATION-57 — COGNITIVE CONTEXT DURABLE OVER REAL POSTGRESQL.
//
// FOUNDATION-56 proved the Cognitive Context READ MODEL on the in-memory
// DataStorePort backend. The genuine gap F57 closes is proving the SAME read
// model is DURABLE: booting the real API service with an injected PgDataStore,
// resolving an authenticated request into a CognitiveContext from LIVE SQL rows,
// and — the crux — reconstructing an IDENTICAL contextHash after a full BACKEND
// RESTART (new pool, new process object), which proves the context is derived
// from PostgreSQL, never from a process heap.
//
// This is NOT a mock and NOT a fixture bypass: the CLIENT / PROJECT / DOCUMENT
// are created through the existing governed verticals, persisted through the
// single tenant-gated DataStorePort, and re-read from live SQL. Nothing above
// the port changes — the assembler consumes the SAME authorities (vertical read
// projections + operator.discover). NO new authority, NO new execution door.
//
// HONESTY GATE (identical discipline to DATABASE-REAL / STATE-06-LIVE): probe
// DATABASE_URL; if no reachable authorized server is configured, record BLOCKED
// and SKIP every check. No pg-mem, no simulated server, no memory-substitute PASS.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { validateCognitiveContext } from "../../packages/contracts/dist/index.js";
import { buildPdf } from "../fixtures/f19-fixtures.mjs";

const SUFFIX = randomUUID().slice(0, 8);
const SECRET = process.env.KELYOS_AUTH_SECRET || `f57-cognitive-durable-${SUFFIX}`;
const PW = "correct horse battery staple";
const TEN_A = `f57-A-${SUFFIX}`;
const TEN_B = `f57-B-${SUFFIX}`;
const SCOPES = ["crm:write", "crm:read", "document:write", "document:read", "project:read"];
const USERS = [TEN_A, TEN_B].map((tenantId) => ({ tenantId, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }));

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };
// per-run salt keeps the content-addressed documentId unique against the shared,
// persistent PostgreSQL (same bytes => same run_id => runs PK conflict otherwise).
const pdfB64 = (label) => buildPdf({ pages: [{ blocks: [[`${label} #${SUFFIX}`]] }], info: { Title: label } }).toString("base64");

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable Cognitive Context proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F57-COGNITIVE-DURABLE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => {
  const svc = await startService(0, {
    store: dataPlane.store,
    backend: "postgres",
    shutdown: dataPlane.shutdown,
    auth: { secret: SECRET, users: USERS },
  });
  return { ...svc, base: `http://127.0.0.1:${svc.port}` };
};
const closeService = (svc) => new Promise((r) => svc.server.close(() => r()));

async function post(svc, path, payload, tk) {
  const res = await fetch(svc.base + path, {
    method: "POST",
    headers: { ...jsonHdr, ...(tk ? bearer(tk) : {}) },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function token(svc, tenantId) {
  const r = await post(svc, "/api/auth/token", { tenantId, actorId: "actor", password: PW });
  return r.status === 200 ? r.body.token : null;
}

/** Drives a real CRM lead through the governed pipeline to a CLIENT on the live
 *  PG-backed service; returns the content-addressed client id. No bypass. */
async function promoteClient(svc, tk, company, email) {
  const created = await post(svc, "/api/crm/leads", { company, email, source: "demo" }, tk);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const leadId = created.body.view.leadId;
  await post(svc, `/api/crm/leads/${leadId}/advance`, { stage: "QUALIFIED", owner: "alice" }, tk);
  await post(svc, `/api/crm/leads/${leadId}/advance`, { stage: "OPPORTUNITY", value: 12000, currency: "eur" }, tk);
  const conv = await post(svc, `/api/crm/leads/${leadId}/convert`, { decision: "APPROVED" }, tk);
  assert.equal(conv.status, 200, JSON.stringify(conv.body));
  return leadId;
}

const ASSEMBLED_AT = "2026-01-01T00:00:00.000Z";
const TRACE = "trace-f57-durable";
const REQ_TEXT = "Prépare le projet du site de Studio X";

describe("FOUNDATION-57 — CognitiveContext durable over real PostgreSQL (edge ON)", () => {
  live("D1 — resolves the context from LIVE SQL with FACT provenance + a valid hash", async () => {
    const svc = await openService(plane);
    try {
      const tk = await token(svc, TEN_A);
      assert.ok(tk, "real bearer issued");
      const clientId = await promoteClient(svc, tk, `Studio X ${SUFFIX}`, `hello+${SUFFIX}@studiox.io`);
      const proj = await post(svc, "/api/projects", { tenantId: TEN_A, actorId: "actor", requirement: "Refonte du site vitrine", clientId });
      assert.equal(proj.status, 201, JSON.stringify(proj.body));
      const projectId = proj.body.view.projectId;
      const doc = await post(svc, "/api/documents", { pdfBase64: pdfB64("charte-studiox") }, tk);
      assert.equal(doc.status, 201, JSON.stringify(doc.body));
      const documentId = doc.body.view.documentId;

      const r = await post(svc, "/api/cognitive/context", { request: REQ_TEXT, refs: { clientId, projectId, documentId }, traceId: TRACE, assembledAt: ASSEMBLED_AT }, tk);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const ctx = r.body.context;

      // authenticated identity drives tenant + scopes (never the body).
      assert.equal(ctx.tenantId, TEN_A);
      assert.equal(ctx.principal.actorId, "actor");
      // client/project/document resolved from durable governed records (FACT).
      assert.equal(ctx.client.clientId, clientId);
      assert.equal(ctx.provenance.find((p) => p.field === "client").kind, "FACT");
      assert.equal(ctx.project.projectId, projectId);
      assert.ok(ctx.documents.some((d) => d.documentId === documentId), "durable document present in the context");
      // honest seams + LLM-free + tenant-bound constraints hold on the PG backend too.
      // FOUNDATION-57: on the DURABLE (PostgreSQL) backend the memory seam is now
      // genuinely AVAILABLE (a real, tenant-gated memory plane exists). This context
      // writes no memory, so its durable set is empty but the layer is live. Knowledge
      // (RAG) stays honestly NOT_AVAILABLE.
      assert.equal(ctx.memory.status, "AVAILABLE");
      assert.ok(Array.isArray(ctx.memory.records), "AVAILABLE memory carries a records array");
      assert.match(ctx.memory.hash, /^[0-9a-f]{64}$/, "AVAILABLE memory carries a deterministic aggregate hash");
      assert.equal(ctx.knowledge.status, "NOT_AVAILABLE");
      assert.equal(ctx.constraints.noLlmUsed, true);
      assert.equal(ctx.constraints.tenantBound, true);
      // hash present and validator-verified.
      assert.match(ctx.contextHash, /^[0-9a-f]{64}$/);
      assert.equal(validateCognitiveContext(ctx).ok, true, "context passes the fail-closed validator");
    } finally {
      await closeService(svc);
    }
  });

  live("D2 — RESTART reconstructs an IDENTICAL contextHash purely from PostgreSQL", async () => {
    // 1. build on plane/svc1, then tear the whole connection down.
    const svc1 = await openService(plane);
    let clientId, projectId, documentId, hash1;
    try {
      const tk = await token(svc1, TEN_A);
      clientId = await promoteClient(svc1, tk, `Restart Studio ${SUFFIX}`, `restart+${SUFFIX}@studiox.io`);
      const proj = await post(svc1, "/api/projects", { tenantId: TEN_A, actorId: "actor", requirement: "Refonte", clientId });
      projectId = proj.body.view.projectId;
      const doc = await post(svc1, "/api/documents", { pdfBase64: pdfB64("restart-doc") }, tk);
      documentId = doc.body.view.documentId;
      const r = await post(svc1, "/api/cognitive/context", { request: REQ_TEXT, refs: { clientId, projectId, documentId }, traceId: TRACE, assembledAt: ASSEMBLED_AT }, tk);
      hash1 = r.body.context.contextHash;
      assert.match(hash1, /^[0-9a-f]{64}$/);
    } finally {
      await closeService(svc1);
      await plane.shutdown(); // no heap state may leak into the restart
    }

    // 2. a FRESH pool + a FRESH service (simulated backend restart) resolve the SAME
    //    context from durable SQL — proving the context is derived from PostgreSQL.
    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      const tk = await token(svc2, TEN_A);
      const r2 = await post(svc2, "/api/cognitive/context", { request: REQ_TEXT, refs: { clientId, projectId, documentId }, traceId: TRACE, assembledAt: ASSEMBLED_AT }, tk);
      assert.equal(r2.status, 200, JSON.stringify(r2.body));
      assert.equal(r2.body.context.contextHash, hash1, "identical contextHash reconstructed after restart (durable, deterministic)");
      // the governed rows physically back the reconstructed context.
      const row = await plane2.pool.query("SELECT tenant_id FROM runs WHERE run_id = $1 AND tenant_id = $2", [documentId, TEN_A]);
      assert.equal(row.rowCount, 1, "the document run is physically durable in PostgreSQL");
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env }); // reopen for after-hook / later tests
    }
  });

  live("D3 — determinism: two identical authenticated requests yield the same context", async () => {
    const svc = await openService(plane);
    try {
      const tk = await token(svc, TEN_A);
      const clientId = await promoteClient(svc, tk, `Det Studio ${SUFFIX}`, `det+${SUFFIX}@studiox.io`);
      const body = { request: "Prépare le projet", refs: { clientId }, traceId: "trace-det", assembledAt: ASSEMBLED_AT };
      const a = await post(svc, "/api/cognitive/context", body, tk);
      const b = await post(svc, "/api/cognitive/context", body, tk);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.equal(a.body.context.contextHash, b.body.context.contextHash, "same inputs -> same contextHash");
      assert.deepEqual(a.body.context, b.body.context);
    } finally {
      await closeService(svc);
    }
  });

  live("D4 — tenant isolation over PG: B referencing A's client resolves UNKNOWN (no leak)", async () => {
    const svc = await openService(plane);
    try {
      const tkA = await token(svc, TEN_A);
      const clientId = await promoteClient(svc, tkA, `Iso Studio ${SUFFIX}`, `iso+${SUFFIX}@studiox.io`);
      const tkB = await token(svc, TEN_B);
      const r = await post(svc, "/api/cognitive/context", { request: "X", refs: { clientId }, traceId: "trace-iso", assembledAt: ASSEMBLED_AT }, tkB);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const ctx = r.body.context;
      assert.equal(ctx.tenantId, TEN_B);
      assert.equal(ctx.client, null, "A's client is not resolvable under B's tenant gate");
      assert.equal(ctx.domainContext.clientsTotal, 0, "B sees none of A's clients");
      assert.equal(ctx.provenance.find((p) => p.field === "client").kind, "UNKNOWN");
    } finally {
      await closeService(svc);
    }
  });

  live("D5 — auth/tenant fail-closed over PG (no bearer => 401; tenant spoof => 403)", async () => {
    const svc = await openService(plane);
    try {
      const noAuth = await post(svc, "/api/cognitive/context", { request: "x" }, null);
      assert.equal(noAuth.status, 401);
      assert.equal(noAuth.body.error, "AUTH_REQUIRED");

      const tkA = await token(svc, TEN_A);
      const spoof = await post(svc, "/api/cognitive/context", { tenantId: TEN_B, request: "x" }, tkA);
      assert.equal(spoof.status, 403);
      assert.equal(spoof.body.error, "TENANT_MISMATCH");
    } finally {
      await closeService(svc);
    }
  });
});

after(async () => {
  if (plane?.shutdown) {
    try { await plane.shutdown(); } catch { /* already closed */ }
  }
});

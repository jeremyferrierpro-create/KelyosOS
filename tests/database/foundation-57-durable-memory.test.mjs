// tests/database/foundation-57-durable-memory.test.mjs
// FOUNDATION-57 — DURABLE MEMORY SURVIVAL + RE-INJECTION over REAL POSTGRESQL.
//
// §13 THE CENTRAL DURABILITY PROOF (M8) and §14 memory re-injection (M9). A memory
// is written through the governed memory vertical over a LIVE PgDataStore, the whole
// backend connection is torn down (plane.shutdown), a FRESH pool + FRESH service are
// booted, and the SAME memory is read back with an identical memoryId/contentHash/
// tenant/provenance — plus it re-appears, AVAILABLE, in a reconstructed
// CognitiveContext whose contextHash is IDENTICAL across the restart. No cache/heap
// may satisfy this: the only way it passes is if the row is physically durable in
// PostgreSQL (asserted directly against the runs table).
//
// HONESTY GATE (identical discipline to the durable-context sibling): probe
// DATABASE_URL; if no reachable AUTHORIZED server is configured, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never a memory-Map
// presented as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { validateCognitiveContext } from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const SECRET = process.env.KELYOS_AUTH_SECRET || `f57-memory-durable-${SUFFIX}`;
const PW = "correct horse battery staple";
const TEN_A = `f57mem-A-${SUFFIX}`;
const TEN_B = `f57mem-B-${SUFFIX}`;
const SCOPES = ["memory:write", "memory:read", "project:read"];
const USERS = [TEN_A, TEN_B].map((tenantId) => ({ tenantId, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }));

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };
// per-run salt keeps the content-addressed memoryId (== run_id) unique against the
// shared, persistent PostgreSQL: identical bytes -> identical run_id -> PK conflict.
const saltedContent = (label) => ({ text: `${label} · ${SUFFIX}`, tag: "f57-durable-memory" });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-memory proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F57-DURABLE-MEMORY: ${BLOCKED}\n`);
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

async function send(svc, method, path, payload, tk, query = "") {
  const res = await fetch(svc.base + path + query, {
    method,
    headers: { ...jsonHdr, ...(tk ? bearer(tk) : {}) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const post = (svc, path, payload, tk) => send(svc, "POST", path, payload, tk);
const get = (svc, path, tk, query) => send(svc, "GET", path, undefined, tk, query);
async function token(svc, tenantId) {
  const r = await post(svc, "/api/auth/token", { tenantId, actorId: "actor", password: PW });
  return r.status === 200 ? r.body.token : null;
}

const ASSEMBLED_AT = "2026-01-01T00:00:00.000Z";
const WRITE_TRACE = "trace-f57-mem-write";
const CTX_TRACE = "trace-f57-mem-ctx";

describe("FOUNDATION-57 — durable memory survival + re-injection over real PostgreSQL", () => {
  live("M8 — write -> RESTART -> read yields the IDENTICAL durable memory (physically in SQL)", async () => {
    const svc1 = await openService(plane);
    let memoryId, contentHash, view1;
    try {
      const tk = await token(svc1, TEN_A);
      assert.ok(tk, "real bearer issued");
      const c = await post(svc1, "/api/memory", { type: "EPISODIC", content: saltedContent("M8"), source: "manual", sourceRef: `ref-${SUFFIX}`, traceId: WRITE_TRACE, createdAt: ASSEMBLED_AT }, tk);
      assert.equal(c.status, 201, JSON.stringify(c.body));
      view1 = c.body.view;
      memoryId = view1.memoryId;
      contentHash = view1.contentHash;
      assert.match(memoryId, /^mem_[0-9a-f]{24}$/);
      assert.match(contentHash, /^[0-9a-f]{64}$/);
    } finally {
      await closeService(svc1);
      await plane.shutdown(); // no heap state may leak into the restart
    }

    // FRESH pool + FRESH service: the read can only succeed from durable SQL.
    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      const tk = await token(svc2, TEN_A);
      const g = await get(svc2, `/api/memory/${encodeURIComponent(memoryId)}`, tk, `?tenantId=${TEN_A}`);
      assert.equal(g.status, 200, JSON.stringify(g.body));
      assert.equal(g.body.view.memoryId, memoryId, "same content-addressed id survives restart");
      assert.equal(g.body.view.contentHash, contentHash, "same content fingerprint survives restart");
      assert.equal(g.body.view.tenantId, view1.tenantId);
      assert.equal(g.body.view.provenance.actorId, view1.provenance.actorId);
      assert.equal(g.body.view.provenance.createdAt, view1.provenance.createdAt);
      assert.equal(g.body.view.provenance.contextTraceId, WRITE_TRACE);
      // physical proof: the row is durable in PostgreSQL, not in any process heap.
      const row = await plane2.pool.query("SELECT tenant_id FROM runs WHERE run_id = $1 AND tenant_id = $2", [memoryId, TEN_A]);
      assert.equal(row.rowCount, 1, "the memory run is physically durable in the runs table");
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env }); // reopen for later tests / after-hook
    }
  });

  live("M9 — after RESTART the memory reappears AVAILABLE in a reconstructed CognitiveContext (identical contextHash)", async () => {
    const svc1 = await openService(plane);
    let memoryId, hash1;
    try {
      const tk = await token(svc1, TEN_A);
      const c = await post(svc1, "/api/memory", { type: "FACT", content: saltedContent("M9"), source: "manual", traceId: WRITE_TRACE, createdAt: ASSEMBLED_AT }, tk);
      assert.equal(c.status, 201, JSON.stringify(c.body));
      memoryId = c.body.view.memoryId;
      const r = await post(svc1, "/api/cognitive/context", { request: "context with memory", traceId: CTX_TRACE, assembledAt: ASSEMBLED_AT }, tk);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const ctx = r.body.context;
      // on the DURABLE backend the seam is genuinely AVAILABLE and carries the record.
      assert.equal(ctx.memory.status, "AVAILABLE");
      assert.ok(Array.isArray(ctx.memory.records) && ctx.memory.records.some((m) => m.memoryId === memoryId), "written memory is re-injected");
      assert.match(ctx.memory.hash, /^[0-9a-f]{64}$/, "aggregate memory hash present");
      assert.equal(validateCognitiveContext(ctx).ok, true);
      hash1 = ctx.contextHash;
      assert.match(hash1, /^[0-9a-f]{64}$/);
    } finally {
      await closeService(svc1);
      await plane.shutdown();
    }

    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      const tk = await token(svc2, TEN_A);
      const r2 = await post(svc2, "/api/cognitive/context", { request: "context with memory", traceId: CTX_TRACE, assembledAt: ASSEMBLED_AT }, tk);
      assert.equal(r2.status, 200, JSON.stringify(r2.body));
      assert.equal(r2.body.context.memory.status, "AVAILABLE", "memory seam still AVAILABLE after restart");
      assert.ok(r2.body.context.memory.records.some((m) => m.memoryId === memoryId), "the same durable memory is re-injected after restart");
      assert.equal(r2.body.context.contextHash, hash1, "memory participates deterministically: identical contextHash across restart");
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("M3-PG — tenant isolation over PG after write: B cannot read A's durable memory (404)", async () => {
    const svc = await openService(plane);
    try {
      const tkA = await token(svc, TEN_A);
      const c = await post(svc, "/api/memory", { type: "DECISION", content: saltedContent("M3pg"), source: "manual", traceId: WRITE_TRACE, createdAt: ASSEMBLED_AT }, tkA);
      assert.equal(c.status, 201, JSON.stringify(c.body));
      const memoryId = c.body.view.memoryId;
      const tkB = await token(svc, TEN_B);
      const g = await get(svc, `/api/memory/${encodeURIComponent(memoryId)}`, tkB, `?tenantId=${TEN_B}`);
      assert.equal(g.status, 404, JSON.stringify(g.body));
      assert.equal(g.body.error, "MEMORY_NOT_FOUND");
      const listB = await get(svc, "/api/memory", tkB, `?tenantId=${TEN_B}`);
      assert.equal(listB.status, 200);
      assert.ok(!listB.body.memories.some((m) => m.memoryId === memoryId), "A's durable memory is invisible to B's tenant gate");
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

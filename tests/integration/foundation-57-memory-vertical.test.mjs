// tests/integration/foundation-57-memory-vertical.test.mjs
// FOUNDATION-57 — DURABLE COGNITIVE MEMORY VERTICAL (§18 tests M1..M7, M10..M12).
//
// These checks run against the REAL HTTP server with edge identity ON. They prove
// the memory vertical is an authenticated, tenant-bound, deterministic, idempotent,
// provenance-bearing, tamper-evident governed RUN vertical — WITHOUT a new
// authority: persistence + read go only through the reused DataStorePort +
// RunRegistry (the same authorities the PRODUCTION slice uses).
//
// This suite runs on the IN-MEMORY backend, so durability is genuinely volatile:
// M11 is the HONESTY PROOF that the CognitiveContext memory seam reports
// NOT_AVAILABLE here even though a memory was written — the seam is never faked as
// durable. The RESTART-survival proofs (M8/M9) live in the PG-gated sibling
// tests/database/foundation-57-durable-memory.test.mjs (never simulated here).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { UNKNOWN, validateCognitiveContext } from "../../packages/contracts/dist/index.js";

const SECRET = "f57-memory-integration-secret";
const USERS = [
  { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["memory:write", "memory:read", "project:read"] },
  { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["memory:write", "memory:read", "project:read"] },
  // a reader-only principal: NO memory:write scope -> POST must be refused SCOPE_DENIED.
  { tenantId: "tenant-A", actorId: "readonlyA", passwordHash: hashCredential("ro-A"), scopes: ["memory:read", "project:read"] },
];

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

function mk(svc) {
  const base = () => `http://127.0.0.1:${svc.port}`;
  const send = async (method, path, payload, headers = {}, query = "") => {
    const res = await fetch(base() + path + query, {
      method,
      headers: { ...jsonHdr, ...headers },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const post = (path, payload, headers = {}) => send("POST", path, payload, headers);
  const get = (path, headers = {}, query = "") => send("GET", path, undefined, headers, query);
  const del = (path, headers = {}, query = "") => send("DELETE", path, undefined, headers, query);
  const token = async (tenant, actor, password) => (await post("/api/auth/token", { tenantId: tenant, actorId: actor, password })).body.token;
  return { base, post, get, del, token };
}

describe("FOUNDATION-57 — Memory vertical over real HTTP (in-memory backend)", () => {
  let svc, h, tA, tB, tRO;
  const saltedContent = (label) => ({ text: `${label} · f57-int`, note: "durable-memory" });

  before(async () => {
    // Pin the VOLATILE in-memory backend explicitly (env:{}): the memory seam must
    // stay NOT_AVAILABLE here regardless of any ambient DATABASE_URL, so this suite
    // never silently boots against PostgreSQL and never confuses M11 with the durable
    // sibling tests/database/foundation-57-durable-memory.test.mjs.
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {} });
    h = mk(svc);
    tA = await h.token("tenant-A", "writerA", "pw-A");
    tB = await h.token("tenant-B", "writerB", "pw-B");
    tRO = await h.token("tenant-A", "readonlyA", "ro-A");
    assert.ok(tA && tB && tRO, "real bearer tokens issued");
  });
  after(() => svc.server.close());

  it("M1 — create returns 201 with content-addressed memoryId + 64-hex contentHash + provenance", async () => {
    const r = await h.post("/api/memory", { type: "EPISODIC", content: saltedContent("M1"), source: "manual", sourceRef: "note-1", traceId: "trace-m1", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const v = r.body.view;
    assert.match(v.memoryId, /^mem_[0-9a-f]{24}$/, "content-addressed, deterministic id");
    assert.match(v.contentHash, /^[0-9a-f]{64}$/, "sha-256 content fingerprint");
    assert.equal(v.tenantId, "tenant-A");
    assert.equal(v.actorId, "writerA"); // QUI from identity, never body
    assert.equal(v.type, "EPISODIC");
    assert.equal(v.status, "ACTIVE");
    // §7 provenance: QUI / QUAND / TENANT / À PARTIR DE QUOI / CONTEXTE.
    assert.equal(v.provenance.actorId, "writerA");
    assert.equal(v.provenance.tenantId, "tenant-A");
    assert.equal(v.provenance.createdAt, "2026-01-01T00:00:00.000Z");
    assert.equal(v.provenance.source, "manual");
    assert.equal(v.provenance.sourceRef, "note-1");
    assert.equal(v.provenance.contextTraceId, "trace-m1");
  });

  it("M2 — read returns the same durable record (200) via tenant-gated get", async () => {
    const c = await h.post("/api/memory", { type: "FACT", content: saltedContent("M2"), source: "manual", traceId: "trace-m2", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const id = c.body.view.memoryId;
    const g = await h.get(`/api/memory/${encodeURIComponent(id)}`, bearer(tA), "?tenantId=tenant-A");
    assert.equal(g.status, 200, JSON.stringify(g.body));
    assert.equal(g.body.view.memoryId, id);
    assert.equal(g.body.view.contentHash, c.body.view.contentHash);
  });

  it("M3 — tenant isolation: B cannot read A's memory (404) and A's memory is absent from B's list", async () => {
    const c = await h.post("/api/memory", { type: "DECISION", content: saltedContent("M3"), source: "manual", traceId: "trace-m3", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    const id = c.body.view.memoryId;
    // B reading A's id -> tenant-gated getRun yields nothing -> 404 (never a leak).
    const g = await h.get(`/api/memory/${encodeURIComponent(id)}`, bearer(tB), "?tenantId=tenant-B");
    assert.equal(g.status, 404, JSON.stringify(g.body));
    assert.equal(g.body.error, "MEMORY_NOT_FOUND");
    // B's list must not include A's memory.
    const list = await h.get("/api/memory", bearer(tB), "?tenantId=tenant-B");
    assert.equal(list.status, 200);
    assert.ok(!list.body.memories.some((m) => m.memoryId === id), "A's memory is not present in B's tenant list");
  });

  it("M4 — authentication + scope fail-closed: no bearer 401; missing memory:write scope 403 SCOPE_DENIED", async () => {
    const noAuth = await h.post("/api/memory", { type: "FACT", content: saltedContent("M4") });
    assert.equal(noAuth.status, 401, JSON.stringify(noAuth.body));
    // readonlyA is authenticated in tenant-A but lacks memory:write.
    const ro = await h.post("/api/memory", { type: "FACT", content: saltedContent("M4-ro") }, bearer(tRO));
    assert.equal(ro.status, 403, JSON.stringify(ro.body));
    assert.equal(ro.body.error, "SCOPE_DENIED");
  });

  it("M5 — provenance honesty: absent source stays UNKNOWN, never a guessed origin", async () => {
    const r = await h.post("/api/memory", { type: "EPISODIC", content: saltedContent("M5"), traceId: "trace-m5", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.view.source, UNKNOWN, "unasserted origin stays the UNKNOWN sentinel");
    assert.equal(r.body.view.sourceRef, null);
  });

  it("M6 — determinism: identical semantic input yields identical memoryId + contentHash", async () => {
    const body = { type: "FACT", content: { text: "identical", n: 7 }, source: "manual", sourceRef: "det", tenantId: "tenant-A", traceId: "trace-m6", createdAt: "2026-01-01T00:00:00.000Z" };
    const a = await h.post("/api/memory", body, bearer(tA));
    const b = await h.post("/api/memory", body, bearer(tA));
    assert.equal(a.status, 201);
    assert.equal(b.body.view.memoryId, a.body.view.memoryId, "content-addressed id is deterministic");
    assert.equal(b.body.view.contentHash, a.body.view.contentHash, "contentHash is deterministic");
  });

  it("M7 — idempotence: replaying the same memory does not create a duplicate", async () => {
    const unique = { text: "idempotent-once", tag: `m7-${Math.random()}` };
    const body = { type: "EPISODIC", content: unique, source: "manual", traceId: "trace-m7", createdAt: "2026-01-01T00:00:00.000Z" };
    const a = await h.post("/api/memory", body, bearer(tA));
    const b = await h.post("/api/memory", body, bearer(tA));
    assert.equal(a.body.view.memoryId, b.body.view.memoryId);
    const list = await h.get("/api/memory", bearer(tA), "?tenantId=tenant-A");
    const matches = list.body.memories.filter((m) => m.memoryId === a.body.view.memoryId);
    assert.equal(matches.length, 1, "the tenant holds exactly one copy of the replayed memory");
  });

  it("M10 — tamper evidence: corrupting stored content (old contentHash kept) fails GET closed 409", async () => {
    const c = await h.post("/api/memory", { type: "FACT", content: saltedContent("M10"), source: "manual", traceId: "trace-m10", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    const id = c.body.view.memoryId;
    const stored = c.body.view;
    // Mutate the persisted content while KEEPING the old contentHash (a forgery).
    const ctx = { tenantId: "tenant-A", traceId: "trace-m10-write", actorId: "writerA" };
    await svc.data.store.updateRun(ctx, id, { result: { ...stored, content: { text: "MUTATED-BY-ATTACKER" } } });
    const g = await h.get(`/api/memory/${encodeURIComponent(id)}`, bearer(tA), "?tenantId=tenant-A");
    assert.equal(g.status, 409, JSON.stringify(g.body));
    assert.equal(g.body.error, "MEMORY_TAMPER_DETECTED");
  });

  it("M11 — honesty gate: on the in-memory backend the context seam stays NOT_AVAILABLE even after a write", async () => {
    await h.post("/api/memory", { type: "FACT", content: saltedContent("M11"), source: "manual", traceId: "trace-m11", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    const r = await h.post("/api/cognitive/context", { request: "context", traceId: "trace-m11-ctx", assembledAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ctx = r.body.context;
    // The write succeeded in the volatile store, yet the seam refuses to claim durability.
    assert.equal(ctx.memory.status, "NOT_AVAILABLE", "no fake durability on the in-memory backend");
    assert.ok(!Array.isArray(ctx.memory.records), "NOT_AVAILABLE carries no records array");
    assert.equal(ctx.knowledge.status, "NOT_AVAILABLE");
    assert.equal(validateCognitiveContext(ctx).ok, true);
  });

  it("M12 — NO-LLM authority: memory ids are deterministic (no model, no randomness) and inform-only", async () => {
    const body = { type: "DECISION", content: { text: "no-llm" }, source: "manual", traceId: "trace-m12", createdAt: "2026-01-01T00:00:00.000Z" };
    const a = await h.post("/api/memory", body, bearer(tA));
    const b = await h.post("/api/memory", body, bearer(tB)); // different tenant -> different id (tenant-bound), still deterministic
    assert.match(a.body.view.memoryId, /^mem_[0-9a-f]{24}$/);
    assert.notEqual(a.body.view.memoryId, b.body.view.memoryId, "id binds the tenant, never a random/LLM value");
    const ctx = await h.post("/api/cognitive/context", { request: "x", traceId: "trace-m12-ctx", assembledAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    assert.equal(ctx.body.context.constraints.noLlmUsed, true, "memory never turns an LLM output into a durable fact");
  });
});

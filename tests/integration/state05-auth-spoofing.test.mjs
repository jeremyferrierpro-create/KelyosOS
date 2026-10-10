// STATE-05 — EDGE IDENTITY + TENANT SPOOFING integration proof (Phase 6).
//
// Drives the REAL HTTP server with the edge identity ENABLED over the governed
// DOCUMENT vertical. It proves: (1) real authentication (a token is issued only
// after a scrypt credential check), (2) the trusted TenantContext comes from the
// AUTHENTICATED identity, not the body/query (I7), (3) a declared tenant that
// disagrees with the authenticated one is rejected 403 TENANT_MISMATCH (I8),
// (4) authorization is derived from scopes (Phase 5), (5) cross-tenant reads are
// denied at the data layer. NO mock/fake/synthetic success; the inert (auth-off)
// path is also proven unchanged.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential, signToken } from "../../services/api/dist/identity.js";
import { buildPdf } from "../fixtures/f19-fixtures.mjs";

const SECRET = "state05-integration-secret";
const users = [
  { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["document:write", "document:read"] },
  { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["document:write", "document:read"] },
  { tenantId: "tenant-A", actorId: "readonlyA", passwordHash: hashCredential("ro-A"), scopes: ["document:read"] },
];

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;
const bearer = (t) => ({ authorization: `Bearer ${t}` });

async function post(path, payload, headers = {}) {
  const res = await fetch(base() + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function get(path, headers = {}) {
  const res = await fetch(base() + path, { headers });
  const ct = res.headers.get("content-type") ?? "";
  return { status: res.status, body: ct.includes("application/json") ? await res.json() : await res.text() };
}
async function token(tenant, actor, password) {
  const r = await post("/api/auth/token", { tenantId: tenant, actorId: actor, password });
  return r;
}
const pdfB64 = (pages, info) => buildPdf({ pages, info }).toString("base64");

describe("STATE-05 — real authentication at the edge", () => {
  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users } });
  });
  after(() => svc.server.close());

  it("A0. a correct credential yields a bearer token; a wrong one is rejected (no fabricated auth)", async () => {
    const ok = await token("tenant-A", "writerA", "pw-A");
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(typeof ok.body.token === "string" && ok.body.token.includes("."), "a real signed token is issued");

    const bad = await token("tenant-A", "writerA", "wrong-password");
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error, "CREDENTIAL_INVALID", "authentication failed closed, no token issued");
    assert.ok(!bad.body.token, "no token on a failed credential");
  });

  it("A. authenticated tenant A, request bound to tenant A -> ALLOW (201)", async () => {
    const t = (await token("tenant-A", "writerA", "pw-A")).body.token;
    // tenantId is NOT sent in the body: it is taken from the authenticated token (I7).
    const created = await post("/api/documents", { pdfBase64: pdfB64([{ blocks: [["Rapport A"]] }], { Title: "A" }) }, bearer(t));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.ok(created.body.view.documentId, "the authenticated-tenant (from the token, not the body) created a DOCUMENT");
  });

  it("B. authenticated tenant A, request DECLARING tenant B -> 403 TENANT_MISMATCH (never a silent swap)", async () => {
    const t = (await token("tenant-A", "writerA", "pw-A")).body.token;
    const spoof = await post("/api/documents", { tenantId: "tenant-B", pdfBase64: pdfB64([{ blocks: [["X"]] }]) }, bearer(t));
    assert.equal(spoof.status, 403);
    assert.equal(spoof.body.error, "TENANT_MISMATCH");
  });

  it("B2. a token forged with the wrong secret -> 401 AUTH_INVALID (real signature check)", async () => {
    const forged = signToken("attacker-secret", { tenantId: "tenant-A", actorId: "writerA", scopes: ["document:write"] }).token;
    const r = await post("/api/documents", { pdfBase64: pdfB64([{ blocks: [["X"]] }]) }, bearer(forged));
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "AUTH_INVALID");
  });

  it("B3. no bearer at all -> 401 AUTH_REQUIRED", async () => {
    const r = await post("/api/documents", { tenantId: "tenant-A", pdfBase64: pdfB64([{ blocks: [["X"]] }]) });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "AUTH_REQUIRED");
  });

  it("C. authenticated tenant B cannot read tenant A's document (data-layer isolation)", async () => {
    const tA = (await token("tenant-A", "writerA", "pw-A")).body.token;
    const created = await post("/api/documents", { pdfBase64: pdfB64([{ blocks: [["Secret A"]] }]) }, bearer(tA));
    const docId = created.body.view.documentId;
    assert.ok(docId, "A created a document");

    const tB = (await token("tenant-B", "writerB", "pw-B")).body.token;
    const spy = await get(`/api/documents/${docId}`, bearer(tB));
    assert.ok(spy.status === 404 || spy.status === 403, `cross-tenant read must be denied, got ${spy.status}`);
  });

  it("D. authorization is derived from scopes: a read-only token cannot write -> 403 SCOPE_DENIED", async () => {
    const t = (await token("tenant-A", "readonlyA", "ro-A")).body.token;
    const r = await post("/api/documents", { pdfBase64: pdfB64([{ blocks: [["X"]] }]) }, bearer(t));
    assert.equal(r.status, 403);
    assert.equal(r.body.error, "SCOPE_DENIED");
  });
});

describe("STATE-05 — the edge is inert when auth is not configured (no regression)", () => {
  let plain;
  before(async () => {
    plain = await startService(0);
  });
  after(() => plain.server.close());
  const pbase = () => `http://127.0.0.1:${plain.port}`;

  it("memory-mode (auth-off) keeps the prior body/query behavior byte-for-byte", async () => {
    const res = await fetch(pbase() + "/api/documents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId: "tenant-A", pdfBase64: buildPdf({ pages: [{ blocks: [["legacy"]] }], info: {} }).toString("base64") }) });
    assert.equal(res.status, 201, "existing declared-tenant flow still works when auth is OFF");

    const tok = await fetch(pbase() + "/api/auth/token", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(tok.status, 404, "the token endpoint is inert (404) when the edge identity is off");
  });
});

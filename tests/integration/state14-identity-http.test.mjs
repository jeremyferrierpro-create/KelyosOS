// STATE-14 — HTTP: authentication matrix, current identity, authorization chain and
// tenant isolation across the governed verticals.
//
// It drives the REAL server two ways:
//   * edge identity ENABLED (bearer)  -> proves authentication (WHO), authorization via
//     scopes (WHAT MAY YOU DO) and tenant binding (I7/I8) on the EDGE-GUARDED verticals
//     (CRM, COMMERCIAL quotes/invoices, DOCUMENT).
//   * edge identity OFF (declared)    -> proves the tenant-gated DataStorePort isolates
//     the DECLARED-TENANT verticals (PROJECT, PRODUCTION work/deliverables) — a read as
//     tenant B never returns tenant A's record (fail-closed at the data layer).
// NO mock / NO fabricated success: cross-tenant access must return 403 (spoof) or 404
// (invisible under the other tenant's gate); a wrong scope must be 403 SCOPE_DENIED.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential, signToken } from "../../services/api/dist/identity.js";
import { buildPdf } from "../fixtures/f19-fixtures.mjs";

const SECRET = "state14-integration-secret";
const USERS = [
  { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["crm:write", "crm:read", "document:write", "document:read"] },
  { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["crm:write", "crm:read", "document:write", "document:read"] },
  { tenantId: "tenant-A", actorId: "readonlyA", passwordHash: hashCredential("ro-A"), scopes: ["crm:read", "document:read"] },
];

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const pdfB64 = (label) => buildPdf({ pages: [{ blocks: [[label]] }], info: { Title: label } }).toString("base64");

function mk(svc) {
  const base = () => `http://127.0.0.1:${svc.port}`;
  const post = async (path, payload, headers = {}) => {
    const res = await fetch(base() + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const get = async (path, headers = {}) => {
    const res = await fetch(base() + path, { headers });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const token = async (tenant, actor, password) => (await post("/api/auth/token", { tenantId: tenant, actorId: actor, password }));
  return { base, post, get, token };
}

describe("STATE-14 HTTP (edge ON) — authentication matrix (§8)", () => {
  let svc, h;
  before(async () => { svc = await startService(0, { auth: { secret: SECRET, users: USERS } }); h = mk(svc); });
  after(() => svc.server.close());

  it("correct credential -> a real signed bearer token", async () => {
    const r = await h.token("tenant-A", "writerA", "pw-A");
    assert.equal(r.status, 200);
    assert.ok(typeof r.body.token === "string" && r.body.token.includes("."));
    assert.deepEqual([...r.body.scopes].sort(), ["crm:read", "crm:write", "document:read", "document:write"]);
  });
  it("wrong password -> 401 CREDENTIAL_INVALID, no token (§8)", async () => {
    const r = await h.token("tenant-A", "writerA", "wrong");
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "CREDENTIAL_INVALID");
    assert.ok(!r.body.token);
  });
  it("unknown user -> 401 AUTH_INVALID (§8)", async () => {
    const r = await h.token("tenant-A", "ghost", "whatever");
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "AUTH_INVALID");
  });
});

describe("STATE-14 HTTP (edge ON) — current identity /api/auth/me (§13/§14)", () => {
  let svc, h;
  before(async () => { svc = await startService(0, { auth: { secret: SECRET, users: USERS } }); h = mk(svc); });
  after(() => svc.server.close());

  it("no bearer -> 401 AUTH_REQUIRED", async () => {
    const r = await h.get("/api/auth/me");
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "AUTH_REQUIRED");
  });
  it("forged token (wrong secret) -> 401 AUTH_INVALID", async () => {
    const forged = signToken("attacker", { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:write"] }).token;
    const r = await h.get("/api/auth/me", bearer(forged));
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "AUTH_INVALID");
  });
  it("valid bearer -> the authenticated Principal (tenant/actor/scopes/role)", async () => {
    const t = (await h.token("tenant-A", "writerA", "pw-A")).body.token;
    const r = await h.get("/api/auth/me", bearer(t));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.tenantId, "tenant-A");
    assert.equal(r.body.actorId, "writerA");
    assert.equal(r.body.role, "editor", "role is projected from the write scope (authorization chain)");
    assert.ok(r.body.scopes.includes("crm:write"));
  });
  it("read-only principal projects role=viewer (Role resolution, §10)", async () => {
    const t = (await h.token("tenant-A", "readonlyA", "ro-A")).body.token;
    const r = await h.get("/api/auth/me", bearer(t));
    assert.equal(r.status, 200);
    assert.equal(r.body.role, "viewer");
  });
});

describe("STATE-14 HTTP (edge ON) — authorization chain + tenant isolation (edge-guarded verticals §6/§10)", () => {
  let svc, h;
  before(async () => { svc = await startService(0, { auth: { secret: SECRET, users: USERS } }); h = mk(svc); });
  after(() => svc.server.close());

  it("CRM: a viewer cannot write -> 403 SCOPE_DENIED (authorization = scopes)", async () => {
    const t = (await h.token("tenant-A", "readonlyA", "ro-A")).body.token;
    const r = await h.post("/api/crm/leads", { company: "C", email: "c@x.io" }, bearer(t));
    assert.equal(r.status, 403);
    assert.equal(r.body.error, "SCOPE_DENIED");
  });

  it("CRM: A creates a lead; B can neither spoof A nor read it under B's tenant", async () => {
    const tA = (await h.token("tenant-A", "writerA", "pw-A")).body.token;
    const created = await h.post("/api/crm/leads", { company: "AlphaCo", email: "a@alpha.io", source: "web" }, bearer(tA));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const leadId = created.body.view.leadId;

    const tB = (await h.token("tenant-B", "writerB", "pw-B")).body.token;
    // B declaring tenant A -> tenant binding refuses the silent swap.
    const spoof = await h.get(`/api/crm/leads/${leadId}?tenantId=tenant-A`, bearer(tB));
    assert.equal(spoof.status, 403);
    assert.equal(spoof.body.error, "TENANT_MISMATCH");
    // B reading its own tenant -> A's lead is invisible behind B's tenant gate.
    const own = await h.get(`/api/crm/leads/${leadId}?tenantId=tenant-B`, bearer(tB));
    assert.equal(own.status, 404, "cross-tenant record is not visible under the other tenant");
  });

  it("COMMERCIAL (quotes): B cannot enumerate/act in tenant A (same edge binding as CRM)", async () => {
    const tA = (await h.token("tenant-A", "writerA", "pw-A")).body.token;
    const tB = (await h.token("tenant-B", "writerB", "pw-B")).body.token;
    const listA = await h.get("/api/quotes?tenantId=tenant-A", bearer(tA));
    assert.equal(listA.status, 200, "A reads its own (possibly empty) quote list");
    assert.ok(Array.isArray(listA.body.quotes));
    const spoofList = await h.get("/api/quotes?tenantId=tenant-A", bearer(tB));
    assert.equal(spoofList.status, 403);
    assert.equal(spoofList.body.error, "TENANT_MISMATCH");
    const spoofCreate = await h.post("/api/quotes", { tenantId: "tenant-A", clientId: "client_x", title: "Q", currency: "EUR", lines: [{ description: "d", quantity: 1, unitPriceMinor: 100 }] }, bearer(tB));
    assert.equal(spoofCreate.status, 403);
    assert.equal(spoofCreate.body.error, "TENANT_MISMATCH");
  });

  it("DOCUMENT: A creates a document; B can neither spoof nor read it", async () => {
    const tA = (await h.token("tenant-A", "writerA", "pw-A")).body.token;
    const tB = (await h.token("tenant-B", "writerB", "pw-B")).body.token;
    const created = await h.post("/api/documents", { pdfBase64: pdfB64("secret-A-doc") }, bearer(tA));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const docId = created.body.view.documentId;
    const spoof = await h.get(`/api/documents/${docId}?tenantId=tenant-A`, bearer(tB));
    assert.equal(spoof.status, 403);
    const own = await h.get(`/api/documents/${docId}?tenantId=tenant-B`, bearer(tB));
    assert.equal(own.status, 404);
  });
});

describe("STATE-14 HTTP (edge OFF) — data-gate isolation for declared-tenant verticals (§6)", () => {
  let svc, h;
  before(async () => { svc = await startService(0); h = mk(svc); });
  after(() => svc.server.close());

  it("PROJECT: a record created for tenant A is invisible to tenant B", async () => {
    const created = await h.post("/api/projects", { tenantId: "tenant-A", actorId: "aA", requirement: "Build a site" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const projectId = created.body.view.projectId;
    const listB = await h.get("/api/projects?tenantId=tenant-B");
    assert.ok(!listB.body.projects.some((p) => p.projectId === projectId), "B's list excludes A's project");
    const getB = await h.get(`/api/projects/${projectId}?tenantId=tenant-B`);
    assert.equal(getB.status, 404, "A's project is not readable under B's tenant gate");
  });

  it("WORK: A's work item is not readable under tenant B", async () => {
    const proj = await h.post("/api/projects", { tenantId: "tenant-A", actorId: "aA", requirement: "Work host" });
    const projectId = proj.body.view.projectId;
    const work = await h.post(`/api/projects/${projectId}/work-items`, { tenantId: "tenant-A", actorId: "aA", title: "Task" });
    assert.equal(work.status, 201, JSON.stringify(work.body));
    const workId = work.body.view.workId;
    const readB = await h.get(`/api/work-items/${workId}?tenantId=tenant-B`);
    assert.equal(readB.status, 404);
  });

  it("DELIVERABLE: A's deliverable is not listed under tenant B", async () => {
    const proj = await h.post("/api/projects", { tenantId: "tenant-A", actorId: "aA", requirement: "Dlv host" });
    const projectId = proj.body.view.projectId;
    const dlv = await h.post(`/api/projects/${projectId}/deliverables`, { tenantId: "tenant-A", actorId: "aA", label: "Report" });
    assert.equal(dlv.status, 201, JSON.stringify(dlv.body));
    const listB = await h.get(`/api/projects/${projectId}/deliverables?tenantId=tenant-B`);
    assert.ok(!listB.body.deliverables.some((d) => d.projectId === projectId && d.label === "Report"), "B never sees A's deliverable");
  });
});

describe("STATE-14 HTTP — inert identity surface when auth is OFF (no regression)", () => {
  let svc, h;
  before(async () => { svc = await startService(0); h = mk(svc); });
  after(() => svc.server.close());

  it("/api/auth/me and /api/auth/token are 404 when the edge identity is off", async () => {
    assert.equal((await h.get("/api/auth/me")).status, 404);
    assert.equal((await h.post("/api/auth/token", {})).status, 404);
  });
});

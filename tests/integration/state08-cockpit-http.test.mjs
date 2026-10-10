// STATE-08 — AGENCY COCKPIT over REAL HTTP (integration). Boots the SINGLE existing
// server behind the REAL edge identity (auth ON) — the same /api/auth/token + docGuard
// the cockpit uses — and proves the product surface end-to-end without any mock and
// without PostgreSQL. It also proves the cockpit static files are served from the
// exact-path allowlist and that the CRM demonstration works in declared-tenant mode
// when the edge is OFF (the same fallback the cockpit detects). Nothing here fakes a
// success: every 200/201/proof comes from the reused authorities.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential, signToken } from "../../services/api/dist/identity.js";

const SECRET = "state08-cockpit-integration-secret";
const users = [
  { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["crm:write", "crm:read", "document:read"] },
  { tenantId: "tenant-A", actorId: "viewerA", passwordHash: hashCredential("vw-A"), scopes: ["crm:read"] },
  { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["crm:write", "crm:read"] },
];

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

async function call(base, method, path, payload, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...jsonHdr, ...headers },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, type: res.headers.get("content-type") || "", body: await res.json().catch(() => ({})) };
}
async function raw(base, path) {
  const res = await fetch(base + path);
  return { status: res.status, type: res.headers.get("content-type") || "", text: await res.text() };
}

function assertNoSecret(body, where) {
  const text = JSON.stringify(body).toLowerCase();
  for (const f of ["postgresql://", "postgres://", "database_url", "sslmode=", "channel_binding", "password"]) {
    assert.ok(!text.includes(f), `${where} must not leak "${f}"`);
  }
}

/* ------------------------- edge identity ON ------------------------- */
describe("STATE-08 cockpit HTTP surface (auth ON): authN / scopes / tenant binding / CRM proof", () => {
  let svc, base;
  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users } });
    base = `http://127.0.0.1:${svc.port}`;
  });
  after(() => svc.server.close());

  const token = async (tenant, actor, pw) => (await call(base, "POST", "/api/auth/token", { tenantId: tenant, actorId: actor, password: pw })).body.token;

  it("C0 GET /cockpit is served as HTML from the exact-path allowlist (no auth needed to load the shell)", async () => {
    const r = await raw(base, "/cockpit");
    assert.equal(r.status, 200);
    assert.ok(r.type.includes("text/html"));
    assert.ok(r.text.includes("KELYOS"));
    assert.ok(r.text.includes("/hud/cockpit.js"));
    const vm = await raw(base, "/hud/cockpit-view-model.js");
    assert.equal(vm.status, 200);
    assert.ok(vm.type.includes("javascript"));
    // non-allowlisted asset is refused (no traversal / no directory walk)
    assert.equal((await raw(base, "/hud/cockpit-nope.js")).status, 404);
  });

  it("C1 the CRM data endpoints require a real bearer (missing -> 401, forged -> 401)", async () => {
    const noAuth = await call(base, "GET", "/api/crm/pipeline?tenantId=tenant-A");
    assert.equal(noAuth.status, 401, JSON.stringify(noAuth.body));
    assert.equal(noAuth.body.error, "AUTH_REQUIRED");

    const forged = signToken("attacker-secret", { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:read"] }).token;
    const bad = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(forged));
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error, "AUTH_INVALID");
  });

  it("C2 the full operator CRM scenario drives to CLIENT with a real ExecutionProof (tenant from the token)", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    assert.ok(t, "a real bearer is issued after a scrypt credential check");

    const created = await call(base, "POST", "/api/crm/leads", { company: "Cockpit Co", email: "sales@cockpit.com", source: "referral" }, bearer(t));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.view.tenantId, "tenant-A", "tenant is bound from the authenticated identity");
    const id = created.body.view.leadId;

    await call(base, "POST", `/api/crm/leads/${id}/advance`, { stage: "QUALIFIED", owner: "dana" }, bearer(t));
    const opp = await call(base, "POST", `/api/crm/leads/${id}/advance`, { stage: "OPPORTUNITY", value: 12000, currency: "eur" }, bearer(t));
    assert.equal(opp.body.view.stage, "OPPORTUNITY");
    assert.ok(opp.body.view.conversionApprovalId, "the conversion approval is opened");

    const conv = await call(base, "POST", `/api/crm/leads/${id}/convert`, { decision: "APPROVED" }, bearer(t));
    assert.equal(conv.status, 200, JSON.stringify(conv.body));
    assert.equal(conv.body.view.stage, "CLIENT");
    assert.ok(conv.body.view.proof, "execution proof present");
    assert.equal(conv.body.view.proof.finalized, true);
    assert.equal(conv.body.view.proof.tenantId, "tenant-A");
    assert.match(conv.body.view.contractRef, /^contract_[0-9a-f]{24}$/);
    assertNoSecret(conv.body, "POST convert");

    const pipe = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(t));
    assert.equal(pipe.status, 200);
    assert.ok(pipe.body.pipeline.some((p) => p.leadId === id && p.stage === "CLIENT"));
  });

  it("C3 authorization comes from scopes: a read-only token cannot write (403 SCOPE_DENIED) but may read", async () => {
    const t = await token("tenant-A", "viewerA", "vw-A");
    const write = await call(base, "POST", "/api/crm/leads", { company: "Nope", email: "n@n.com", source: "web" }, bearer(t));
    assert.equal(write.status, 403);
    assert.equal(write.body.error, "SCOPE_DENIED");
    const read = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(t));
    assert.equal(read.status, 200);
  });

  it("C4 tenant spoofing is refused: authenticated A declaring tenant B -> 403 TENANT_MISMATCH", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    const spoof = await call(base, "POST", "/api/crm/leads", { tenantId: "tenant-B", company: "X", email: "x@x.com", source: "web" }, bearer(t));
    assert.equal(spoof.status, 403);
    assert.equal(spoof.body.error, "TENANT_MISMATCH");
  });

  it("C5 the cockpit PROJECT + DOCUMENT consultation reuses the existing governed read routes", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    // Create a real governed PROJECT, then read it back via the consult-by-id route.
    const created = await call(base, "POST", "/api/projects", { tenantId: "tenant-A", actorId: "writerA", requirement: "Cockpit consultation smoke project" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const pid = created.body.view.projectId;
    const got = await call(base, "GET", `/api/projects/${encodeURIComponent(pid)}?tenantId=tenant-A`, undefined, bearer(t));
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.equal(got.body.view.projectId, pid);

    // A read of a non-existent document is an honest 404 (no fabricated view).
    const missing = await call(base, "GET", "/api/documents/doc_does_not_exist?tenantId=tenant-A", undefined, bearer(t));
    assert.equal(missing.status, 404);
    assertNoSecret(missing.body, "GET /api/documents (missing)");
  });
});

/* ------------------------- edge identity OFF (cockpit fallback) ------------------------- */
describe("STATE-08 cockpit fallback (auth OFF): declared-tenant mode, /api/auth/token inert", () => {
  let svc, base;
  before(async () => {
    svc = await startService(0);
    base = `http://127.0.0.1:${svc.port}`;
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("O1 the login endpoint is inert (404) and CRM works with a declared tenant", async () => {
    const login = await call(base, "POST", "/api/auth/token", { tenantId: "t-off", actorId: "a", password: "x" });
    assert.equal(login.status, 404, "no edge identity -> the cockpit falls back to declared-tenant mode");

    const created = await call(base, "POST", "/api/crm/leads", { tenantId: "t-off", actorId: "a", company: "OffCo", email: "a@off.com", source: "web" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const pipe = await call(base, "GET", "/api/crm/pipeline?tenantId=t-off");
    assert.equal(pipe.status, 200);
    assert.ok(pipe.body.pipeline.some((p) => p.leadId === created.body.view.leadId));
  });

  it("O2 the dashboard read model reports the honest cockpit capability rows", async () => {
    const { body } = await call(base, "GET", "/api/hud");
    assert.equal(body.ok, true);
    const byId = Object.fromEntries(body.capabilities.map((c) => [c.id, c]));
    assert.equal(byId.crm.state, "RUNTIME-PROVEN");
    assert.equal(byId.project.state, "RUNTIME-PROVEN");
    assert.equal(byId.document.state, "RUNTIME-PROVEN");
    assert.equal(byId.knowledge.state, "CONTRACT-ONLY");
    assert.equal(byId.agents.state, "NOT_IMPLEMENTED");
    assert.equal(byId.postgres.state, "BLOCKED");
    // every row stays inside the closed taxonomy (never an invented state)
    const taxonomy = ["PROVEN","RUNTIME-PROVEN","CONNECTED","READY","RUNNING","BLOCKED","NOT_PROVEN","CONTRACT-ONLY","CONTRACT-PROVEN","UNKNOWN","ERROR","NOT_IMPLEMENTED"];
    for (const c of body.capabilities) assert.ok(taxonomy.includes(c.state), `${c.id} state ${c.state}`);
  });
});

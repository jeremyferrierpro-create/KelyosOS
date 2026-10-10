// STATE-07 — CRM VERTICAL over REAL HTTP (integration + the §10 demonstration).
//
// Boots the SINGLE existing server (startService — the same code as the autonomous
// entrypoint, no simulation). Two planes are proven:
//   (1) the mandatory §10 reproducible demonstration on the MEMORY runtime with the
//       edge identity OFF (a full business traversal: HTTP -> vertical -> governed
//       run -> approval -> tool execution -> durable result -> HTTP -> ExecutionProof);
//   (2) the same capability behind the REAL edge identity (auth ON): authentication,
//       trusted tenant binding, scope-based authorization, tenant isolation and the
//       proof — with NO new authority and NO PostgreSQL.
// Nothing here mocks success: every 200/201 is produced by the reused authorities.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential, signToken } from "../../services/api/dist/identity.js";

const SECRET = "state07-crm-integration-secret";
const users = [
  { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["crm:write", "crm:read"] },
  { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["crm:write", "crm:read"] },
  { tenantId: "tenant-A", actorId: "viewerA", passwordHash: hashCredential("vw-A"), scopes: ["crm:read"] },
];

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

async function call(base, method, path, payload, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...jsonHdr, ...headers },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function assertNoSecret(body, where) {
  const text = JSON.stringify(body).toLowerCase();
  for (const f of ["postgresql://", "postgres://", "database_url", "sslmode=", "channel_binding", "password"]) {
    assert.ok(!text.includes(f), `${where} must not leak "${f}"`);
  }
}

/* ---------------- (1) the §10 demonstration (memory runtime, auth OFF) ---------------- */
describe("STATE-07 §10 — end-to-end CRM demonstration on the memory runtime (auth off)", () => {
  let svc;
  let base;
  before(async () => {
    svc = await startService(0);
    base = `http://127.0.0.1:${svc.port}`;
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("D1 authenticated-tenant flow: create -> qualify -> opportunity -> approve -> client + proof", async () => {
    const T = "demo-tenant";

    // 1. POST a business capability request -> governed Lead (201).
    const created = await call(base, "POST", "/api/crm/leads", { tenantId: T, actorId: "agent-1", company: "Globex", email: "sales@globex.com", source: "conference" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.view.stage, "NEW");
    const id = created.body.view.leadId;
    assert.match(id, /^lead_[0-9a-f]{24}$/);

    // 2. advance to QUALIFIED (deterministic business rule: owner required).
    const q = await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: T, actorId: "agent-1", stage: "QUALIFIED", owner: "alice" });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    assert.equal(q.body.view.stage, "QUALIFIED");

    // 3. advance to OPPORTUNITY -> opens a real PENDING human approval.
    const o = await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: T, actorId: "agent-1", stage: "OPPORTUNITY", value: 48000, currency: "usd" });
    assert.equal(o.status, 200, JSON.stringify(o.body));
    assert.equal(o.body.view.stage, "OPPORTUNITY");
    assert.ok(o.body.view.conversionApprovalId, "conversion approval is opened");

    // 4. the consequential conversion: APPROVE -> governed tool execution.
    const c = await call(base, "POST", `/api/crm/leads/${id}/convert`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.view.stage, "CLIENT");
    assert.match(c.body.view.contractRef, /^contract_[0-9a-f]{24}$/);
    // 5. EXECUTION PROOF reconstructed from the persisted governed run.
    assert.ok(c.body.view.proof, "execution proof present");
    assert.equal(c.body.view.proof.finalized, true);
    assert.equal(c.body.view.proof.tenantId, T);
    assertNoSecret(c.body, "POST convert");

    // 6. persisted business result is readable + appears in the tenant pipeline.
    const got = await call(base, "GET", `/api/crm/leads/${id}?tenantId=${T}`);
    assert.equal(got.status, 200);
    assert.equal(got.body.view.stage, "CLIENT");

    const pipe = await call(base, "GET", `/api/crm/pipeline?tenantId=${T}`);
    assert.equal(pipe.status, 200);
    assert.ok(pipe.body.pipeline.some((p) => p.leadId === id && p.stage === "CLIENT"), "pipeline shows the converted client");
  });

  it("D2 fail-closed HTTP validation: invalid email -> 400, illegal transition -> 400", async () => {
    const T = "demo-tenant-2";
    const bad = await call(base, "POST", "/api/crm/leads", { tenantId: T, actorId: "a", company: "Acme", email: "nope", source: "web" });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.equal(bad.body.error, "LEAD_INVALID_EMAIL");

    const ok = await call(base, "POST", "/api/crm/leads", { tenantId: T, actorId: "a", company: "Acme", email: "a@acme.com", source: "web" });
    const id = ok.body.view.leadId;
    // NEW -> OPPORTUNITY skips QUALIFIED: illegal.
    const illegal = await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: T, actorId: "a", stage: "OPPORTUNITY", value: 10, currency: "usd" });
    assert.equal(illegal.status, 400, JSON.stringify(illegal.body));
    assert.equal(illegal.body.error, "ILLEGAL_TRANSITION");
    // A bogus stage token is refused at the edge.
    const bogus = await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: T, actorId: "a", stage: "CLIENT" });
    assert.equal(bogus.status, 400);
    assert.equal(bogus.body.error, "INVALID_TRANSITION");
  });

  it("D3 tenant isolation at the boundary: another declared tenant cannot read the lead (404)", async () => {
    const T = "demo-tenant-3";
    const ok = await call(base, "POST", "/api/crm/leads", { tenantId: T, actorId: "a", company: "Priv", email: "p@priv.com", source: "web" });
    const id = ok.body.view.leadId;
    const spy = await call(base, "GET", `/api/crm/leads/${id}?tenantId=other-tenant`);
    assert.equal(spy.status, 404, JSON.stringify(spy.body));
    assert.equal(spy.body.error, "LEAD_NOT_FOUND");
  });
});

/* ---------------- (2) the CRM capability behind the REAL edge identity (auth ON) ---------------- */
describe("STATE-07 — CRM behind edge identity (auth on): authN / tenant binding / scopes / isolation", () => {
  let svc;
  let base;
  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users } });
    base = `http://127.0.0.1:${svc.port}`;
  });
  after(() => svc.server.close());

  const token = async (tenant, actor, pw) => (await call(base, "POST", "/api/auth/token", { tenantId: tenant, actorId: actor, password: pw })).body.token;

  it("E1 full happy path driven by an AUTHENTICATED identity (tenant comes from the token, not the body)", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    assert.ok(t, "a real bearer token is issued after a scrypt credential check");

    const created = await call(base, "POST", "/api/crm/leads", { company: "Initech", email: "biz@initech.com", source: "partner" }, bearer(t));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.view.tenantId, "tenant-A", "tenant is bound from the authenticated identity");
    const id = created.body.view.leadId;

    await call(base, "POST", `/api/crm/leads/${id}/advance`, { stage: "QUALIFIED", owner: "bob" }, bearer(t));
    await call(base, "POST", `/api/crm/leads/${id}/advance`, { stage: "OPPORTUNITY", value: 9000, currency: "eur" }, bearer(t));
    const c = await call(base, "POST", `/api/crm/leads/${id}/convert`, { decision: "APPROVED" }, bearer(t));
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.view.stage, "CLIENT");
    assert.ok(c.body.view.proof);
    assert.equal(c.body.view.proof.tenantId, "tenant-A");

    const pipe = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(t));
    assert.equal(pipe.status, 200);
    assert.equal(pipe.body.tenantId, "tenant-A");
    assert.ok(pipe.body.pipeline.some((p) => p.leadId === id));
  });

  it("E2 tenant spoofing: authenticated A declaring tenant B -> 403 TENANT_MISMATCH", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    const spoof = await call(base, "POST", "/api/crm/leads", { tenantId: "tenant-B", company: "X", email: "x@x.com", source: "web" }, bearer(t));
    assert.equal(spoof.status, 403, JSON.stringify(spoof.body));
    assert.equal(spoof.body.error, "TENANT_MISMATCH");
  });

  it("E3 authorization from scopes: a read-only token cannot write -> 403 SCOPE_DENIED", async () => {
    const t = await token("tenant-A", "viewerA", "vw-A");
    const r = await call(base, "POST", "/api/crm/leads", { company: "Nope", email: "n@n.com", source: "web" }, bearer(t));
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error, "SCOPE_DENIED");
    // ...but the same token may read the pipeline.
    const pipe = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(t));
    assert.equal(pipe.status, 200);
  });

  it("E4 authentication fails closed: forged signature -> 401, missing bearer -> 401", async () => {
    const forged = signToken("attacker-secret", { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:write"] }).token;
    const r1 = await call(base, "POST", "/api/crm/leads", { company: "X", email: "x@x.com", source: "web" }, bearer(forged));
    assert.equal(r1.status, 401, JSON.stringify(r1.body));
    assert.equal(r1.body.error, "AUTH_INVALID");

    const r2 = await call(base, "POST", "/api/crm/leads", { tenantId: "tenant-A", company: "X", email: "x@x.com", source: "web" });
    assert.equal(r2.status, 401);
    assert.equal(r2.body.error, "AUTH_REQUIRED");
  });

  it("E5 cross-tenant read isolation (data layer): B cannot read A's lead", async () => {
    const tA = await token("tenant-A", "writerA", "pw-A");
    const tB = await token("tenant-B", "writerB", "pw-B");
    const created = await call(base, "POST", "/api/crm/leads", { company: "SecretCo", email: "s@secret.com", source: "web" }, bearer(tA));
    const id = created.body.view.leadId;
    const spy = await call(base, "GET", `/api/crm/leads/${id}`, undefined, bearer(tB));
    assert.ok(spy.status === 404 || spy.status === 403, `cross-tenant read denied, got ${spy.status}`);
    // And B's pipeline never shows A's lead.
    const pipeB = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(tB));
    assert.ok(!pipeB.body.pipeline.some((p) => p.leadId === id), "no cross-tenant leakage");
  });

  it("E6 the CRM responses are secret-free (no credential/connection material)", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    const created = await call(base, "POST", "/api/crm/leads", { company: "Safe", email: "safe@safe.com", source: "web" }, bearer(t));
    assertNoSecret(created.body, "POST /api/crm/leads (auth on)");
    const pipe = await call(base, "GET", "/api/crm/pipeline", undefined, bearer(t));
    assertNoSecret(pipe.body, "GET /api/crm/pipeline (auth on)");
  });
});

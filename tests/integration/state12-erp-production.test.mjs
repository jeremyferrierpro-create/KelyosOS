// STATE-12 — ERP PRODUCTION CORE HTTP integration tests (server routes).
//
// Boots the SINGLE existing server (startService — the autonomous entrypoint, no
// simulation) and proves the first real production cycle end to end over HTTP:
//   CLIENT -> PROJECT -> WORK(TODO) -> IN_PROGRESS -> DONE -> DELIVERABLE
// reusing the existing CRM (STATE-07) / PROJECT (F41) / COMMERCIAL (STATE-11) driven
// chains, the DataStorePort, RunRegistry and the tenant-gated store. Nothing is mocked:
// every 2xx is produced by the reused authorities; the work -> project anchor and the
// §29 deliverable -> work -> project coherence are read back from real governed records.
// The production routes follow their PROJECT parent's convention (declared tenant +
// actor, no new scope/authority); tenant isolation is enforced by the tenant-gated
// DataStorePort, so a bare identifier can never cross a boundary (§9/§28).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";

const jsonHdr = { "content-type": "application/json" };

async function call(base, method, path, payload) {
  const res = await fetch(base + path, {
    method,
    headers: { ...jsonHdr },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

/** Drive a lead all the way to a CLIENT through the real governed CRM pipeline. */
async function promoteToClient(base, tenant, lead) {
  const created = await call(base, "POST", "/api/crm/leads", { tenantId: tenant, actorId: "agent-1", company: lead.company, email: lead.email, source: lead.source });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.view.leadId;
  await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "agent-1", stage: "QUALIFIED", owner: "alice" });
  await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "agent-1", stage: "OPPORTUNITY", value: 48000, currency: "usd" });
  const converted = await call(base, "POST", `/api/crm/leads/${id}/convert`, { tenantId: tenant, actorId: "agent-1", decision: "APPROVED" });
  assert.equal(converted.status, 200, JSON.stringify(converted.body));
  return id;
}

/** Create + approve a governed PROJECT for a client (reused PROJECT drive). */
async function createApprovedProject(base, tenant, requirement, clientId) {
  const created = await call(base, "POST", "/api/projects", { tenantId: tenant, actorId: "agent-1", requirement, clientId });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const projectId = created.body.view.projectId;
  const validated = await call(base, "POST", `/api/projects/${projectId}/validate`, { tenantId: tenant, actorId: "agent-1", decision: "APPROVED" });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  return projectId;
}

describe("STATE-12 ERP PRODUCTION CORE — PROJET->TRAVAIL->LIVRABLE over HTTP (memory runtime, declared tenant)", () => {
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

  it("P1 full production cycle: project -> work TODO -> IN_PROGRESS -> DONE -> deliverable, links read back", async () => {
    const T = "prod-tenant-1";
    const clientId = await promoteToClient(base, T, { company: "Novacom", email: "contact@novacom.test", source: "referral" });
    const projectId = await createApprovedProject(base, T, "Portail client Novacom", clientId);

    // 1. CREATE a work item (status TODO) anchored to the real governed project.
    const created = await call(base, "POST", `/api/projects/${projectId}/work-items`, { tenantId: T, actorId: "agent-1", title: "Maquettes UI", detail: "3 écrans" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const workId = created.body.view.workId;
    assert.match(workId, /^work_[0-9a-f]{24}$/);
    assert.equal(created.body.view.status, "TODO");
    assert.equal(created.body.view.projectId, projectId, "the work belongs to exactly one project");

    // 2. READ the project's work list back.
    const listed = await call(base, "GET", `/api/projects/${projectId}/work-items?tenantId=${T}`);
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.ok(listed.body.work.some((w) => w.workId === workId));

    // 3. TODO -> IN_PROGRESS -> DONE through the deterministic machine.
    const started = await call(base, "POST", `/api/work-items/${workId}/transition`, { tenantId: T, actorId: "agent-1", to: "IN_PROGRESS" });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.view.status, "IN_PROGRESS");
    const done = await call(base, "POST", `/api/work-items/${workId}/transition`, { tenantId: T, actorId: "agent-1", to: "DONE" });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.view.status, "DONE");

    // 4. A DELIVERABLE referencing the finished work (extended §29 chain coherence).
    const dlv = await call(base, "POST", `/api/projects/${projectId}/deliverables`, {
      tenantId: T, actorId: "agent-1", label: "Maquettes validées", kind: "DOC", reference: "figma://novacom/v1", workId,
    });
    assert.equal(dlv.status, 201, JSON.stringify(dlv.body));
    assert.match(dlv.body.view.deliverableId, /^deliv_[0-9a-f]{24}$/);
    assert.equal(dlv.body.view.projectId, projectId);
    assert.equal(dlv.body.view.workId, workId, "the deliverable links to the real work of the same project");

    // 5. The real counters reflect exactly this state.
    const summary = await call(base, "GET", `/api/production/summary?tenantId=${T}`);
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    assert.equal(summary.body.summary.totalWork, 1);
    assert.equal(summary.body.summary.done, 1);
    assert.equal(summary.body.summary.deliverables, 1);
  });

  it("P2 an illegal transition (DONE -> IN_PROGRESS) is refused 409 WORK_ILLEGAL_TRANSITION, status unchanged", async () => {
    const T = "prod-tenant-2";
    const clientId = await promoteToClient(base, T, { company: "AcmeB", email: "b@acme.test", source: "web" });
    const projectId = await createApprovedProject(base, T, "Projet AcmeB", clientId);
    const created = await call(base, "POST", `/api/projects/${projectId}/work-items`, { tenantId: T, actorId: "agent-1", title: "w" });
    const workId = created.body.view.workId;
    await call(base, "POST", `/api/work-items/${workId}/transition`, { tenantId: T, actorId: "agent-1", to: "IN_PROGRESS" });
    await call(base, "POST", `/api/work-items/${workId}/transition`, { tenantId: T, actorId: "agent-1", to: "DONE" });

    const bad = await call(base, "POST", `/api/work-items/${workId}/transition`, { tenantId: T, actorId: "agent-1", to: "IN_PROGRESS" });
    assert.equal(bad.status, 409, JSON.stringify(bad.body));
    assert.equal(bad.body.error, "WORK_ILLEGAL_TRANSITION");
    const read = await call(base, "GET", `/api/work-items/${workId}?tenantId=${T}`);
    assert.equal(read.body.view.status, "DONE", "a refused move never mutates the record");
  });

  it("P3 a work on a missing/foreign project anchor is refused 409 WORK_PROJECT_INVALID", async () => {
    const T = "prod-tenant-3";
    const r = await call(base, "POST", `/api/projects/run_ghost_project/work-items`, { tenantId: T, actorId: "agent-1", title: "t" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error, "WORK_PROJECT_INVALID");
  });

  it("P4 malformed input: empty title 400, missing tenant 403, missing actor 403", async () => {
    const T = "prod-tenant-4";
    const clientId = await promoteToClient(base, T, { company: "FormCo", email: "f@form.test", source: "web" });
    const projectId = await createApprovedProject(base, T, "Projet FormCo", clientId);
    const empty = await call(base, "POST", `/api/projects/${projectId}/work-items`, { tenantId: T, actorId: "agent-1", title: "   " });
    assert.equal(empty.status, 400, JSON.stringify(empty.body));
    assert.equal(empty.body.error, "WORK_INVALID_TITLE");

    const noTenant = await call(base, "POST", `/api/projects/${projectId}/work-items`, { actorId: "agent-1", title: "t" });
    assert.equal(noTenant.status, 403, JSON.stringify(noTenant.body));
    assert.equal(noTenant.body.error, "TENANT_MISSING");

    const noActor = await call(base, "POST", `/api/projects/${projectId}/work-items`, { tenantId: T, title: "t" });
    assert.equal(noActor.status, 403, JSON.stringify(noActor.body));
    assert.equal(noActor.body.error, "ACTOR_MISSING");
  });

  it("P5 tenant isolation: tenant B can neither create, read nor transition tenant A's work", async () => {
    const A = "prod-tenant-A";
    const B = "prod-tenant-B";
    const clientIdA = await promoteToClient(base, A, { company: "SecretSA", email: "a@secret.test", source: "web" });
    const projectIdA = await createApprovedProject(base, A, "Projet SecretSA", clientIdA);
    const created = await call(base, "POST", `/api/projects/${projectIdA}/work-items`, { tenantId: A, actorId: "agent-1", title: "private" });
    const workId = created.body.view.workId;

    // B cannot anchor a work on A's project.
    const spyCreate = await call(base, "POST", `/api/projects/${projectIdA}/work-items`, { tenantId: B, actorId: "agent-1", title: "x" });
    assert.equal(spyCreate.status, 409, JSON.stringify(spyCreate.body));
    assert.equal(spyCreate.body.error, "WORK_PROJECT_INVALID");

    // B cannot read A's work.
    const spyRead = await call(base, "GET", `/api/work-items/${workId}?tenantId=${B}`);
    assert.equal(spyRead.status, 404, JSON.stringify(spyRead.body));
    assert.equal(spyRead.body.error, "WORK_NOT_FOUND");

    // B cannot transition A's work.
    const spyTr = await call(base, "POST", `/api/work-items/${workId}/transition`, { tenantId: B, actorId: "agent-1", to: "IN_PROGRESS" });
    assert.equal(spyTr.status, 404, JSON.stringify(spyTr.body));

    // B's list of A's project shows nothing (tenant-gated).
    const listB = await call(base, "GET", `/api/projects/${projectIdA}/work-items?tenantId=${B}`);
    assert.ok(!listB.body.work.some((w) => w.workId === workId), "no cross-tenant work leakage");

    // B's summary carries none of A's production.
    const sumB = await call(base, "GET", `/api/production/summary?tenantId=${B}`);
    assert.equal(sumB.body.summary.totalWork, 0);
  });

  it("P6 deliverable coherence: a deliverable cannot reference a work of another project (same tenant)", async () => {
    const T = "prod-tenant-6";
    const cx = await promoteToClient(base, T, { company: "X", email: "x@x.test", source: "web" });
    const pX = await createApprovedProject(base, T, "Projet X", cx);
    const pY = await createApprovedProject(base, T, "Projet Y", cx);
    const workX = await call(base, "POST", `/api/projects/${pX}/work-items`, { tenantId: T, actorId: "agent-1", title: "wx" });
    const bad = await call(base, "POST", `/api/projects/${pY}/deliverables`, { tenantId: T, actorId: "agent-1", label: "l", workId: workX.body.view.workId });
    assert.equal(bad.status, 409, JSON.stringify(bad.body));
    assert.equal(bad.body.error, "DELIVERABLE_WORK_MISMATCH");
  });

  it("P7 idempotence over HTTP: a same-request replay creates ONE work (deterministic id)", async () => {
    const T = "prod-tenant-7";
    const cid = await promoteToClient(base, T, { company: "IdemCo", email: "i@idem.test", source: "web" });
    const projectId = await createApprovedProject(base, T, "Projet IdemCo", cid);
    const payload = { tenantId: T, actorId: "agent-1", traceId: "replay-http-1", title: "Setup" };
    const a = await call(base, "POST", `/api/projects/${projectId}/work-items`, payload);
    const b = await call(base, "POST", `/api/projects/${projectId}/work-items`, payload);
    assert.equal(a.body.view.workId, b.body.view.workId, "same tenant+trace+project+title -> same work");
    const list = await call(base, "GET", `/api/projects/${projectId}/work-items?tenantId=${T}&traceId=replay-http-1`);
    assert.equal(list.body.work.filter((w) => w.title === "Setup").length, 1);
  });

  it("P8 production routes are NOT a new capability posture: /api/hud erp stays NOT_IMPLEMENTED", async () => {
    const hud = await call(base, "GET", "/api/hud");
    assert.equal(hud.status, 200);
    const erp = hud.body.capabilities.find((c) => c.id === "erp");
    assert.equal(erp.state, "NOT_IMPLEMENTED", "STATE-12 does not upgrade the global ERP posture (§25)");
  });
});

// STATE-10 — ERP CORE / CRM->CLIENT->PROJECT INTEGRATION over REAL HTTP (integration).
//
// Boots the SINGLE existing server (startService — the same code as the autonomous
// entrypoint, no simulation) and proves the first transversal ERP flow end to end,
// reusing the existing CRM (STATE-07), PROJECT (F41) authorities and the DataStorePort.
// Nothing is mocked: every 2xx is produced by the reused authorities, and every
// CLIENT<->PROJECT relation is read back from a real governed record.
//
// The three properties the brief makes mandatory:
//   (1) EXECUTABLE full traversal LEAD -> CLIENT -> associated PROJECT -> artifact + proof;
//   (2) FAIL-CLOSED association: a project cannot bind a non-client / unknown id;
//   (3) TENANT ISOLATION: a client id can never traverse a tenant boundary.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";

const jsonHdr = { "content-type": "application/json" };

async function call(base, method, path, payload) {
  const res = await fetch(base + path, {
    method,
    headers: { ...jsonHdr, accept: "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

/** Drive a lead all the way to a CLIENT through the real governed pipeline. */
async function promoteToClient(base, tenant, lead) {
  const created = await call(base, "POST", "/api/crm/leads", { tenantId: tenant, actorId: "agent-1", company: lead.company, email: lead.email, source: lead.source });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.view.leadId;
  await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "agent-1", stage: "QUALIFIED", owner: "alice" });
  await call(base, "POST", `/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "agent-1", stage: "OPPORTUNITY", value: 48000, currency: "usd" });
  const converted = await call(base, "POST", `/api/crm/leads/${id}/convert`, { tenantId: tenant, actorId: "agent-1", decision: "APPROVED" });
  assert.equal(converted.status, 200, JSON.stringify(converted.body));
  assert.equal(converted.body.view.stage, "CLIENT");
  return { clientId: id, contractRef: converted.body.view.contractRef };
}

/** Submit a requirement associated to a client and drive it to EXECUTED. */
async function createAssociatedProject(base, tenant, requirement, clientId) {
  const created = await call(base, "POST", "/api/projects", { tenantId: tenant, actorId: "agent-1", requirement, clientId });
  return created;
}

describe("STATE-10 ERP CORE — CRM->CLIENT->PROJECT on the memory runtime (declared tenant)", () => {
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

  it("E2E1 full traversal: lead -> client -> associated project -> artifact + proof + links read back", async () => {
    const T = "erp-tenant-1";
    const { clientId, contractRef } = await promoteToClient(base, T, { company: "Globex", email: "sales@globex.com", source: "conference" });

    // The client appears in the tenant's CLIENT list (CRM record at stage CLIENT).
    const clients1 = await call(base, "GET", `/api/crm/clients?tenantId=${T}`);
    assert.equal(clients1.status, 200, JSON.stringify(clients1.body));
    assert.ok(clients1.body.clients.some((c) => c.clientId === clientId && c.contractRef === contractRef), "client listed with stable id + contract ref");
    assert.equal(clients1.body.clients.find((c) => c.clientId === clientId).projects.length, 0, "no project linked yet");

    // A PROJECT associated to that client id (the stable leadId, never a name).
    const created = await createAssociatedProject(base, T, "Build the Globex onboarding portal", clientId);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const projectId = created.body.view.projectId;
    assert.equal(created.body.view.clientId, clientId, "the project view carries the association");

    // The association is bound into the hash-bound PROJECT IR metadata (canonical, no new contract).
    const meta = created.body.view.projectIr.payload.metadata;
    assert.equal(meta.clientId, clientId, "association is bound into the PROJECT IR metadata");

    // Approve -> materialize -> EXECUTED + ExecutionProof (real governed run).
    const validated = await call(base, "POST", `/api/projects/${projectId}/validate`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    assert.equal(validated.status, 200, JSON.stringify(validated.body));
    assert.equal(validated.body.view.validationState, "EXECUTED");
    assert.ok(validated.body.view.artifact && validated.body.view.artifact.artifactId, "artifact materialized");
    assert.equal(validated.body.view.clientId, clientId, "association survives the governed lifecycle");

    // GET project resolves the REAL related client (never fabricated).
    const got = await call(base, "GET", `/api/projects/${projectId}?tenantId=${T}`);
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.ok(got.body.client, "the project detail resolves its client");
    assert.equal(got.body.client.clientId, clientId);
    assert.equal(got.body.client.company, "Globex");

    // The CLIENT -> PROJECT link is now visible on the client side (joined by the backend).
    const clients2 = await call(base, "GET", `/api/crm/clients?tenantId=${T}`);
    const linked = clients2.body.clients.find((c) => c.clientId === clientId);
    assert.ok(linked.projects.some((p) => p.projectId === projectId), "the project is linked back to its client");

    // The tenant PROJECT list surfaces the association.
    const list = await call(base, "GET", `/api/projects?tenantId=${T}`);
    assert.equal(list.status, 200);
    const row = list.body.projects.find((p) => p.projectId === projectId);
    assert.ok(row && row.clientId === clientId, "project list carries the client association");
  });

  it("E2E2 project WITHOUT a client stays byte-clean (no association, no regression)", async () => {
    const T = "erp-tenant-2";
    const created = await createAssociatedProject(base, T, "An internal initiative with no client", undefined);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.view.clientId, null, "no client association");
    assert.ok(!("clientId" in created.body.view.projectIr.payload.metadata) || created.body.view.projectIr.payload.metadata.clientId === undefined, "client-less metadata stays clean");
  });

  it("E2E3 fail-closed association: an unknown client id is refused (400 CLIENT_NOT_FOUND)", async () => {
    const T = "erp-tenant-3";
    const bogus = await createAssociatedProject(base, T, "A project pointing at nothing", "lead_000000000000000000000000");
    assert.equal(bogus.status, 400, JSON.stringify(bogus.body));
    assert.equal(bogus.body.error, "CLIENT_NOT_FOUND");
  });

  it("E2E4 fail-closed association: a NON-client CRM record (still a lead) is refused", async () => {
    const T = "erp-tenant-4";
    const lead = await call(base, "POST", "/api/crm/leads", { tenantId: T, actorId: "agent-1", company: "FreshCo", email: "hi@fresh.com", source: "web" });
    assert.equal(lead.status, 201);
    const leadId = lead.body.view.leadId; // stage NEW, not CLIENT
    const assoc = await createAssociatedProject(base, T, "Project linked to a not-yet client", leadId);
    assert.equal(assoc.status, 400, JSON.stringify(assoc.body));
    assert.equal(assoc.body.error, "CLIENT_NOT_FOUND");
  });

  it("E2E5 tenant isolation: tenant B can never associate tenant A's client id", async () => {
    const A = "erp-tenant-A";
    const B = "erp-tenant-B";
    const { clientId } = await promoteToClient(base, A, { company: "SecretCo", email: "s@secret.com", source: "referral" });

    // B tries to link A's client id -> refused (findRun is tenant-bound).
    const cross = await createAssociatedProject(base, B, "Cross-tenant attempt", clientId);
    assert.equal(cross.status, 400, JSON.stringify(cross.body));
    assert.equal(cross.body.error, "CLIENT_NOT_FOUND");

    // B's CLIENT list never shows A's client.
    const clientsB = await call(base, "GET", `/api/crm/clients?tenantId=${B}`);
    assert.ok(!clientsB.body.clients.some((c) => c.clientId === clientId), "no cross-tenant client leakage");
  });
});

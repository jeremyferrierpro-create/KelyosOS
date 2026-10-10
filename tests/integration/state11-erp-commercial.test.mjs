// STATE-11 — ERP COMMERCIAL CORE over REAL HTTP (integration + the mandatory demo).
//
// Boots the SINGLE existing server (startService — the autonomous entrypoint, no
// simulation) and proves the first real commercial cycle end to end:
//   CLIENT -> DEVIS(quote) -> ACCEPTED -> PROJECT -> FACTURE(invoice)
// reusing the existing CRM (STATE-07) / PROJECT (F41) authorities, the DataStorePort,
// ApprovalStore, RunRegistry, ToolPlaneOperator and ExecutionProof. Nothing is mocked:
// every 2xx is produced by the reused authorities; every relation + the money totals are
// read back from a real governed record. Two planes are proven:
//   (1) the §25 demonstration on the MEMORY runtime with edge identity OFF;
//   (2) the same capability behind the REAL edge identity (auth ON): authN / scope /
//       tenant binding / isolation — with NO new authority and NO PostgreSQL.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential, signToken } from "../../services/api/dist/identity.js";

const jsonHdr = { "content-type": "application/json" };
const bearer = (t) => ({ authorization: `Bearer ${t}` });

async function call(base, method, path, payload, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...jsonHdr, ...headers },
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
  assert.equal(converted.body.view.stage, "CLIENT");
  return id;
}

/** Create + approve a governed PROJECT associated to a client (reused PROJECT drive). */
async function createApprovedProject(base, tenant, requirement, clientId) {
  const created = await call(base, "POST", "/api/projects", { tenantId: tenant, actorId: "agent-1", requirement, clientId });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const projectId = created.body.view.projectId;
  const validated = await call(base, "POST", `/api/projects/${projectId}/validate`, { tenantId: tenant, actorId: "agent-1", decision: "APPROVED" });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  return projectId;
}

/* ---------------- (1) the §25 demonstration (memory runtime, auth OFF) ---------------- */
describe("STATE-11 ERP COMMERCIAL CORE — DEVIS->PROJET->FACTURE on the memory runtime (declared tenant)", () => {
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

  it("Q1 full commercial cycle: client -> quote -> send -> accept -> project -> invoice, all links read back", async () => {
    const T = "comm-tenant-1";
    const clientId = await promoteToClient(base, T, { company: "Novacom", email: "contact@novacom.test", source: "referral" });

    // 1. CREATE a DRAFT quote with two lines. Money is authoritative in minor units.
    const lines = [
      { description: "Refonte du site vitrine", quantity: 1, unitPriceMinor: 450000 },
      { description: "Maintenance mensuelle", quantity: 6, unitPriceMinor: 15000 },
    ];
    const created = await call(base, "POST", "/api/quotes", { tenantId: T, actorId: "agent-1", clientId, title: "Devis Novacom 2026", currency: "EUR", lines });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const quoteId = created.body.view.quoteId;
    assert.match(quoteId, /^quote_[0-9a-f]{24}$/);
    assert.equal(created.body.view.status, "DRAFT");
    assert.equal(created.body.view.clientId, clientId);
    assert.equal(created.body.view.totalMinor, 450000 + 90000, "the backend computed quantity x unitPrice");
    assert.equal(created.body.view.lines[1].lineTotalMinor, 90000);

    // 2. EDIT the draft (add a line) -> total recomputed.
    const edited = await call(base, "PATCH", `/api/quotes/${quoteId}`, {
      tenantId: T,
      actorId: "agent-1",
      lines: [...lines, { description: "Audit SEO", quantity: 1, unitPriceMinor: 200000 }],
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.view.totalMinor, 450000 + 90000 + 200000);

    // 3. SEND (DRAFT -> SENT) -> opens the PENDING human approval gating acceptance.
    const sent = await call(base, "POST", `/api/quotes/${quoteId}/send`, { tenantId: T, actorId: "agent-1" });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.view.status, "SENT");
    assert.ok(sent.body.view.acceptanceApprovalId, "the acceptance approval is opened");

    // 4. ACCEPT the consequential commitment -> governed tool execution + ExecutionProof.
    const accepted = await call(base, "POST", `/api/quotes/${quoteId}/decide`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.view.status, "ACCEPTED");
    assert.ok(accepted.body.view.proof, "a real execution proof is present");
    assert.equal(accepted.body.view.proof.finalized, true);
    assert.equal(accepted.body.view.proof.tenantId, T);

    // 5. CREATE + approve a PROJECT for the SAME client, then associate the accepted quote.
    const projectId = await createApprovedProject(base, T, "Portail client Novacom", clientId);
    const assoc = await call(base, "POST", `/api/quotes/${quoteId}/associate-project`, { tenantId: T, actorId: "agent-1", projectId });
    assert.equal(assoc.status, 200, JSON.stringify(assoc.body));
    assert.equal(assoc.body.view.projectId, projectId, "the accepted quote is linked to the project");

    // 6. INVOICE derived from the accepted + associated quote (ISSUED, never PAID).
    const invoice = await call(base, "POST", "/api/invoices", { tenantId: T, actorId: "agent-1", quoteId });
    assert.equal(invoice.status, 201, JSON.stringify(invoice.body));
    const inv = invoice.body.view;
    assert.match(inv.invoiceId, /^inv_[0-9a-f]{24}$/);
    assert.equal(inv.status, "ISSUED");
    assert.equal(inv.quoteId, quoteId);
    assert.equal(inv.projectId, projectId);
    assert.equal(inv.clientId, clientId);
    assert.equal(inv.totalMinor, 450000 + 90000 + 200000, "the invoice conserves the accepted quote total");
    assert.match(inv.internalRef, /^FAC-[0-9a-f]{12}$/);
    assert.match(inv.numberingNote, /not a legal or fiscal number/i, "internal ref is explicitly non-fiscal");

    // 7. READ the invoice back (list + detail).
    const invGet = await call(base, "GET", `/api/invoices/${inv.invoiceId}?tenantId=${T}`);
    assert.equal(invGet.status, 200);
    assert.equal(invGet.body.view.invoiceId, inv.invoiceId);
    const invList = await call(base, "GET", `/api/invoices?tenantId=${T}`);
    assert.ok(invList.body.invoices.some((i) => i.invoiceId === inv.invoiceId));

    // 8. The CLIENT view joins CRM info + PROJECTS + QUOTES + INVOICES (all real).
    const clients = await call(base, "GET", `/api/crm/clients?tenantId=${T}`);
    const client = clients.body.clients.find((c) => c.clientId === clientId);
    assert.ok(client, "the client is listed");
    assert.ok(client.quotes.some((q) => q.quoteId === quoteId && q.status === "ACCEPTED"), "the client's quote is shown");
    assert.ok(client.projects.some((p) => p.projectId === projectId), "the client's project is shown");
    assert.ok(client.invoices.some((i) => i.invoiceId === inv.invoiceId && i.status === "ISSUED"), "the client's invoice is shown");
  });

  it("Q2 money fail-closed: invalid quantity / overflow / currency / empty lines are refused (400)", async () => {
    const T = "comm-tenant-2";
    const clientId = await promoteToClient(base, T, { company: "MoneyCo", email: "m@money.test", source: "web" });
    const baseQuote = { tenantId: T, actorId: "agent-1", clientId, title: "x", currency: "EUR" };

    const zeroQty = await call(base, "POST", "/api/quotes", { ...baseQuote, lines: [{ description: "a", quantity: 0, unitPriceMinor: 100 }] });
    assert.equal(zeroQty.status, 400, JSON.stringify(zeroQty.body));
    assert.equal(zeroQty.body.error, "QUOTE_LINE_INVALID_QUANTITY");

    const floatQty = await call(base, "POST", "/api/quotes", { ...baseQuote, lines: [{ description: "a", quantity: 1.5, unitPriceMinor: 100 }] });
    assert.equal(floatQty.status, 400);
    assert.equal(floatQty.body.error, "QUOTE_LINE_INVALID_QUANTITY");

    const floatPrice = await call(base, "POST", "/api/quotes", { ...baseQuote, lines: [{ description: "a", quantity: 1, unitPriceMinor: 100.5 }] });
    assert.equal(floatPrice.status, 400);
    assert.equal(floatPrice.body.error, "QUOTE_LINE_INVALID_UNIT_PRICE");

    const overflow = await call(base, "POST", "/api/quotes", { ...baseQuote, lines: [{ description: "a", quantity: Number.MAX_SAFE_INTEGER, unitPriceMinor: 10 }] });
    assert.equal(overflow.status, 400);
    assert.equal(overflow.body.error, "QUOTE_AMOUNT_OVERFLOW");

    const badCurrency = await call(base, "POST", "/api/quotes", { ...baseQuote, currency: "EURO", lines: [{ description: "a", quantity: 1, unitPriceMinor: 100 }] });
    assert.equal(badCurrency.status, 400);
    assert.equal(badCurrency.body.error, "QUOTE_INVALID_CURRENCY");

    const empty = await call(base, "POST", "/api/quotes", { ...baseQuote, lines: [] });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error, "QUOTE_EMPTY");
  });

  it("Q3 status machine: accept-before-send, double-send, and editing a non-draft are refused", async () => {
    const T = "comm-tenant-3";
    const clientId = await promoteToClient(base, T, { company: "StateCo", email: "s@state.test", source: "web" });
    const created = await call(base, "POST", "/api/quotes", { tenantId: T, actorId: "agent-1", clientId, title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 1000 }] });
    const quoteId = created.body.view.quoteId;

    // DRAFT -> ACCEPTED is illegal (must be SENT first): no arbitrary frontend transition.
    const earlyAccept = await call(base, "POST", `/api/quotes/${quoteId}/decide`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    assert.equal(earlyAccept.status, 400, JSON.stringify(earlyAccept.body));
    assert.equal(earlyAccept.body.error, "ILLEGAL_TRANSITION");

    const sent = await call(base, "POST", `/api/quotes/${quoteId}/send`, { tenantId: T, actorId: "agent-1" });
    assert.equal(sent.status, 200);

    // SENT -> SENT is illegal (a quote is sent once).
    const resend = await call(base, "POST", `/api/quotes/${quoteId}/send`, { tenantId: T, actorId: "agent-1" });
    assert.equal(resend.status, 400);
    assert.equal(resend.body.error, "ILLEGAL_TRANSITION");

    // A SENT quote is NOT editable as a draft (backend-enforced §18).
    const editSent = await call(base, "PATCH", `/api/quotes/${quoteId}`, { tenantId: T, actorId: "agent-1", lines: [{ description: "b", quantity: 1, unitPriceMinor: 1 }] });
    assert.equal(editSent.status, 409, JSON.stringify(editSent.body));
    assert.equal(editSent.body.error, "QUOTE_NOT_EDITABLE");

    // Accept, then editing an ACCEPTED quote is likewise refused.
    const accepted = await call(base, "POST", `/api/quotes/${quoteId}/decide`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.view.status, "ACCEPTED");
    const editAccepted = await call(base, "PATCH", `/api/quotes/${quoteId}`, { tenantId: T, actorId: "agent-1", title: "hacked" });
    assert.equal(editAccepted.status, 409);
    assert.equal(editAccepted.body.error, "QUOTE_NOT_EDITABLE");
  });

  it("Q4 invoice preconditions: a non-accepted / unassociated quote cannot be invoiced; invoice is idempotent", async () => {
    const T = "comm-tenant-4";
    const clientId = await promoteToClient(base, T, { company: "InvCo", email: "i@inv.test", source: "web" });
    const created = await call(base, "POST", "/api/quotes", { tenantId: T, actorId: "agent-1", clientId, title: "t", currency: "EUR", lines: [{ description: "a", quantity: 2, unitPriceMinor: 1000 }] });
    const quoteId = created.body.view.quoteId;

    // Invoice a DRAFT quote -> refused (must be ACCEPTED).
    const early = await call(base, "POST", "/api/invoices", { tenantId: T, actorId: "agent-1", quoteId });
    assert.equal(early.status, 409, JSON.stringify(early.body));
    assert.equal(early.body.error, "QUOTE_NOT_ACCEPTED");

    // Accept but do NOT associate a project -> invoice needs the project (ordered cycle).
    await call(base, "POST", `/api/quotes/${quoteId}/send`, { tenantId: T, actorId: "agent-1" });
    await call(base, "POST", `/api/quotes/${quoteId}/decide`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    const noProject = await call(base, "POST", "/api/invoices", { tenantId: T, actorId: "agent-1", quoteId });
    assert.equal(noProject.status, 409);
    assert.equal(noProject.body.error, "PROJECT_REQUIRED");

    // Associate then invoice twice -> the SAME invoice (content-addressed idempotence).
    const projectId = await createApprovedProject(base, T, "Projet InvCo", clientId);
    await call(base, "POST", `/api/quotes/${quoteId}/associate-project`, { tenantId: T, actorId: "agent-1", projectId });
    const inv1 = await call(base, "POST", "/api/invoices", { tenantId: T, actorId: "agent-1", quoteId });
    const inv2 = await call(base, "POST", "/api/invoices", { tenantId: T, actorId: "agent-1", quoteId });
    assert.equal(inv1.status, 201);
    assert.equal(inv2.status, 201);
    assert.equal(inv1.body.view.invoiceId, inv2.body.view.invoiceId, "one accepted quote yields at most one invoice");
  });

  it("Q5 tenant isolation: tenant B can neither read, edit nor associate tenant A's quote", async () => {
    const A = "comm-tenant-A";
    const B = "comm-tenant-B";
    const clientIdA = await promoteToClient(base, A, { company: "SecretSA", email: "a@secret.test", source: "web" });
    const created = await call(base, "POST", "/api/quotes", { tenantId: A, actorId: "agent-1", clientId: clientIdA, title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 100 }] });
    const quoteId = created.body.view.quoteId;

    // B cannot read A's quote (tenant-gated getRun -> not found).
    const spy = await call(base, "GET", `/api/quotes/${quoteId}?tenantId=${B}`);
    assert.equal(spy.status, 404, JSON.stringify(spy.body));
    assert.equal(spy.body.error, "QUOTE_NOT_FOUND");

    // B cannot edit / send / decide / associate A's quote.
    assert.equal((await call(base, "PATCH", `/api/quotes/${quoteId}`, { tenantId: B, actorId: "agent-1", title: "x" })).status, 404);
    assert.equal((await call(base, "POST", `/api/quotes/${quoteId}/send`, { tenantId: B, actorId: "agent-1" })).status, 404);
    assert.equal((await call(base, "POST", `/api/quotes/${quoteId}/associate-project`, { tenantId: B, actorId: "agent-1", projectId: "run_whatever" })).status, 404);

    // B cannot create a quote pointing at A's client id (CLIENT_NOT_FOUND, tenant-bound).
    const cross = await call(base, "POST", "/api/quotes", { tenantId: B, actorId: "agent-1", clientId: clientIdA, title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 100 }] });
    assert.equal(cross.status, 400, JSON.stringify(cross.body));
    assert.equal(cross.body.error, "CLIENT_NOT_FOUND");

    // B's quote list never shows A's quote.
    const listB = await call(base, "GET", `/api/quotes?tenantId=${B}`);
    assert.ok(!listB.body.quotes.some((q) => q.quoteId === quoteId), "no cross-tenant quote leakage");
  });

  it("Q6 cross-client coherence: an accepted quote cannot be tied to another client's project", async () => {
    const T = "comm-tenant-6";
    const clientX = await promoteToClient(base, T, { company: "X", email: "x@x.test", source: "web" });
    const clientY = await promoteToClient(base, T, { company: "Y", email: "y@y.test", source: "web" });
    const created = await call(base, "POST", "/api/quotes", { tenantId: T, actorId: "agent-1", clientId: clientX, title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 100 }] });
    const quoteId = created.body.view.quoteId;
    await call(base, "POST", `/api/quotes/${quoteId}/send`, { tenantId: T, actorId: "agent-1" });
    await call(base, "POST", `/api/quotes/${quoteId}/decide`, { tenantId: T, actorId: "agent-1", decision: "APPROVED" });
    // A project owned by client Y (same tenant, different client) must NOT associate to X's quote.
    const projectY = await createApprovedProject(base, T, "Projet Y", clientY);
    const bad = await call(base, "POST", `/api/quotes/${quoteId}/associate-project`, { tenantId: T, actorId: "agent-1", projectId: projectY });
    assert.equal(bad.status, 409, JSON.stringify(bad.body));
    assert.equal(bad.body.error, "PROJECT_CLIENT_MISMATCH");
  });
});

/* ---------------- (2) the commercial core behind the REAL edge identity (auth ON) ---------------- */
describe("STATE-11 — commercial core behind edge identity (auth on): authN / scope / tenant binding", () => {
  const SECRET = "state11-commercial-integration-secret";
  const users = [
    { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["crm:write", "crm:read"] },
    { tenantId: "tenant-A", actorId: "viewerA", passwordHash: hashCredential("vw-A"), scopes: ["crm:read"] },
    { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["crm:write", "crm:read"] },
  ];
  let svc;
  let base;
  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users } });
    base = `http://127.0.0.1:${svc.port}`;
  });
  after(() => svc.server.close());

  const token = async (tenant, actor, pw) => (await call(base, "POST", "/api/auth/token", { tenantId: tenant, actorId: actor, password: pw })).body.token;

  /** Create a client over HTTP for the authenticated identity (tenant from the token). */
  async function makeClient(t, company, email) {
    const created = await call(base, "POST", "/api/crm/leads", { company, email, source: "web" }, bearer(t));
    const id = created.body.view.leadId;
    await call(base, "POST", `/api/crm/leads/${id}/advance`, { stage: "QUALIFIED", owner: "alice" }, bearer(t));
    await call(base, "POST", `/api/crm/leads/${id}/advance`, { stage: "OPPORTUNITY", value: 48000, currency: "usd" }, bearer(t));
    await call(base, "POST", `/api/crm/leads/${id}/convert`, { decision: "APPROVED" }, bearer(t));
    return id;
  }

  it("S1 unauthenticated is refused: missing bearer -> 401, forged signature -> 401", async () => {
    const r1 = await call(base, "POST", "/api/quotes", { tenantId: "tenant-A", clientId: "x", title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 1 }] });
    assert.equal(r1.status, 401, JSON.stringify(r1.body));
    assert.equal(r1.body.error, "AUTH_REQUIRED");

    const forged = signToken("attacker-secret", { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:write"] }).token;
    const r2 = await call(base, "POST", "/api/quotes", { clientId: "x", title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 1 }] }, bearer(forged));
    assert.equal(r2.status, 401, JSON.stringify(r2.body));
  });

  it("S2 authorization from scopes: a read-only token cannot write a quote (403) but may read the list", async () => {
    const t = await token("tenant-A", "viewerA", "vw-A");
    const w = await call(base, "POST", "/api/quotes", { clientId: "x", title: "t", currency: "EUR", lines: [] }, bearer(t));
    assert.equal(w.status, 403, JSON.stringify(w.body));
    assert.equal(w.body.error, "SCOPE_DENIED");
    const r = await call(base, "GET", "/api/quotes", undefined, bearer(t));
    assert.equal(r.status, 200);
  });

  it("S3 tenant spoofing: authenticated A declaring tenant B -> 403 TENANT_MISMATCH", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    const spoof = await call(base, "POST", "/api/quotes", { tenantId: "tenant-B", clientId: "x", title: "t", currency: "EUR", lines: [{ description: "a", quantity: 1, unitPriceMinor: 1 }] }, bearer(t));
    assert.equal(spoof.status, 403, JSON.stringify(spoof.body));
    assert.equal(spoof.body.error, "TENANT_MISMATCH");
  });

  it("S4 authenticated happy path: the quote tenant is bound from the token, never from the body", async () => {
    const t = await token("tenant-A", "writerA", "pw-A");
    const clientId = await makeClient(t, "AuthCo", "auth@auth.test");
    const created = await call(base, "POST", "/api/quotes", { clientId, title: "Devis AuthCo", currency: "EUR", lines: [{ description: "site", quantity: 1, unitPriceMinor: 300000 }] }, bearer(t));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.view.tenantId, "tenant-A", "tenant comes from the authenticated identity");
    const quoteId = created.body.view.quoteId;
    await call(base, "POST", `/api/quotes/${quoteId}/send`, {}, bearer(t));
    const accepted = await call(base, "POST", `/api/quotes/${quoteId}/decide`, { decision: "APPROVED" }, bearer(t));
    assert.equal(accepted.body.view.status, "ACCEPTED");
    assert.equal(accepted.body.view.proof.tenantId, "tenant-A");
  });
});

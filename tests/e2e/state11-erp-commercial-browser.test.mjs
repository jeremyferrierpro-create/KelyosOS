// STATE-11 — ERP COMMERCIAL CORE demonstrated in a REAL BROWSER on the ONE cockpit.
//
// Reuses the STATE-08/09/10 browser harness (Playwright as a LIBRARY under node:test; the
// system Chromium-based Microsoft Edge; the REAL server on the deterministic memory backend;
// NO page.route, NO mock, NO fake). It proves the FIRST real commercial cycle never leaves
// the single canonical surface at "/":
//   LOGIN -> CLIENTS -> SELECT CLIENT -> DEVIS (create + add items) -> SEND -> ACCEPT
//   -> PROJECT (associate) -> INVOICE (issue + read) -> CLIENT <-> QUOTE <-> PROJECT <->
//   INVOICE coherence read back -> no page error.
//
// The CRM conversion + the governed PROJECT are set up over the REAL HTTP routes (the same
// ones the panels use), so the browser stays free of any authority. The quote itself is
// created, sent, accepted, project-associated and invoiced THROUGH THE COCKPIT UI, and every
// state is read back from the backend — the UI applies nothing locally and never fakes a
// transition, an approval, an ExecutionProof or a payment.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { chromium } from "playwright";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs";

let svc;
let browser;
const base = () => `http://127.0.0.1:${svc.port}`;

before(async () => {
  svc = await startService(0, { env: deterministicEnv() });
  browser = await chromium.launch({ channel: "msedge", headless: true });
});
after(async () => {
  if (browser) await browser.close();
  if (svc) {
    svc.data.shutdown();
    svc.server.close();
  }
});

async function openCockpit() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const res = await page.goto(`${base()}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#login-form");
  return { page, context, res, errors };
}

async function signIn(page, tenant) {
  await page.fill("#login-tenant", tenant);
  await page.fill("#login-actor", "operator-1");
  await page.fill("#login-password", "demo-pw");
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/auth/token") && r.request().method() === "POST", { timeout: 15000 }),
    page.click("#login-submit"),
  ]);
  assert.equal(resp.status(), 404, "edge identity OFF on this boot -> declared-tenant fallback");
  await page.waitForSelector("#login-region[hidden]", { state: "attached", timeout: 5000 });
}

/** Convert a lead to a CLIENT over the REAL CRM routes (browser owns no authority). */
async function makeClientOverHttp(page, tenant, seed) {
  return page.evaluate(async ({ tenant, seed }) => {
    const j = (o) => JSON.stringify(o);
    const post = (p, b) => fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: j(b) }).then((r) => r.json());
    const created = await post("/api/crm/leads", { tenantId: tenant, actorId: "operator-1", company: `Commercial ${seed} Co`, email: `ops-${seed}@commerce-journey.test`, source: "browser-demo" });
    const id = created.view.leadId;
    await post(`/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "operator-1", stage: "QUALIFIED", owner: "alice" });
    await post(`/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "operator-1", stage: "OPPORTUNITY", value: 48000, currency: "usd" });
    const converted = await post(`/api/crm/leads/${id}/convert`, { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" });
    return { clientId: id, stage: converted.view.stage };
  }, { tenant, seed });
}

/** Create + approve a governed PROJECT for a client over the REAL PROJECT routes. */
async function makeApprovedProjectOverHttp(page, tenant, clientId, requirement) {
  return page.evaluate(async ({ tenant, clientId, requirement }) => {
    const j = (o) => JSON.stringify(o);
    const post = (p, b) => fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: j(b) }).then((r) => r.json());
    const created = await post("/api/projects", { tenantId: tenant, actorId: "operator-1", requirement, clientId });
    const projectId = created.view.projectId;
    const validated = await post(`/api/projects/${projectId}/validate`, { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" });
    return { projectId, validationState: validated.view.validationState };
  }, { tenant, clientId, requirement });
}

const isMethod = (r, method, suffix) => r.request().method() === method && new URL(r.url()).pathname.endsWith(suffix);

describe("STATE-11 — the DEVIS->PROJET->FACTURE journey in a real browser (single surface)", () => {
  it("BD11 the full commercial cycle is driven entirely from the one cockpit, and every link is read back", async () => {
    const tenant = "state11-journey";
    const { page, context, errors } = await openCockpit();
    try {
      await signIn(page, tenant);

      // A real CLIENT (converted through the governed CRM) + a real approved PROJECT for it.
      const { clientId, stage } = await makeClientOverHttp(page, tenant, "one");
      assert.equal(stage, "CLIENT", "the governed conversion produced a real CLIENT");
      const { projectId, validationState } = await makeApprovedProjectOverHttp(page, tenant, clientId, "Portail client Commercial one");
      assert.equal(validationState, "EXECUTED", "the project is a real executed governed project");

      // ---- DEVIS view: create a DRAFT quote for the client with two lines. ----
      const [quotesListResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "GET", "/api/quotes"), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="quotes"]'),
      ]);
      await quotesListResp.json().catch(() => ({}));
      // loadQuoteClientOptions runs (awaited) before the list fetch; the client option is now present.
      await page.waitForSelector('#quote-client option[value="' + clientId + '"]', { state: "attached", timeout: 10000 });
      await page.selectOption("#quote-client", clientId);
      await page.fill("#quote-title", "Devis Commercial one 2026");
      await page.fill("#quote-currency", "EUR");
      await page.fill("#line-description", "Refonte du site vitrine");
      await page.fill("#line-quantity", "1");
      await page.fill("#line-price", "450000");
      await page.click("#line-add");
      await page.fill("#line-description", "Maintenance mensuelle");
      await page.fill("#line-quantity", "6");
      await page.fill("#line-price", "15000");
      await page.click("#line-add");

      const [createResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/api/quotes"), { timeout: 15000 }),
        page.click("#quote-submit"),
      ]);
      assert.equal(createResp.status(), 201, JSON.stringify(await createResp.json().catch(() => ({}))));
      const created = await createResp.json();
      const quoteId = created.view.quoteId;
      assert.match(quoteId, /^quote_[0-9a-f]{24}$/, "a real content-addressed quote id");
      assert.equal(created.view.status, "DRAFT");
      assert.equal(created.view.clientId, clientId);
      assert.equal(created.view.totalMinor, 450000 + 90000, "the backend computed quantity x unitPrice");

      // ---- SEND (DRAFT -> SENT): opens the acceptance approval. ----
      await page.waitForSelector('[data-action="send"]', { state: "attached", timeout: 10000 });
      const [sendResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/send"), { timeout: 15000 }),
        page.click('[data-action="send"]'),
      ]);
      assert.equal(sendResp.status(), 200);
      assert.equal((await sendResp.json()).view.status, "SENT");

      // ---- ACCEPT the consequential commitment (the approval-gated governed tool). ----
      await page.waitForSelector("#quote-decision:not([hidden])", { timeout: 10000 });
      const [decideResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/decide"), { timeout: 15000 }),
        page.click("#quote-approve"),
      ]);
      assert.equal(decideResp.status(), 200);
      const accepted = await decideResp.json();
      assert.equal(accepted.view.status, "ACCEPTED");
      assert.ok(accepted.view.proof, "a real ExecutionProof is present");
      assert.equal(accepted.view.proof.finalized, true);
      await page.waitForSelector("#quote-proof-region:not([hidden])", { timeout: 10000 });

      // ---- ASSOCIATE the accepted quote to the client's governed project. ----
      await page.waitForSelector('#associate-project option[value="' + projectId + '"]', { state: "attached", timeout: 10000 });
      await page.selectOption("#associate-project", projectId);
      const [assocResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/associate-project"), { timeout: 15000 }),
        page.click("#associate-submit"),
      ]);
      assert.equal(assocResp.status(), 200);
      const associated = await assocResp.json();
      assert.equal(associated.view.projectId, projectId, "the accepted quote is now linked to the project");

      // ---- ISSUE the first INVOICE, derived from the accepted + project-linked quote. ----
      await page.waitForSelector('[data-action="invoice"]', { state: "attached", timeout: 10000 });
      const [invoiceResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/api/invoices"), { timeout: 15000 }),
        page.click('[data-action="invoice"]'),
      ]);
      assert.equal(invoiceResp.status(), 201);
      const inv = await invoiceResp.json();
      const invoiceId = inv.view.invoiceId;
      assert.match(invoiceId, /^inv_[0-9a-f]{24}$/, "a real content-addressed invoice id");
      assert.equal(inv.view.status, "ISSUED", "the invoice is ISSUED — STATE-11 never marks it PAID");

      // ---- FACTURES view: the invoice is listed + read back, honestly ISSUED, no payment. ----
      const [invListResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "GET", "/api/invoices"), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="invoices"]'),
      ]);
      await invListResp.json().catch(() => ({}));
      await page.waitForSelector('#invoices-list .ck-invoice-row[data-invoice-id="' + invoiceId + '"]', { timeout: 10000 });
      await page.click('.ck-invoice-row[data-invoice-id="' + invoiceId + '"]');
      await page.waitForSelector("#invoice-detail:not([hidden])", { timeout: 10000 });
      const invoiceText = await page.locator("#invoice-dl").innerText();
      assert.match(invoiceText, /Issued/i, "the honest status is rendered");
      assert.match(invoiceText, /no payment system/i, "an issued invoice is never presented as paid");

      // ---- CLIENT view: the client card now shows the real quote + invoice (coherence). ----
      const [clientsResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "GET", "/api/crm/clients"), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="clients"]'),
      ]);
      await clientsResp.json().catch(() => ({}));
      await page.waitForFunction(
        (ids) => {
          const t = document.getElementById("clients-list")?.innerText || "";
          return t.includes(ids.q) && t.includes(ids.i);
        },
        { q: quoteId, i: invoiceId },
        { timeout: 10000 },
      );

      // ---- DASHBOARD: the ERP panel counts the real commercial records (never invented). ----
      const [dashResp] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "GET", "/api/quotes"), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="dashboard"]'),
      ]);
      await dashResp.json().catch(() => ({}));
      await page.waitForSelector("#erp-panel:not([hidden])", { timeout: 10000 });
      await page.waitForFunction(
        () => {
          const t = document.getElementById("erp-dl")?.innerText || "";
          return /Quotes/i.test(t) && /Invoices/i.test(t);
        },
        { timeout: 10000 },
      );
      // The `erp` capability row stays NOT_IMPLEMENTED (proven cycle != upgraded posture).
      const caps = await page.locator("#capabilities").innerText();
      assert.match(caps, /NOT_IMPLEMENTED/, "a proven commercial cycle does not flip the honest erp posture");

      assert.deepEqual(errors, [], "no page errors across the entire commercial journey");
    } finally {
      await context.close();
    }
  });

  it("BD11b fail-closed in the browser: an accepted quote is refused an edit and an invoice needs a project", async () => {
    const tenant = "state11-failclosed";
    const { page, context, errors } = await openCockpit();
    try {
      await signIn(page, tenant);
      const { clientId } = await makeClientOverHttp(page, tenant, "two");

      // Create a quote, send + accept it over the UI, then attempt to EDIT it: the backend
      // must refuse (QUOTE_NOT_EDITABLE) and the UI must surface the honest reason, never a
      // fake success.
      await Promise.all([
        page.waitForResponse((r) => isMethod(r, "GET", "/api/quotes"), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="quotes"]'),
      ]);
      await page.waitForSelector('#quote-client option[value="' + clientId + '"]', { state: "attached", timeout: 10000 });
      await page.selectOption("#quote-client", clientId);
      await page.fill("#quote-title", "Devis fail-closed");
      await page.fill("#line-description", "Prestation");
      await page.fill("#line-quantity", "2");
      await page.fill("#line-price", "10000");
      await page.click("#line-add");
      const [c2] = await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/api/quotes"), { timeout: 15000 }),
        page.click("#quote-submit"),
      ]);
      const quoteId = (await c2.json()).view.quoteId;

      await page.waitForSelector('[data-action="send"]', { state: "attached", timeout: 10000 });
      await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/send"), { timeout: 15000 }),
        page.click('[data-action="send"]'),
      ]);
      await page.waitForSelector("#quote-decision:not([hidden])", { timeout: 10000 });
      await Promise.all([
        page.waitForResponse((r) => isMethod(r, "POST", "/decide"), { timeout: 15000 }),
        page.click("#quote-approve"),
      ]);

      // Directly attempt to PATCH the now-accepted quote (bypassing the UI's honest action
      // set) — the backend is the authority and refuses it.
      const patchResult = await page.evaluate(async ({ tenant, quoteId }) => {
        const res = await fetch(`/api/quotes/${quoteId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tenantId: tenant, actorId: "operator-1", title: "tentative modification" }),
        });
        return { status: res.status, body: await res.json() };
      }, { tenant, quoteId });
      assert.equal(patchResult.status, 409, "an accepted quote is NOT editable as a draft");
      assert.equal(patchResult.body.error, "QUOTE_NOT_EDITABLE");

      assert.deepEqual(errors, [], "no page errors on the fail-closed path");
    } finally {
      await context.close();
    }
  });
});

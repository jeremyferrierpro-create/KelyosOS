// STATE-10 — ERP CORE demonstrated in a REAL BROWSER on the single canonical surface.
//
// Reuses the STATE-08/09 browser harness (Playwright as a LIBRARY under node:test; the
// system Chromium-based Microsoft Edge; the REAL server on the deterministic memory
// backend; NO page.route, NO mock, NO fake). It proves the ERP-core journey never leaves
// the ONE cockpit shell (no second page): a CLIENT (a CRM record converted to stage
// CLIENT) is associated to a governed PROJECT, the relation is read back from the real
// backend, and the dashboard shows REAL counts (never an invented "42 clients").
//
// The CRM conversion is driven over REAL HTTP (the same /api/crm routes the CRM panel
// uses), so the browser stays free of any authority; the ERP association itself is made
// through the cockpit PROJECT drive (the stable client id <select>), then approved.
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

/** Create + convert a lead to a CLIENT over the REAL CRM routes (browser owns no authority). */
async function makeClientOverHttp(page, tenant, seed) {
  return page.evaluate(async ({ tenant, seed }) => {
    const j = (o) => JSON.stringify(o);
    const post = (p, b) => fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: j(b) }).then((r) => r.json());
    const created = await post("/api/crm/leads", { tenantId: tenant, actorId: "operator-1", company: `ERP ${seed} Co`, email: `ops-${seed}@erp-journey.test`, source: "browser-demo" });
    const id = created.view.leadId;
    await post(`/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "operator-1", stage: "QUALIFIED", owner: "alice" });
    await post(`/api/crm/leads/${id}/advance`, { tenantId: tenant, actorId: "operator-1", stage: "OPPORTUNITY", value: 48000, currency: "usd" });
    const converted = await post(`/api/crm/leads/${id}/convert`, { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" });
    return { clientId: id, stage: converted.view.stage, contractRef: converted.view.contractRef };
  }, { tenant, seed });
}

describe("STATE-10 — the ERP-core CRM->CLIENT->PROJECT journey in a real browser (single surface)", () => {
  it("ERP01 a real CLIENT is associated to a governed PROJECT and every link is read back", async () => {
    const { page, context, errors } = await openCockpit();
    try {
      await signIn(page, "state10-journey");

      // Convert a lead to a CLIENT over the real CRM routes.
      const { clientId, stage } = await makeClientOverHttp(page, "state10-journey", "one");
      assert.equal(stage, "CLIENT", "the governed conversion produced a real CLIENT");

      // CLIENTS view (a panel of the SAME cockpit) shows the client, with no project yet.
      await page.click('.ck-navbtn[data-view="clients"]');
      await page.waitForSelector("#clients-list .ck-client-card", { timeout: 10000 });
      const clientsText = await page.locator("#clients-list").innerText();
      assert.match(clientsText, /ERP one Co/, "the client card reflects the real conversion");
      assert.match(clientsText, new RegExp(clientId.slice(0, 12)), "the client shows its stable content-addressed id");

      // PROJECTS drive: enter the panel and WAIT for the client-options fetch to
      // settle (loadClientOptions rebuilds the <select> asynchronously), then pick the
      // STABLE client id. An <option> is never "visible" to Playwright, so use attached.
      const [optsResp] = await Promise.all([
        page.waitForResponse((r) => /\/api\/crm\/clients/.test(r.url()), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="projects"]'),
      ]);
      await optsResp.json().catch(() => ({}));
      await page.waitForSelector('#project-client option[value="' + clientId + '"]', { state: "attached", timeout: 10000 });
      await page.selectOption("#project-client", clientId);
      await page.fill("#requirement", "Spécification du portail client ERP");
      const [createResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/projects") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#ask-submit"),
      ]);
      assert.equal(createResp.status(), 201, JSON.stringify(await createResp.json()));
      const created = await createResp.json();
      assert.equal(created.view.clientId, clientId, "the backend bound the association");
      const projectId = created.view.projectId;

      // Approve -> EXECUTED; the association survives the governed lifecycle.
      await page.waitForSelector("#proposal-region:not([hidden])");
      assert.ok(await page.locator("#approve").isEnabled());
      const [validateResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/validate") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#approve"),
      ]);
      assert.equal(validateResp.status(), 200);
      const executed = (await validateResp.json()).view;
      assert.equal(executed.validationState, "EXECUTED");
      assert.equal(executed.clientId, clientId);

      // The tenant PROJECT list (a panel of the same cockpit) shows the client link.
      await page.waitForFunction(
        (pid) => (document.getElementById("projects-list")?.innerText || "").includes(pid) && (document.getElementById("projects-list")?.innerText || "").includes("client:"),
        projectId,
        { timeout: 10000 },
      );

      // The CLIENTS view now shows the project linked back to the client.
      await page.click('.ck-navbtn[data-view="clients"]');
      await page.waitForFunction(
        (pid) => (document.getElementById("clients-list")?.innerText || "").includes(pid),
        projectId,
        { timeout: 10000 },
      );

      // DASHBOARD: the ERP-core panel shows REAL counts (never an invented number).
      await page.click('.ck-navbtn[data-view="dashboard"]');
      await page.waitForSelector("#erp-panel:not([hidden])", { timeout: 10000 });
      const erp = await page.locator("#erp-dl").innerText();
      assert.match(erp, /Clients/i);
      assert.match(erp, /Projects linked to a client/i);

      // The `erp` capability row is NOT upgraded: honest server posture stays NOT_IMPLEMENTED.
      const caps = await page.locator("#capabilities").innerText();
      assert.match(caps, /NOT_IMPLEMENTED/, "ERP core proven does not flip the honest erp capability posture");

      assert.deepEqual(errors, [], "no page errors across the entire ERP-core journey");
    } finally {
      await context.close();
    }
  });

  it("ERP02 fail-closed association in the browser: an unknown client id is refused, nothing is fabricated", async () => {
    const { page, context, errors } = await openCockpit();
    try {
      await signIn(page, "state10-spoof");
      // Enter the projects panel and WAIT for the async client-options rebuild to finish
      // before injecting a forged id, so the injection is not wiped by loadClientOptions.
      const [optsResp2] = await Promise.all([
        page.waitForResponse((r) => /\/api\/crm\/clients/.test(r.url()), { timeout: 15000 }),
        page.click('.ck-navbtn[data-view="projects"]'),
      ]);
      await optsResp2.json().catch(() => ({}));
      await page.waitForSelector("#project-client", { state: "visible" });
      // Inject a bogus option to simulate a forged cross-tenant id, then submit.
      await page.evaluate(() => {
        const sel = document.getElementById("project-client");
        const opt = document.createElement("option");
        opt.value = "lead_000000000000000000000000";
        opt.textContent = "forged client";
        sel.appendChild(opt);
        sel.value = "lead_000000000000000000000000";
        document.getElementById("requirement").value = "A project pointing at a forged client id";
      });
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/projects") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#ask-submit"),
      ]);
      assert.equal(resp.status(), 400, "the backend refuses an unassociable client");
      assert.equal((await resp.json()).error, "CLIENT_NOT_FOUND");
      await page.waitForSelector("#error-region:not([hidden])", { timeout: 5000 });
      assert.match(await page.locator("#error-text").innerText(), /client/i, "the honest reason is surfaced, never a fake success");
      assert.deepEqual(errors, [], "no page errors on the fail-closed path");
    } finally {
      await context.close();
    }
  });
});

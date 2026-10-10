// STATE-13 — PRODUCT PREVIEW observed in a REAL BROWSER (Playwright + system Edge).
//
// This is the STATE-13 regression guard, not a new business capability. It reuses the exact
// STATE-08/09/10/11/12 cockpit harness (node:test + playwright, the REAL server on the
// deterministic memory backend via deterministicEnv, NO page.route, NO mock, NO fake). The
// full ERP journey (CRM lead -> CLIENT -> governed PROJECT -> QUOTE -> SEND -> ACCEPT ->
// ASSOCIATE -> INVOICE -> WORK TODO->IN_PROGRESS->DONE -> DELIVERABLE) is produced through the
// REAL HTTP routes (the browser owns no authority), then EVERY canonical view is opened in the
// actual cockpit DOM and the read models are read back from the backend.
//
// It locks the three real defects STATE-13 found and fixed:
//   * PP-1 the dashboard shows COHERENT SINGLE counts for one real flow (the read-model
//          double-count over two runs per entity is gone — it used to read CLIENTS 2 / QUOTES 2).
//   * PP-1 the cockpit leaves NO browser error at all: pageerror, console.error AND failed
//          same-origin subresources (this is the guard that catches a missing /favicon.ico).
//   * PP-2 at a 390px viewport the top nav WRAPS instead of overflowing horizontally, so the
//          last tab stays reachable without side-scrolling.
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

/**
 * Watch every signal that would make the product preview unclean. The declared-tenant boot
 * answers the edge-token probe with 404 BY DESIGN (STATE-08 fallback), so that single route is
 * excluded; any other same-origin >=400 response, failed request, page error or console error is
 * a real product defect (e.g. a missing favicon surfaces here, never as a pageerror).
 */
function attachErrorWatch(page, errors) {
  page.on("pageerror", (e) => errors.push(`pageerror: ${String(e)}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const loc = m.location() || {};
    let path = "";
    try {
      path = loc.url ? new URL(loc.url).pathname : "";
    } catch {
      /* location may be a non-URL source */
    }
    // The declared-tenant fallback probe (POST /api/auth/token -> 404) is logged by Chromium as
    // a generic "Failed to load resource" console error. It is BY DESIGN, not a product defect.
    if (path === "/api/auth/token") return;
    errors.push(`console.error: ${m.text()}${path ? ` [${path}]` : ""}`);
  });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.origin !== base()) return;
    if (u.pathname === "/api/auth/token") return;
    if (r.status() >= 400) errors.push(`http ${r.status()}: ${u.pathname}`);
  });
  page.on("requestfailed", (rq) => {
    const u = new URL(rq.url());
    if (u.origin === base()) errors.push(`requestfailed: ${u.pathname}`);
  });
}

async function openCockpit(viewport) {
  const context = viewport ? await browser.newContext({ viewport }) : await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  attachErrorWatch(page, errors);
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

/** Produce the ENTIRE ERP journey through the REAL routes; the browser applies no authority. */
async function seedFullJourney(page, tenant) {
  return page.evaluate(async ({ tenant }) => {
    const post = (p, b) =>
      fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
    const lead = await post("/api/crm/leads", { tenantId: tenant, actorId: "operator-1", company: "Preview Agency Co", email: "ops@preview-journey.test", source: "STATE-13 preview" });
    const leadId = lead.view.leadId;
    await post(`/api/crm/leads/${leadId}/advance`, { tenantId: tenant, actorId: "operator-1", stage: "QUALIFIED", owner: "dana" });
    await post(`/api/crm/leads/${leadId}/advance`, { tenantId: tenant, actorId: "operator-1", stage: "OPPORTUNITY", value: 24000, currency: "eur" });
    await post(`/api/crm/leads/${leadId}/convert`, { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" });

    const proj = await post("/api/projects", { tenantId: tenant, actorId: "operator-1", requirement: "Preview portal", clientId: leadId });
    const projectId = proj.view.projectId;
    await post(`/api/projects/${projectId}/validate`, { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" });

    const quote = await post("/api/quotes", { tenantId: tenant, actorId: "operator-1", clientId: leadId, title: "Preview quote", currency: "EUR", lines: [{ description: "Build", quantity: 2, unitPriceMinor: 50000 }] });
    const quoteId = quote.view.quoteId;
    await post(`/api/quotes/${quoteId}/send`, { tenantId: tenant, actorId: "operator-1" });
    await post(`/api/quotes/${quoteId}/decide`, { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" });
    await post(`/api/quotes/${quoteId}/associate-project`, { tenantId: tenant, actorId: "operator-1", projectId });

    const inv = await post("/api/invoices", { tenantId: tenant, actorId: "operator-1", quoteId });

    const work = await post(`/api/projects/${projectId}/work-items`, { tenantId: tenant, actorId: "operator-1", title: "Build landing", detail: "front + back" });
    const workId = work.view.workId;
    await post(`/api/work-items/${workId}/transition`, { tenantId: tenant, actorId: "operator-1", to: "IN_PROGRESS" });
    await post(`/api/work-items/${workId}/transition`, { tenantId: tenant, actorId: "operator-1", to: "DONE" });
    await post(`/api/projects/${projectId}/deliverables`, { tenantId: tenant, actorId: "operator-1", label: "Live site", kind: "PAGE", reference: "https://preview.test/live", workId });

    return { leadId, projectId, quoteId, invoiceId: inv.view.invoiceId, workId };
  }, { tenant });
}

async function gotoView(page, view) {
  await page.click(`.ck-navbtn[data-view="${view}"]`);
  await page.waitForSelector(`#${view}-view:not([hidden])`, { timeout: 10000 });
  await page.waitForTimeout(250);
}

/** Read the dashboard ERP <dl> into a {label -> value} map (raw textContent, not CSS-cased). */
async function readErpPairs(page) {
  return page.$$eval("#erp-dl > dt", (dts) => {
    const o = {};
    for (const dt of dts) o[dt.textContent.trim()] = dt.nextElementSibling ? dt.nextElementSibling.textContent.trim() : "";
    return o;
  });
}

describe("STATE-13 — the product preview observed on the single cockpit surface", () => {
  it("PP-1 the full journey is coherent, counts each real entity exactly once, and no browser error is left", async () => {
    const tenant = "state13-preview";
    const { page, context, errors } = await openCockpit({ width: 1440, height: 900 });
    try {
      await signIn(page, tenant);
      const ids = await seedFullJourney(page, tenant);
      assert.match(ids.quoteId, /^quote_[0-9a-f]{24}$/);
      assert.match(ids.invoiceId, /^inv_[0-9a-f]{24}$/);

      // Visit every canonical view in the real DOM (this is exactly what the screenshots capture).
      await gotoView(page, "dashboard");
      await gotoView(page, "crm");
      await gotoView(page, "clients");
      await gotoView(page, "quotes");
      await gotoView(page, "invoices");
      await gotoView(page, "settings");

      // Projects: open the governed project so the production region renders (work + deliverable).
      await gotoView(page, "projects");
      await page.fill("#project-id", ids.projectId);
      await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname.includes(`/api/projects/${ids.projectId}`), { timeout: 10000 }),
        page.click("#project-submit"),
      ]);
      await page.waitForSelector("#production-region:not([hidden])", { timeout: 10000 });
      await page.waitForSelector(`#work-list [data-work-id="${ids.workId}"] [data-state="DONE"]`, { timeout: 10000 });
      await page.waitForSelector("#deliverables-list .ck-deliverable-row", { timeout: 10000 });

      // Double-count regression: ONE real flow must read as ONE of each on the dashboard.
      // Labels are matched dash-agnostically (the source uses em-dashes).
      await gotoView(page, "dashboard");
      await page.waitForSelector("#erp-panel:not([hidden])", { timeout: 10000 });
      const erp = await readErpPairs(page);
      const findVal = (pred) => {
        for (const [k, v] of Object.entries(erp)) if (pred(k)) return v;
        return undefined;
      };
      assert.equal(findVal((k) => k === "Clients"), "1", `one converted client, projected once (not 2). erp=${JSON.stringify(erp)}`);
      assert.equal(findVal((k) => k === "Quotes total"), "1", "one quote, projected once (not 2)");
      assert.equal(findVal((k) => k.startsWith("Invoices")), "1", "one invoice");
      assert.equal(findVal((k) => /deliverable/i.test(k)), "1", "one deliverable");
      assert.match(findVal((k) => /work items/i.test(k)) || "", /^1 \(0 \/ 0 \/ 1 \/ 0\)$/, "one DONE work");

      // The preview is clean: no page error, no console error, no failed subresource.
      assert.deepEqual(errors, [], "the cockpit leaves zero browser error across the whole journey");
    } finally {
      await context.close();
    }
  });

  it("PP-2 at a 390px viewport the top nav wraps and the last tab stays reachable (no horizontal overflow)", async () => {
    const tenant = "state13-mobile";
    const { page, context, errors } = await openCockpit({ width: 390, height: 844 });
    try {
      await signIn(page, tenant);
      await gotoView(page, "projects");
      const overflow = await page.evaluate(() => {
        const nav = document.querySelector(".ck-nav");
        const last = nav.querySelector(".ck-navbtn:last-of-type");
        return {
          docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          navOverflow: nav.scrollWidth - nav.clientWidth,
          lastTabRight: Math.round(last.getBoundingClientRect().right),
          innerWidth: window.innerWidth,
        };
      });
      assert.ok(overflow.navOverflow <= 1, `the nav must not overflow its box (got ${overflow.navOverflow}px)`);
      assert.ok(overflow.docOverflow <= 1, `the page must not scroll sideways (got ${overflow.docOverflow}px)`);
      assert.ok(overflow.lastTabRight <= overflow.innerWidth + 1, `the last tab must be on-screen (right=${overflow.lastTabRight}, vw=${overflow.innerWidth})`);
      assert.deepEqual(errors, [], "no browser error on the mobile surface either");
    } finally {
      await context.close();
    }
  });
});

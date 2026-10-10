// STATE-13 — PRODUCT PREVIEW CAPTURE (dev artifact, NOT a business test).
//
// Drives the REAL KelyOS cockpit in a REAL browser (Playwright + system Edge) against
// the ALREADY-RUNNING server (auth ON), and captures visual proof of the current product.
// Demo data is created through the REAL HTTP APIs (genuine backend traversal), then the
// canonical cockpit is navigated and screenshotted at desktop / tablet / mobile widths.
//
// It does NOT mock, route-intercept, or fabricate state. Every screenshot is of the real
// runtime read model. Any page/console error is collected and reported.
//
// Usage (server already started on :4101 with KELYOS_AUTH_* set):
//   $env:KELYOS_PREVIEW_TENANT='tenant_demo'
//   $env:KELYOS_PREVIEW_ACTOR='actor_demo'
//   $env:KELYOS_PREVIEW_PASSWORD='<dev password>'
//   node scripts/state13-capture.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const SHOT_DIR = join(ROOT, "docs", "architecture", "state-13-preview", "screenshots");

const BASE = process.env.KELYOS_PREVIEW_BASE || "http://127.0.0.1:4101";
const TENANT = process.env.KELYOS_PREVIEW_TENANT || "";
const ACTOR = process.env.KELYOS_PREVIEW_ACTOR || "";
const PASSWORD = process.env.KELYOS_PREVIEW_PASSWORD || "";

mkdirSync(SHOT_DIR, { recursive: true });

const trace = [];
let token = "";

async function api(pathname, method = "GET", body = undefined) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json };
}

function assert(res, label) {
  if (!(res.status >= 200 && res.status < 300)) {
    throw new Error(`${label} failed: ${res.status} ${JSON.stringify(res.json)}`);
  }
  trace.push({ step: label, status: res.status });
  return res.json;
}

/** Create an identifiable, clearly-labeled demo dataset through the real ERP APIs. */
async function createDemoDataset() {
  // A per-run nonce keeps the content-addressed ids distinct, so re-running the
  // capture against a live server never collides with a prior (COMPLETED) run.
  const nonce = Date.now().toString(36);
  // 1. authenticate through the real edge
  const login = assert(await api("/api/auth/token", "POST", { tenantId: TENANT, actorId: ACTOR, password: PASSWORD }), "LOGIN");
  token = login.token;

  const common = { tenantId: TENANT, actorId: ACTOR };

  // 2. CRM: lead -> qualified -> opportunity -> client
  const lead = assert(await api("/api/crm/leads", "POST", { ...common, company: `Demo Agency Client ${nonce}`, email: `demo+${nonce}@agency.test`, source: "STATE-13 preview" }), "CREATE LEAD");
  const leadId = lead.view.leadId;
  assert(await api(`/api/crm/leads/${leadId}/advance`, "POST", { ...common, stage: "QUALIFIED", owner: "dana" }), "QUALIFY");
  assert(await api(`/api/crm/leads/${leadId}/advance`, "POST", { ...common, stage: "OPPORTUNITY", value: 24000, currency: "eur" }), "OPPportunity");
  assert(await api(`/api/crm/leads/${leadId}/convert`, "POST", { ...common, decision: "APPROVED" }), "CONVERT TO CLIENT");

  // 3. PROJECT attached to the client + human validation
  const proj = assert(await api("/api/projects", "POST", { ...common, requirement: `Demo Website Project ${nonce}`, clientId: leadId }), "CREATE PROJECT");
  const projectId = proj.view.projectId;
  assert(await api(`/api/projects/${projectId}/validate`, "POST", { ...common, decision: "APPROVED" }), "VALIDATE PROJECT");

  // 4. QUOTE -> SEND -> ACCEPT -> ASSOCIATE PROJECT
  const quote = assert(await api("/api/quotes", "POST", { ...common, clientId: leadId, title: `Demo Quote ${nonce}`, currency: "EUR", lines: [{ description: "Demo website build", quantity: 2, unitPriceMinor: 50000 }] }), "CREATE QUOTE");
  const quoteId = quote.view.quoteId;
  assert(await api(`/api/quotes/${quoteId}/send`, "POST", { ...common }), "SEND QUOTE");
  assert(await api(`/api/quotes/${quoteId}/decide`, "POST", { ...common, decision: "APPROVED" }), "ACCEPT QUOTE");
  assert(await api(`/api/quotes/${quoteId}/associate-project`, "POST", { ...common, projectId }), "ASSOCIATE QUOTE PROJECT");

  // 5. INVOICE derived from the accepted, project-linked quote
  const invoice = assert(await api("/api/invoices", "POST", { ...common, quoteId }), "CREATE INVOICE");
  const invoiceId = invoice.view.invoiceId;

  // 6. PRODUCTION: work TODO -> IN_PROGRESS -> DONE
  const work = assert(await api(`/api/projects/${projectId}/work-items`, "POST", { ...common, title: "Demo Work Item", detail: "Build the landing page" }), "CREATE WORK");
  const workId = work.view.workId;
  assert(await api(`/api/work-items/${workId}/transition`, "POST", { ...common, to: "IN_PROGRESS" }), "WORK START");
  assert(await api(`/api/work-items/${workId}/transition`, "POST", { ...common, to: "DONE" }), "WORK DONE");

  // 7. DELIVERABLE linked to the work
  const deliv = assert(await api(`/api/projects/${projectId}/deliverables`, "POST", { ...common, label: "Demo Deliverable", kind: "PAGE", reference: "https://demo.agency.test/live", workId }), "CREATE DELIVERABLE");

  return { leadId, projectId, quoteId, invoiceId, workId, deliverableId: deliv.view.deliverableId };
}

async function shot(page, name, opts = {}) {
  if (opts.el) {
    const el = await page.$(opts.el);
    if (el) {
      await el.scrollIntoViewIfNeeded();
      await el.screenshot({ path: join(SHOT_DIR, `${name}.png`) });
      trace.push({ screenshot: `${name}.png (element ${opts.el})` });
      return;
    }
  }
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: opts.fullPage ?? true });
  trace.push({ screenshot: `${name}.png` });
}

async function nav(page, view) {
  await page.click(`.ck-navbtn[data-view="${view}"]`);
  await page.waitForSelector(`#${view}-view:not([hidden])`, { timeout: 5000 });
  await page.waitForTimeout(300);
}

async function main() {
  if (!TENANT || !ACTOR || !PASSWORD) throw new Error("KELYOS_PREVIEW_TENANT/ACTOR/PASSWORD env required");

  const ids = await createDemoDataset();

  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${String(e)}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
    });

    // 01 — login surface (before authenticating)
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#login-form");
    await shot(page, "01-login");

    // real UI sign-in
    await page.fill("#login-tenant", TENANT);
    await page.fill("#login-actor", ACTOR);
    await page.fill("#login-password", PASSWORD);
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/auth/token") && r.request().method() === "POST", { timeout: 15000 }),
      page.click("#login-submit"),
    ]);
    if (resp.status() !== 200) throw new Error(`UI login status ${resp.status()}`);
    await page.waitForSelector("#login-region[hidden]", { state: "attached", timeout: 5000 });
    await page.click('.ck-navbtn[data-view="dashboard"]');
    await page.waitForSelector("#dashboard-view:not([hidden])");
    await page.waitForTimeout(400);

    // 02 — dashboard (live ERP counts)
    await shot(page, "02-dashboard");

    // 03 — CRM pipeline (the demo lead is now a CLIENT, pipeline shows remaining stages)
    await nav(page, "crm");
    await shot(page, "03-crm");

    // 04 — clients
    await nav(page, "clients");
    await shot(page, "04-client");

    // 05 — projects (load the governed project + its associated client)
    await nav(page, "projects");
    await page.fill("#project-id", ids.projectId);
    await Promise.all([
      page.waitForResponse((r) => /\/api\/projects\//.test(r.url()), { timeout: 10000 }),
      page.click("#project-submit"),
    ]);
    await page.waitForTimeout(500);
    await shot(page, "05-project");

    // 08/09/10 — production (work + deliverable) live inside the consulted project
    await page.waitForSelector("#production-region:not([hidden])", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    await shot(page, "08-production", { el: "#production-region" });

    // 06 — quotes
    await nav(page, "quotes");
    await shot(page, "06-quote");

    // 07 — invoices
    await nav(page, "invoices");
    await shot(page, "07-invoice");

    // 11 — settings
    await nav(page, "settings");
    await shot(page, "11-settings");

    // responsive proof on the dashboard + a form-heavy view
    const tablet = await browser.newContext({ viewport: { width: 820, height: 1180 } });
    const tpage = await tablet.newPage();
    await tpage.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await tpage.waitForSelector("#login-form");
    await tpage.fill("#login-tenant", TENANT);
    await tpage.fill("#login-actor", ACTOR);
    await tpage.fill("#login-password", PASSWORD);
    await Promise.all([
      tpage.waitForResponse((r) => r.url().endsWith("/api/auth/token") && r.request().method() === "POST", { timeout: 15000 }),
      tpage.click("#login-submit"),
    ]);
    await tpage.waitForSelector("#login-region[hidden]", { state: "attached", timeout: 5000 });
    await tpage.click('.ck-navbtn[data-view="projects"]');
    await tpage.waitForSelector("#projects-view:not([hidden])");
    await tpage.screenshot({ path: join(SHOT_DIR, "responsive-tablet-projects.png"), fullPage: true });

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mpage = await mobile.newPage();
    await mpage.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await mpage.waitForSelector("#login-form");
    await mpage.screenshot({ path: join(SHOT_DIR, "responsive-mobile-login.png"), fullPage: true });

    await tablet.close();
    await mobile.close();
    await context.close();
  } finally {
    await browser.close();
  }

  const summary = { base: BASE, demoIds: ids, errorCount: errors.length, errors, trace };
  writeFileSync(join(ROOT, "docs", "architecture", "state-13-preview", "capture-summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ok: errors.length === 0, demoIds: ids, errorCount: errors.length, errors }, null, 2));
}

main().catch((err) => {
  console.error("CAPTURE_FAILED", err && err.message ? err.message : String(err));
  process.exitCode = 1;
});

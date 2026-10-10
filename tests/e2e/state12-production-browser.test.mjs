// STATE-12 — the ERP PRODUCTION CORE observed in a REAL BROWSER (Playwright + system Edge).
//
// Reuses the STATE-08 cockpit harness (node:test + playwright, real server, memory backend via
// deterministicEnv). The prerequisite CLIENT + governed PROJECT are produced through the REAL
// HTTP routes (no fixture, no mock); the STATE-12 journey itself is then driven through the
// ACTUAL cockpit DOM: open the project -> the Production region appears -> create a WORK item
// -> TODO -> IN_PROGRESS -> DONE (each step a real /transition POST, the DOM re-read from the
// server) -> add a DELIVERABLE -> the real counters update. It asserts DONE exposes no action
// (terminal, §22) and that a backend refusal is surfaced honestly. Runs in declared-tenant mode
// (edge identity OFF on this boot), exactly as the cockpit detects.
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
  await page.goto(`${base()}/cockpit`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#login-form");
  return { page, context, errors };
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

/** Produce a real CLIENT + approved governed PROJECT through the REAL HTTP routes. */
async function setupProject(page, tenant) {
  const b = base();
  const lead = await page.request.post(`${b}/api/crm/leads`, { data: { tenantId: tenant, actorId: "operator-1", company: "ProdCo", email: "p@prodco.test", source: "web" } });
  assert.equal(lead.status(), 201);
  const leadId = (await lead.json()).view.leadId;
  await page.request.post(`${b}/api/crm/leads/${leadId}/advance`, { data: { tenantId: tenant, actorId: "operator-1", stage: "QUALIFIED", owner: "dana" } });
  await page.request.post(`${b}/api/crm/leads/${leadId}/advance`, { data: { tenantId: tenant, actorId: "operator-1", stage: "OPPORTUNITY", value: 24000, currency: "eur" } });
  await page.request.post(`${b}/api/crm/leads/${leadId}/convert`, { data: { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" } });
  const proj = await page.request.post(`${b}/api/projects`, { data: { tenantId: tenant, actorId: "operator-1", requirement: "Portail ProdCo", clientId: leadId } });
  assert.equal(proj.status(), 201);
  const projectId = (await proj.json()).view.projectId;
  await page.request.post(`${b}/api/projects/${projectId}/validate`, { data: { tenantId: tenant, actorId: "operator-1", decision: "APPROVED" } });
  return projectId;
}

describe("STATE-12 cockpit — the PRODUCTION surface in a real browser", () => {
  it("PR-1 open project -> create WORK -> TODO->IN_PROGRESS->DONE -> DELIVERABLE -> real counters", async () => {
    const { page, context, errors } = await openCockpit();
    try {
      const tenant = "prod-browser-1";
      await signIn(page, tenant);
      const projectId = await setupProject(page, tenant);

      // Open the project -> the Production region becomes visible.
      await page.click('.ck-navbtn[data-view="projects"]');
      await page.fill("#project-id", projectId);
      await page.click("#project-submit");
      await page.waitForSelector("#production-region:not([hidden])", { timeout: 15000 });

      // 1. CREATE a work item through the real governed route.
      await page.fill("#wi-title", "Développement du portail");
      await page.fill("#wi-detail", "Front + back");
      const [wiResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith(`/api/projects/${projectId}/work-items`) && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#wi-add"),
      ]);
      assert.equal(wiResp.status(), 201);
      const workId = (await wiResp.json()).view.workId;

      // the work row renders at TODO.
      await page.waitForSelector(`#work-list [data-work-id="${workId}"] [data-state="TODO"]`, { timeout: 10000 });

      // 2. TODO -> IN_PROGRESS (the UI offers the "Start work" action).
      const [tr1] = await Promise.all([
        page.waitForResponse((r) => /\/api\/work-items\/.+\/transition$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 }),
        page.locator(`#work-list [data-work-id="${workId}"] button`, { hasText: "Start work" }).click(),
      ]);
      assert.equal(tr1.status(), 200);
      assert.equal((await tr1.json()).view.status, "IN_PROGRESS");
      await page.waitForSelector(`#work-list [data-work-id="${workId}"] [data-state="IN_PROGRESS"]`, { timeout: 10000 });

      // 3. IN_PROGRESS -> DONE (the UI offers "Mark done").
      const [tr2] = await Promise.all([
        page.waitForResponse((r) => /\/api\/work-items\/.+\/transition$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 }),
        page.locator(`#work-list [data-work-id="${workId}"] button`, { hasText: "Mark done" }).click(),
      ]);
      assert.equal(tr2.status(), 200);
      assert.equal((await tr2.json()).view.status, "DONE");
      await page.waitForSelector(`#work-list [data-work-id="${workId}"] [data-state="DONE"]`, { timeout: 10000 });

      // DONE is terminal — the UI offers NO transition on a finished work (§22).
      const remainingActions = await page.locator(`#work-list [data-work-id="${workId}"] button`).count();
      assert.equal(remainingActions, 0, "a DONE work exposes no action button");

      // 4. ADD a DELIVERABLE referencing the finished work.
      await page.fill("#dlv-label", "Portail en ligne");
      await page.fill("#dlv-kind", "RELEASE");
      await page.selectOption("#dlv-work", workId);
      const [dlvResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith(`/api/projects/${projectId}/deliverables`) && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#dlv-add"),
      ]);
      assert.equal(dlvResp.status(), 201);
      await page.waitForSelector("#deliverables-list .ck-deliverable-row", { timeout: 10000 });

      // 5. the REAL per-project counters reflect exactly this state.
      const counters = await page.locator("#prod-counters").innerText();
      assert.match(counters, /Work items\s+1/i);
      assert.match(counters, /Done\s+1/i);
      assert.match(counters, /Deliverables\s+1/i);

      // cross-check the persisted wire state is real (not a UI-only illusion).
      const wire = await (await page.request.get(`${base()}/api/work-items/${workId}?tenantId=${tenant}`)).json();
      assert.equal(wire.view.status, "DONE");

      // 6. the dashboard ERP panel shows the REAL production counters.
      await page.click('.ck-navbtn[data-view="dashboard"]');
      await page.waitForSelector("#erp-dl", { timeout: 10000 });
      const erp = await page.locator("#erp-dl").innerText();
      assert.match(erp, /Production — work items/i);
      // 1 total, all done => "1 (0 / 0 / 1 / 0)".
      assert.match(erp, /1 \(0 \/ 0 \/ 1 \/ 0\)/, "the dashboard reflects the real per-status counts");
      assert.match(erp, /Production — deliverables\s+1/i);

      assert.deepEqual(errors, [], "no page errors during the production journey");
    } finally {
      await context.close();
    }
  });

  it("PR-2 the backend refuses an illegal transition and the cockpit surfaces it honestly", async () => {
    const { page, context } = await openCockpit();
    try {
      const tenant = "prod-browser-2";
      await signIn(page, tenant);
      const projectId = await setupProject(page, tenant);
      // create + drive a work to DONE over HTTP, then try DONE->IN_PROGRESS via the route.
      const wi = await page.request.post(`${base()}/api/projects/${projectId}/work-items`, { data: { tenantId: tenant, actorId: "operator-1", title: "w" } });
      const workId = (await wi.json()).view.workId;
      await page.request.post(`${base()}/api/work-items/${workId}/transition`, { data: { tenantId: tenant, actorId: "operator-1", to: "IN_PROGRESS" } });
      await page.request.post(`${base()}/api/work-items/${workId}/transition`, { data: { tenantId: tenant, actorId: "operator-1", to: "DONE" } });
      const refused = await page.request.post(`${base()}/api/work-items/${workId}/transition`, { data: { tenantId: tenant, actorId: "operator-1", to: "IN_PROGRESS" } });
      assert.equal(refused.status(), 409, "the backend is the sole authority on legality");
      assert.equal((await refused.json()).error, "WORK_ILLEGAL_TRANSITION");

      // in the DOM: the DONE work exposes no reopen action at all (the machine is respected).
      await page.click('.ck-navbtn[data-view="projects"]');
      await page.fill("#project-id", projectId);
      await page.click("#project-submit");
      await page.waitForSelector("#production-region:not([hidden])", { timeout: 10000 });
      await page.waitForSelector(`#work-list [data-work-id="${workId}"] [data-state="DONE"]`, { timeout: 10000 });
      assert.equal(await page.locator(`#work-list [data-work-id="${workId}"] button`).count(), 0);
    } finally {
      await context.close();
    }
  });

  it("PR-3 a work cannot be created on a foreign/missing project — the refusal is surfaced", async () => {
    const { page, context } = await openCockpit();
    try {
      await signIn(page, "prod-browser-3");
      const res = await page.request.post(`${base()}/api/projects/run_ghost/work-items`, { data: { tenantId: "prod-browser-3", actorId: "operator-1", title: "t" } });
      assert.equal(res.status(), 409);
      assert.equal((await res.json()).error, "WORK_PROJECT_INVALID");
    } finally {
      await context.close();
    }
  });
});

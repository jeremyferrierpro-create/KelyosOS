// STATE-08 — the AGENCY COCKPIT observed in a REAL BROWSER (Playwright + system Edge).
// Reuses the F44/F46 harness pattern (node:test + playwright library, real server,
// memory backend via deterministicEnv). It drives the ACTUAL cockpit DOM: real login
// handshake, then the full CRM operator scenario (create -> qualify -> opportunity ->
// approval-gated convert -> CLIENT) and asserts the DOM shows a REAL ExecutionProof.
// NO page.route, NO mock, NO fake, NO waitForTimeout, NO fixtures — every state is
// produced by the reused authorities over real HTTP. Runs in declared-tenant mode
// (edge identity OFF on this boot), the same fallback the cockpit detects.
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

describe("STATE-08 cockpit — the real product surface in a browser", () => {
  it("BR-1 sign-in falls back to declared-tenant mode and reveals the cockpit", async () => {
    const { page, context, errors } = await openCockpit();
    try {
      await signIn(page, "browser-tenant-1");
      const identity = await page.locator("#identity-text").innerText();
      assert.match(identity, /browser-tenant-1/);
      assert.match(identity, /declared-tenant/);
      // Dashboard loads the REAL read model (not a fixture): capability rows render.
      await page.click('.ck-navbtn[data-view="dashboard"]');
      await page.waitForSelector("#capabilities li", { timeout: 10000 });
      const crmState = await page.locator('#capabilities .ck-cap-state[data-state="RUNTIME-PROVEN"]').first().innerText();
      assert.equal(crmState, "RUNTIME-PROVEN");
      assert.deepEqual(errors, [], "no page errors on the dashboard");
    } finally {
      await context.close();
    }
  });

  it("BR-2 full CRM operator scenario to CLIENT with a REAL ExecutionProof", async () => {
    const { page, context, errors } = await openCockpit();
    try {
      await signIn(page, "browser-tenant-2");
      await page.click('.ck-navbtn[data-view="crm"]');
      await page.waitForSelector("#lead-form", { state: "visible" });

      // 1. create a real lead over HTTP.
      await page.fill("#lead-company", "Browser Industries");
      await page.fill("#lead-email", "sales@browser-industries.test");
      await page.fill("#lead-source", "trade-show");
      const [createResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/crm/leads") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#lead-submit"),
      ]);
      assert.equal(createResp.status(), 201);
      const leadId = (await createResp.json()).view.leadId;

      // the created lead appears in the pipeline board (read back from the server).
      await page.waitForSelector("#pipeline [data-lead-id]", { timeout: 10000 });
      const boardText = await page.locator("#pipeline").innerText();
      assert.match(boardText, /Browser Industries/);

      // 2. advance to QUALIFIED (owner required). The detail panel auto-opened on create.
      await page.waitForSelector('#lead-actions [data-action="advance:QUALIFIED"]', { timeout: 10000 });
      await page.fill('#lead-actions [data-need="owner"]', "dana");
      const [qResp] = await Promise.all([
        page.waitForResponse((r) => /\/advance$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 }),
        page.click('#lead-actions [data-action="advance:QUALIFIED"]'),
      ]);
      assert.equal(qResp.status(), 200);
      assert.equal((await qResp.json()).view.stage, "QUALIFIED");

      // 3. advance to OPPORTUNITY (value + currency required) -> opens the approval.
      await page.waitForSelector('#lead-actions [data-action="advance:OPPORTUNITY"]', { timeout: 10000 });
      await page.fill('#lead-actions [data-need="value"]', "15000");
      await page.fill('#lead-actions [data-need="currency"]', "eur");
      const [oResp] = await Promise.all([
        page.waitForResponse((r) => /\/advance$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 }),
        page.click('#lead-actions [data-action="advance:OPPORTUNITY"]'),
      ]);
      assert.equal(oResp.status(), 200);
      assert.equal((await oResp.json()).view.stage, "OPPORTUNITY");

      // 4. the approval-gated conversion (executes the governed tool + derives proof).
      await page.waitForSelector('#lead-actions [data-action="convert:APPROVED"]', { timeout: 10000 });
      const [cResp] = await Promise.all([
        page.waitForResponse((r) => /\/convert$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 }),
        page.click('#lead-actions [data-action="convert:APPROVED"]'),
      ]);
      assert.equal(cResp.status(), 200);
      const conv = (await cResp.json()).view;
      assert.equal(conv.stage, "CLIENT");
      assert.equal(conv.proof.finalized, true, "a real ExecutionProof is produced");

      // 5. the DOM reflects the REAL result (proof region visible; pipeline shows CLIENT).
      await page.waitForSelector("#proof-region:not([hidden])", { timeout: 10000 });
      const proofNote = await page.locator("#proof-note").innerText();
      assert.match(proofNote, /reconstructed from the persisted governed run/i);
      const detailText = await page.locator("#lead-dl").innerText();
      assert.match(detailText, /Client/);

      // Cross-check the persisted result is real on the wire (not a UI-only state).
      const wire = await (await page.request.get(`${base()}/api/crm/leads/${encodeURIComponent(leadId)}?tenantId=browser-tenant-2`)).json();
      assert.equal(wire.view.stage, "CLIENT");
      assert.equal(wire.view.proof.finalized, true);

      assert.deepEqual(errors, [], "no page errors during the CRM conversion proof");
    } finally {
      await context.close();
    }
  });

  it("BR-3 a backend refusal is surfaced honestly (never a fake success)", async () => {
    const { page, context } = await openCockpit();
    try {
      await signIn(page, "browser-tenant-3");
      await page.click('.ck-navbtn[data-view="projects"]');
      // A non-existent project id -> a real backend 404 the cockpit must surface.
      await page.fill("#project-id", "proj_does_not_exist");
      const [resp] = await Promise.all([
        page.waitForResponse((r) => /\/api\/projects\//.test(r.url()) && r.request().method() === "GET", { timeout: 15000 }),
        page.click("#project-submit"),
      ]);
      assert.equal(resp.status(), 404);
      await page.waitForSelector("#error-region:not([hidden])", { timeout: 5000 });
      const err = await page.locator("#error-text").innerText();
      assert.match(err, /not found/i, "the honest backend reason is shown, never a fake success");
    } finally {
      await context.close();
    }
  });
});

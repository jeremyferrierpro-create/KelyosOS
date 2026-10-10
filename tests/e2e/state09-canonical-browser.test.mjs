// STATE-09 — the SINGLE canonical product surface demonstrated in a REAL BROWSER.
//
// Reuses the STATE-08 / F44 browser harness (Playwright as a LIBRARY under node:test;
// the system Chromium-based Microsoft Edge; the REAL server on the deterministic memory
// backend; NO page.route, NO mock, NO fake). It answers the STATE-09 brief's final
// question in the browser: a developer opens "/" and can immediately identify what
// KelyOS is and where it begins — ONE shell, then every capability as a panel:
//   OPEN "/"  ->  SIGN IN  ->  DASHBOARD (real statuses)  ->  CRM (create -> pipeline)
//   ->  PROJECTS drive (submit -> approve -> artifact + ExecutionProof)
//   ->  DOCUMENTS consult (honest backend read)  ->  SETTINGS/System  ->  back to DASHBOARD.
// The PROJECT drive is the FOUNDATION-43 operator flow absorbed into the cockpit, proven
// here end-to-end over real HTTP with the browser owning NO authority. If the browser
// binary is genuinely unavailable the launch throws and the suite fails honestly (never
// skipped to fake a green); that environment condition is documented in the STATE-09 report.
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

describe("STATE-09 — the canonical single-surface journey in a real browser", () => {
  it("BR01 the cockpit is the entry surface and every capability is a panel of it", async () => {
    const { page, context, res, errors } = await openCockpit();
    try {
      // OPEN "/" — the cockpit (not a splash, not a control map, not an operator page).
      assert.equal(res.status(), 200);
      assert.match(await page.title(), /Agency Cockpit/);

      // SIGN IN (real edge handshake, memory-only bearer).
      await signIn(page, "state09-journey");
      assert.match(await page.locator("#identity-text").innerText(), /state09-journey/);

      // DASHBOARD — the real /api/hud read model renders governed statuses.
      await page.click('.ck-navbtn[data-view="dashboard"]');
      await page.waitForSelector("#capabilities li", { timeout: 10000 });
      const dash = await page.locator("#capabilities").innerText();
      assert.match(dash, /RUNTIME-PROVEN/, "CRM/PROJECT/DOCUMENT governed verticals are shown honestly");
      assert.match(dash, /CONTRACT-ONLY/, "contract-only capabilities are not presented as runtime");

      // CRM — create a real lead, then SEE it in the pipeline (read back from the server).
      await page.click('.ck-navbtn[data-view="crm"]');
      await page.waitForSelector("#lead-form", { state: "visible" });
      await page.fill("#lead-company", "Kelyos Journey Co");
      await page.fill("#lead-email", "ops@kelyos-journey.test");
      await page.fill("#lead-source", "browser-demo");
      const [leadResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/crm/leads") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#lead-submit"),
      ]);
      assert.equal(leadResp.status(), 201);
      await page.waitForSelector("#pipeline [data-lead-id]", { timeout: 10000 });
      assert.match(await page.locator("#pipeline").innerText(), /Kelyos Journey Co/, "the pipeline reflects the real create");

      // PROJECTS — the absorbed operator drive: submit -> approve -> artifact + ExecutionProof.
      await page.click('.ck-navbtn[data-view="projects"]');
      await page.waitForSelector("#ask-form", { state: "visible" });
      await page.fill("#requirement", "Spécification d'un portail client pour l'agence");
      const [createResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/projects") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#ask-submit"),
      ]);
      assert.equal(createResp.status(), 201);
      assert.equal((await createResp.json()).view.validationState, "VALIDATION_REQUIRED");
      await page.waitForSelector("#proposal-region:not([hidden])");
      assert.equal(await page.locator("#phase-text").innerText(), "Awaiting human validation");
      assert.ok(await page.locator("#approve").isEnabled());
      const [validateResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/validate") && r.request().method() === "POST", { timeout: 15000 }),
        page.click("#approve"),
      ]);
      assert.equal(validateResp.status(), 200);
      const executed = (await validateResp.json()).view;
      assert.equal(executed.validationState, "EXECUTED");
      assert.ok(executed.artifact && executed.proof, "a real artifact + ExecutionProof were produced by the backend");
      await page.waitForSelector("#artifact-region:not([hidden])");
      await page.waitForSelector("#proj-proof-region:not([hidden])");
      await page.waitForFunction(() => (document.getElementById("artifact-md").textContent || "").includes("Cahier des charges"), undefined, { timeout: 10000 });
      assert.match(await page.locator("#proj-proof-dl").innerText(), /COMPLETED/, "the DOM mirrors the real backend proof");

      // DOCUMENTS — the governed read surfaces an honest backend answer (no new feature).
      await page.click('.ck-navbtn[data-view="documents"]');
      await page.waitForSelector("#document-form", { state: "visible" });
      await page.fill("#document-id", "doc_does_not_exist");
      const [docResp] = await Promise.all([
        page.waitForResponse((r) => /\/api\/documents\//.test(r.url()) && r.request().method() === "GET", { timeout: 15000 }),
        page.click("#document-submit"),
      ]);
      assert.equal(docResp.status(), 404, "an absent document is a real backend 404, never a fake success");
      await page.waitForSelector("#error-region:not([hidden])", { timeout: 5000 });

      // SETTINGS/System — the absorbed home/control honest-status role, same read model.
      await page.click('.ck-navbtn[data-view="settings"]');
      await page.waitForSelector("#settings-system", { state: "visible" });
      const sys = await page.locator("#settings-system").innerText();
      assert.match(sys, /memory/i, "the real backend is shown");
      assert.match(sys, /not persistent/i, "memory runtime is honestly labelled non-durable");

      // RETURN DASHBOARD — navigation is intact; the single surface never breaks.
      await page.click('.ck-navbtn[data-view="dashboard"]');
      await page.waitForSelector("#capabilities li", { timeout: 10000 });

      assert.deepEqual(errors, [], "no page errors across the entire single-surface journey");
    } finally {
      await context.close();
    }
  });

  it("BR02 there is no competing entry — the retired operator route is gone from the browser", async () => {
    const { page, context } = await openCockpit();
    try {
      for (const p of ["/operator", "/home", "/control", "/hud/"]) {
        const r = await page.goto(`${base()}${p}`, { waitUntil: "domcontentloaded" });
        assert.equal(r.status(), 404, `${p} is retired (single canonical entry)`);
      }
    } finally {
      await context.close();
    }
  });
});

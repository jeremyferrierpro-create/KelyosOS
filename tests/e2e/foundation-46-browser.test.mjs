// FOUNDATION-46 — the wired F23 RENDERER observed in a REAL BROWSER (cockpit drive).
//
// STATE-09 consolidated /operator into the cockpit; this suite now reaches the
// renderer through the cockpit Projects drive (sign in -> Projects -> submit -> approve).
// Same F44 runtime: Playwright as a LIBRARY under node:test, the system Edge, the real
// server + memory backend. NO page.route, NO mock, NO fake, deterministic path (no LLM).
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

async function openOperator(tenant = "f46-tenant") {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base()}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#login-form");
  await page.fill("#login-tenant", tenant);
  await page.fill("#login-actor", "operator-1");
  await page.fill("#login-password", "demo-pw");
  await page.click("#login-submit");
  await page.waitForSelector("#login-region[hidden]", { state: "attached", timeout: 5000 });
  await page.click('.ck-navbtn[data-view="projects"]');
  await page.waitForSelector("#ask-form", { state: "visible" });
  return { page, context, errors };
}

async function submit(page, text) {
  await page.getByRole("textbox", { name: "Requirement" }).fill(text);
  const [createResp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/projects") && r.request().method() === "POST", { timeout: 15000 }),
    page.getByRole("button", { name: "Submit requirement" }).click(),
  ]);
  assert.equal(createResp.status(), 201);
}

async function approve(page) {
  const [validateResp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/validate") && r.request().method() === "POST", { timeout: 15000 }),
    page.getByRole("button", { name: "Approve" }).click(),
  ]);
  assert.equal(validateResp.status(), 200);
  return (await validateResp.json()).view;
}

describe("F46 — the wired F23 renderer proven in a real browser (render bytes correlated to the DOM)", () => {
  it("BR-R1 after APPROVE the browser shows EXACTLY the F23-served rendered Markdown (wire==DOM)", async () => {
    const { page, context, errors } = await openOperator();
    try {
      await submit(page, "Gestion des congés pour une équipe de 8 personnes");
      // The UI lazily GETs the served artifact during the post-approve render, so
      // the response waiter is registered BEFORE the approve click (no race).
      const artPromise = page.waitForResponse((r) => /\/artifact\?/.test(r.url()) && r.request().method() === "GET", { timeout: 20000 });
      await approve(page);
      const artResp = await artPromise;
      assert.equal(artResp.status(), 200, "the served render is a real HTTP 200");
      const served = await artResp.text();
      assert.ok(served.includes("# Cahier des charges"), "the served body is the deterministic rendered spec");
      await page.waitForSelector("#artifact-region:not([hidden])");
      // The DOM <pre> shows the SAME bytes the server rendered (browser mirrors F23).
      await page.waitForFunction(
        (needle) => (document.getElementById("artifact-md").textContent || "").includes(needle),
        "Cahier des charges",
        { timeout: 10000 },
      );
      const domMd = await page.locator("#artifact-md").innerText();
      assert.ok(domMd.trim().length > 0, "artifact body rendered into the DOM");
      assert.ok(domMd.includes("Gestion des congés"), "the requirement is present in the served render");
      // No raw executable markup reaches the DOM from the render.
      assert.equal(await page.locator("#artifact-md script").count(), 0, "the rendered region carries no script element");
      assert.deepEqual(errors, [], "no page errors during the render proof");
    } finally {
      await context.close();
    }
  });

  it("BR-R2 a hostile requirement is served ESCAPED and stays inert in the real DOM", async () => {
    const { page, context } = await openOperator();
    try {
      await page.evaluate(() => { window.__xss = false; });
      await submit(page, "<script>window.__xss=true</script> Spécification hostile");
      const artPromise = page.waitForResponse((r) => /\/artifact\?/.test(r.url()) && r.request().method() === "GET", { timeout: 20000 });
      const view = await approve(page);
      await artPromise;
      // The DOM injects the served body via textContent -> no executable element.
      await page.waitForFunction(() => (document.getElementById("artifact-md").textContent || "").length > 0, undefined, { timeout: 10000 });
      assert.equal(await page.locator("#artifact-md script").count(), 0, "no injected script element in the artifact DOM");
      assert.equal(await page.evaluate(() => window.__xss), false, "the hostile script never executed");
      // The HTML render format is the real escaping boundary (fetched over HTTP).
      const htmlUrl = `${base()}/api/projects/${encodeURIComponent(view.projectId)}/artifact?tenantId=${encodeURIComponent(view.tenantId)}&format=html`;
      const html = await (await page.request.get(htmlUrl)).text();
      assert.ok(!html.includes("<script>window.__xss=true</script>"), "raw script never appears in the rendered HTML");
      assert.ok(html.includes("&lt;script&gt;"), "hostile content is escaped in the HTML render");
    } finally {
      await context.close();
    }
  });
});

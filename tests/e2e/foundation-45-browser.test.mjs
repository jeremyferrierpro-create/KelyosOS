// FOUNDATION-45 — the GOVERNED LLM proposal proven in a REAL BROWSER over the REAL
// server + REAL model. It reuses the F44 browser runtime (Playwright as a LIBRARY under
// the existing node:test runner; the system Chromium-based Microsoft Edge) — NO second
// runner/framework, NO browser-binary download, NO page.route/mock/fake (§25/§36/§29).
//
// It proves the §15 chain end-to-end in the UI:
//   Requirement -> AI proposal visible -> human Approve -> artifact visible -> proof
// and the honest negative:
//   Requirement -> AI proposal -> Reject -> DENIED -> no artifact -> no proof
// Every critical transition is a genuine HTTP round trip; the backend AI provenance is
// OBSERVED on the wire and CORRELATED with the DOM, proving the browser mirrors the real
// governed model, never a local fake. The governed model has a single slot, so a
// concurrent inference may DEFER; the helper re-drives a REAL call (bounded) and FAILS
// honestly rather than skipping if it cannot succeed.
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

async function openOperator(tenant = "f45-tenant") {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base() + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#login-form");
  await page.fill("#login-tenant", tenant);
  await page.fill("#login-actor", "operator-1");
  await page.fill("#login-password", "demo-pw");
  await page.click("#login-submit");
  await page.waitForSelector("#login-region[hidden]", { state: "attached", timeout: 5000 });
  await page.click('.ck-navbtn[data-view="projects"]');
  await page.waitForSelector("#ask-form", { state: "visible" });
  return { ctx, page, errors };
}

// Drive the governed AI proposal through the UI, retrying on a real DEFER/invalid output.
async function proposeViaUI(page, requirement) {
  await page.getByRole("textbox", { name: "Requirement" }).fill(requirement);
  let json;
  for (let attempt = 0; attempt < 4; attempt++) {
    const [resp] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes("/api/projects/propose") && r.request().method() === "POST",
        { timeout: 120000 },
      ),
      page.getByRole("button", { name: /Propose with local AI/ }).click(),
    ]);
    json = await resp.json().catch(() => ({}));
    if (resp.status() === 201 && json.ok && json.view) return json;
    // 502 (transient invalid structured output) / 503 (DEFERRED/GPU_BUSY) => re-drive a real call.
  }
  throw new Error(`governed AI proposal did not succeed after retries: ${JSON.stringify(json)}`);
}

describe("F45 — governed LLM operator path in a real browser", () => {
  it("BR-AI-1 AI proposal is rendered from the REAL model response (backend authority)", async () => {
    const { ctx, page } = await openOperator();
    try {
      const wire = await proposeViaUI(page, "Application web de gestion des congés pour une équipe de 8 personnes");
      // 1) The backend REALLY called the governed model (observed on the wire).
      assert.equal(wire.proposal.aiGateway, "CALLED", "the AI Gateway was truly driven");
      assert.equal(wire.proposal.modelId, "qwen3:1.7b");
      assert.equal(wire.proposal.provider, "ollama");
      assert.equal(wire.view.validationState, "VALIDATION_REQUIRED");
      // 2) The DOM MIRRORS that real response (correlation, not a local fake).
      await page.waitForSelector("#proposal-region:not([hidden])");
      assert.equal((await page.textContent("#phase-text")).trim(), "Awaiting human validation");
      const dlText = await page.textContent("#proposal-dl");
      assert.match(dlText, /governed local LLM/, "the proposal is honestly labelled AI-proposed content");
      assert.match(dlText, /qwen3:1\.7b/, "the real model identity is surfaced in the DOM");
      // 3) A proposal is NOT an execution yet.
      assert.ok(await page.locator("#proposal-region").isVisible());
      assert.equal(await page.locator("#artifact-region").isVisible(), false);
    } finally {
      await ctx.close();
    }
  });

  it("BR-AI-2 human Approve -> artifact + ExecutionProof appear (materialize only after a click)", async () => {
    const { ctx, page, errors } = await openOperator();
    try {
      await proposeViaUI(page, "Spécification d'un portail de support client");
      const [vresp] = await Promise.all([
        page.waitForResponse((r) => /\/validate$/.test(r.url()) && r.request().method() === "POST", { timeout: 60000 }),
        page.getByRole("button", { name: "Approve" }).click(),
      ]);
      const vjson = await vresp.json();
      assert.equal(vresp.status(), 200);
      assert.equal(vjson.view.validationState, "EXECUTED");
      assert.ok(vjson.view.proof && vjson.view.proof.runId, "the backend returned a real proof");
      // DOM reflects the executed state.
      await page.waitForSelector("#proj-proof-region:not([hidden])");
      assert.equal((await page.textContent("#phase-text")).trim(), "Executed · artifact ready");
      await page.waitForSelector("#artifact-md");
      assert.match((await page.textContent("#artifact-md")) || "", /Cahier des charges/);
      const proofText = await page.textContent("#proj-proof-dl");
      assert.match(proofText, /COMPLETED/);
      assert.match(proofText, /project\.materialize/);
      assert.deepEqual(errors, [], "no page errors during the governed AI flow");
    } finally {
      await ctx.close();
    }
  });

  it("BR-AI-3 human Reject -> DENIED, no artifact, no terminal proof", async () => {
    const { ctx, page } = await openOperator();
    try {
      await proposeViaUI(page, "Spécification à rejeter via le navigateur");
      const [rresp] = await Promise.all([
        page.waitForResponse((r) => /\/validate$/.test(r.url()) && r.request().method() === "POST", { timeout: 60000 }),
        page.getByRole("button", { name: "Reject" }).click(),
      ]);
      const rjson = await rresp.json();
      assert.equal(rjson.view.validationState, "DENIED");
      assert.equal(rjson.view.artifact, null);
      await page.waitForSelector("#phase-text");
      assert.equal((await page.textContent("#phase-text")).trim(), "Rejected");
      assert.equal(await page.locator("#artifact-region").isVisible(), false, "a rejection materializes nothing");
      assert.equal(await page.locator("#proj-proof-region").isVisible(), false, "no terminal proof on rejection");
    } finally {
      await ctx.close();
    }
  });
});

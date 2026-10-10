// FOUNDATION-44 — the cockpit PROJECT drive proven in a REAL BROWSER over the REAL server.
//
// F44 originally proved the standalone /operator slice. STATE-09 consolidated that
// slice into the canonical cockpit at "/", so this suite now drives the SAME real
// backend flow through the cockpit Projects panel (sign in -> Projects -> submit ->
// approve/reject -> artifact -> proof). The unique coverage is PRESERVED. Playwright is
// a LIBRARY under node:test; the engine is the system Edge; the REAL server boots against
// the deterministic MEMORY backend; NO route is mocked; the browser owns NO authority.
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
  // A genuine browser engine. If it cannot launch here the test FAILS honestly
  // (never skipped to fake a green — §32/§41).
  browser = await chromium.launch({ channel: "msedge", headless: true });
});

after(async () => {
  if (browser) await browser.close();
  if (svc) {
    svc.data.shutdown();
    svc.server.close();
  }
});

/** Open the canonical cockpit, sign in (declared-tenant fallback), reach the Projects drive. */
async function openOperator(viewport, tenant = "f44-tenant") {
  const context = await browser.newContext(viewport ? { viewport } : undefined);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const res = await page.goto(`${base()}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#login-form");
  await page.fill("#login-tenant", tenant);
  await page.fill("#login-actor", "operator-1");
  await page.fill("#login-password", "demo-pw");
  await page.click("#login-submit");
  await page.waitForSelector("#login-region[hidden]", { state: "attached", timeout: 5000 });
  await page.click('.ck-navbtn[data-view="projects"]');
  await page.waitForSelector("#ask-form", { state: "visible" });
  return { page, context, res, errors };
}

async function submitRequirement(page, text) {
  await page.getByRole("textbox", { name: "Requirement" }).fill(text);
  const [createResp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/projects") && r.request().method() === "POST", { timeout: 15000 }),
    page.getByRole("button", { name: "Submit requirement" }).click(),
  ]);
  return createResp;
}

describe("F44 — the cockpit PROJECT drive in a real browser (real DOM + real backend, no mocks)", () => {
  it("BR01 the canonical cockpit really loads in the browser engine", async () => {
    const { page, context, res } = await openOperator();
    assert.equal(res.status(), 200, "/ (the cockpit) must be served by the real server");
    const title = await page.title();
    assert.match(title, /Agency Cockpit/, "real browser parsed the cockpit <title>");
    // It is a real engine driving a real DOM, in the Projects panel.
    assert.equal(await page.locator("#ask-form").count(), 1, "drive form actually rendered");
    assert.equal(await page.locator("#phase-text").innerText(), "Idle", "initial honest phase");
    await context.close();
  });

  it("BR02-BR08 APPROVE chain: real click -> real HTTP -> real ApprovalStore -> DOM read-back", async () => {
    const { page, context } = await openOperator();

    // 1. SUBMIT is a REAL user action that fires a REAL backend POST (no API shortcut).
    const reqText = "Boutique e-commerce de produits artisanaux";
    const createResp = await submitRequirement(page, reqText);
    assert.equal(createResp.status(), 201, "create returned 201 from the backend");
    const created = await createResp.json();
    assert.equal(created.ok, true);
    assert.equal(created.view.validationState, "VALIDATION_REQUIRED");

    // 2. PENDING is rendered FROM the backend response (correlated, not local).
    await page.waitForSelector("#proposal-region:not([hidden])");
    assert.equal(await page.locator("#phase-text").innerText(), "Awaiting human validation");
    assert.ok(await page.locator("#approve").isEnabled());
    assert.ok(await page.locator("#reject").isEnabled());
    assert.ok((await page.locator("#proposal-dl").innerText()).includes(reqText), "requirement mirrored");

    // 3. APPROVE is a REAL click that resolves the REAL ApprovalStore over HTTP.
    const [validateResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/validate") && r.request().method() === "POST", { timeout: 15000 }),
      page.getByRole("button", { name: "Approve" }).click(),
    ]);
    assert.equal(validateResp.status(), 200, "validate returned 200");
    const decided = await validateResp.json();
    assert.equal(decided.ok, true);
    const view = decided.view;
    assert.equal(view.validationState, "EXECUTED");
    assert.ok(view.proof && view.artifact, "backend produced a real proof + artifact");

    // 4. DOM read-back must match the OBSERVED backend truth (browser is not an authority).
    await page.waitForSelector("#artifact-region:not([hidden])");
    await page.waitForSelector("#proj-proof-region:not([hidden])");
    assert.equal(await page.locator("#phase-text").innerText(), "Executed · artifact ready");

    // 5. Artifact really comes from the backend (its Markdown is lazy-fetched & shown).
    const mdText = await page.locator("#artifact-md").innerText();
    assert.ok(mdText.includes("Cahier des charges"), "artifact body is the server bytes");
    const artDl = await page.locator("#artifact-dl").innerText();
    assert.ok(artDl.includes(view.artifact.artifactId), "shown artifact id == backend id");

    // 6. ExecutionProof is real backend data rendered field-for-field.
    const proofDl = await page.locator("#proj-proof-dl").innerText();
    assert.ok(proofDl.includes("COMPLETED"), "proof status from backend");
    assert.ok(proofDl.includes("project.materialize"), "proof tool id from backend");
    assert.ok(proofDl.includes(view.proof.runId), "proof run id DOM==backend");

    // Honesty of persistence: memory is NOT presented as durable.
    const persistence = await page.locator("#proposal-dl").innerText();
    assert.ok(/NOT durable/.test(persistence), "memory labelled NOT durable");
    await context.close();
  });

  it("BR09-BR11 REJECT chain: real click -> backend DENIED -> no executed artifact/proof", async () => {
    const { page, context } = await openOperator();
    await submitRequirement(page, "Spécification à rejeter explicitement");
    await page.waitForSelector("#proposal-region:not([hidden])");
    assert.equal(await page.locator("#phase-text").innerText(), "Awaiting human validation");

    const [validateResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/validate") && r.request().method() === "POST", { timeout: 15000 }),
      page.getByRole("button", { name: "Reject" }).click(),
    ]);
    assert.equal(validateResp.status(), 200);
    const view = (await validateResp.json()).view;
    assert.equal(view.validationState, "DENIED");
    assert.equal(view.artifact, null, "backend produced no artifact");

    await page.waitForFunction(() => document.getElementById("phase-text").textContent === "Rejected");
    assert.equal(await page.locator("#artifact-region").getAttribute("hidden"), "", "artifact stays hidden");
    assert.equal(await page.locator("#proj-proof-region").getAttribute("hidden"), "", "proof stays hidden");
    // The rejected proposal's decision buttons are no longer actionable.
    assert.ok(await page.locator("#approve").isDisabled());
    await context.close();
  });

  it("BR12 XSS stays inert in the real DOM (textContent, never executed)", async () => {
    const { page, context, errors } = await openOperator();
    // Harmless marker payload — we only assert it does NOT execute.
    await page.evaluate(() => { window.__xssFired = false; });
    const payload = `<img src=x onerror="window.__xssFired=true">marker`;
    await submitRequirement(page, payload);
    await page.waitForSelector("#proposal-region:not([hidden])");

    const dl = await page.locator("#proposal-dl").innerText();
    assert.ok(dl.includes("<img"), "the payload is shown literally as TEXT");
    const imgCount = await page.locator("#proposal-dl img").count();
    assert.equal(imgCount, 0, "no injected <img> element was created");
    assert.equal(await page.evaluate(() => window.__xssFired), false, "onerror never executed");
    assert.deepEqual(errors, [], "no page script errors");
    await context.close();
  });

  it("BR13 reload proves there is no client-side fabricated state (backend is the source)", async () => {
    const { page, context } = await openOperator();
    await submitRequirement(page, "Reload source of truth check");
    await page.waitForSelector("#proposal-region:not([hidden])");
    assert.ok(await page.locator("#approve").isEnabled());
    // Reload: the cockpit keeps its bearer in module memory ONLY, so a reload returns
    // to the sign-in gate — no state survived, nothing was persisted to the browser.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#login-form");
    assert.equal(await page.locator("#login-region").isVisible(), true, "session is memory-only; reload re-gates");
    assert.equal(await page.locator("#proposal-region").getAttribute("hidden"), "", "proposal not re-fabricated");
    const stored = await page.evaluate(() => ({
      l: Object.keys(localStorage).length,
      s: Object.keys(sessionStorage).length,
    }));
    assert.equal(stored.l, 0, "nothing persisted to localStorage (the bearer is memory-only)");
    assert.equal(stored.s, 0, "nothing persisted to sessionStorage");
    await context.close();
  });

  it("BR14 the retired operator entry route no longer resolves (single canonical surface)", async () => {
    const { page, context } = await openOperator();
    const gone = await page.goto(`${base()}/operator`, { waitUntil: "domcontentloaded" });
    assert.equal(gone.status(), 404, "/operator was retired by STATE-09");
    const bad = await page.goto(`${base()}/hud/../package.json`, { waitUntil: "domcontentloaded" });
    assert.equal(bad.status(), 404, "traversal is refused by the allowlist");
    await context.close();
  });

  it("BR15 accessibility: critical controls are named & focusable in a real browser", async () => {
    const { page, context } = await openOperator();
    const req = page.getByRole("textbox", { name: "Requirement" });
    await expect(req).toBeVisible();
    await req.focus();
    assert.ok(await page.evaluate(() => document.activeElement && document.activeElement.id === "requirement"), "focus lands on the field");
    assert.ok(await page.getByRole("button", { name: "Submit requirement" }).isVisible());
    assert.ok(await page.getByRole("heading", { name: /Projects/i }).isVisible());
    // Live region present for the honest status line.
    assert.equal(await page.locator("#phase-text").evaluate((el) => el.closest('[aria-live]').getAttribute("aria-live")), "polite");
    await context.close();
  });

  it("BR16 mobile viewport keeps the critical chain operable (responsive in the real engine)", async () => {
    const { page, context } = await openOperator({ width: 375, height: 667 });
    await submitRequirement(page, "Responsive mobile operability proof");
    await page.waitForSelector("#proposal-region:not([hidden])");
    // The decision buttons remain reachable & large enough on mobile.
    const box = await page.getByRole("button", { name: "Approve" }).boundingBox();
    assert.ok(box && box.width > 60 && box.height > 24, "approve is operable on mobile");
    assert.ok(await page.getByRole("textbox", { name: "Requirement" }).isVisible());
    await context.close();
  });
});

// Tiny local expect helper (keeps the single node:test runner; no @playwright/test).
function expect(locator) {
  return {
    async toBeVisible() {
      if (!(await locator.isVisible())) throw new Error("expected visible");
    },
  };
}

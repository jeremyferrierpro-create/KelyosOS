// STATE-14 — E2E: the authenticated identity lifecycle observed in a REAL BROWSER.
//
// Minimal journey the spec §14 (E2E) names:
//   AUTH  ->  AUTHENTICATED API (/api/auth/me)  ->  INVALIDATION  ->  UNAUTHORIZED API
// driven from inside the actual browser page context (same-origin fetch) against the REAL
// server booted with the edge identity ENABLED over the deterministic memory backend. It
// proves the cockpit-agnostic contract: the backend resolves the Principal from the verified
// bearer, and a token that is not this server's signed, unexpired bearer is refused 401 — i.e.
// the future UI can be rebuilt against these endpoints without touching business rules (§13).
//
// NO page.route, NO mock, NO fake token plumbing: the bearer comes from a real scrypt+HMAC
// credential exchange. We assert page JavaScript errors are empty and the four identity
// statuses exactly.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { chromium } from "playwright";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs";
import { hashCredential } from "../../services/api/dist/identity.js";

const SECRET = "state14-e2e-secret";
const USERS = [
  { tenantId: "tenant-A", actorId: "browserA", passwordHash: hashCredential("browser-pw"), scopes: ["crm:read", "crm:write", "document:read"] },
];

let svc;
let browser;
const base = () => `http://127.0.0.1:${svc.port}`;

before(async () => {
  svc = await startService(0, { env: deterministicEnv(), auth: { secret: SECRET, users: USERS } });
  browser = await chromium.launch({ channel: "msedge", headless: true });
});
after(async () => {
  if (browser) await browser.close();
  if (svc) {
    svc.data.shutdown();
    svc.server.close();
  }
});

describe("STATE-14 E2E — browser identity lifecycle (AUTH -> AUTHENTICATED -> UNAUTHORIZED)", () => {
  it("a real credential yields a bearer; /api/auth/me resolves the Principal; an invalid bearer is 401", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));

    await page.goto(`${base()}/`, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async (b) => {
      const token = await (await fetch(`${b}/api/auth/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId: "tenant-A", actorId: "browserA", password: "browser-pw" }),
      })).json();

      const me = await fetch(`${b}/api/auth/me`, { headers: { authorization: `Bearer ${token.token}` } });
      const meBody = await me.json();

      // Invalidation: a bearer this server did not sign must be refused (simulated logout).
      const bad = await fetch(`${b}/api/auth/me`, { headers: { authorization: "Bearer tampered.token" } });
      const badBody = await bad.json();

      // Absent bearer is likewise unauthenticated.
      const none = await fetch(`${b}/api/auth/me`);
      const noneBody = await none.json();

      return {
        loginStatus: token.ok ? 200 : 401,
        hasToken: typeof token.token === "string" && token.token.includes("."),
        meStatus: me.status,
        me: meBody,
        badStatus: bad.status,
        bad: badBody,
        noneStatus: none.status,
        none: noneBody,
      };
    }, base());

    // AUTH: a real scrypt+HMAC credential exchange produced a usable bearer.
    assert.equal(result.loginStatus, 200, "correct credential authenticates in the browser");
    assert.ok(result.hasToken, "a signed bearer token is issued");

    // AUTHENTICATED API: the backend resolves the Principal from the VERIFIED bearer.
    assert.equal(result.meStatus, 200, JSON.stringify(result.me));
    assert.equal(result.me.tenantId, "tenant-A");
    assert.equal(result.me.actorId, "browserA");
    assert.equal(result.me.role, "editor", "role projected from the write scope");

    // UNAUTHORIZED API: a forged bearer and an absent bearer are both refused (fail closed).
    assert.equal(result.badStatus, 401);
    assert.equal(result.bad.error, "AUTH_INVALID");
    assert.equal(result.noneStatus, 401);
    assert.equal(result.none.error, "AUTH_REQUIRED");

    // The page itself raised no JavaScript error during the identity flow.
    assert.deepEqual(pageErrors, [], `no page JS errors, got: ${pageErrors.join(" | ")}`);

    await context.close();
  });
});

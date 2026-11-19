/** Debug instrumenté — capture console + frames WS réelles. */
import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";

const BASE = "http://localhost:3777";
const PASSWORD = "e2e-voice-dbg";
const WAV = path.resolve(process.cwd(), "docs/neutts/samples/juliette-gap.wav");

test.use({
  permissions: ["microphone"],
  launchOptions: { args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    `--use-file-for-fake-audio-capture=${WAV}`,
  ]},
});
test.setTimeout(150_000);

test("debug vocal complet", async ({ page, context, browserName }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const user = await provisionRealUser({
    email: `e2e-dbg-${stamp}@e2e.test`, password: PASSWORD,
    tenantSlug: `e2e-dbg-${stamp}`, label: "Debug vocal",
    scopes: ["voice:read", "voice:write"],
  });
  // login via page context pour récupérer le cookie
  const loginCtx = await context.browser()!.newContext();
  const lr = await loginCtx.request.post(`${BASE}/api/auth/login`, { data: { email: `e2e-dbg-${stamp}@e2e.test`, password: PASSWORD } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  await loginCtx.close();
  if (!cookie) throw new Error("login KO");
  await context.addCookies([{ name: "kelyos_session", value: cookie, domain: "localhost", path: "/" }]);

  page.on("console", (m) => console.log(`[console.${m.type()}]`, m.text().slice(0, 300)));
  page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
  page.on("websocket", (ws) => {
    console.log(`[ws OPEN] ${ws.url()}`);
    ws.on("framesent", (f) => {
      const p = typeof f.payload === "string" ? f.payload : "";
      if (p.includes("audio") || p.includes("session") || p.includes("response")) {
        console.log(`[ws >>]`, p.slice(0, 160));
      }
    });
    ws.on("framereceived", (f) => {
      const p = typeof f.payload === "string" ? f.payload : "";
      const t = p.match(/"type":"([^"]+)"/)?.[1];
      console.log(`[ws <<]`, t ?? p.slice(0, 80), p.length > 200 ? `(len ${p.length})` : "");
    });
    ws.on("close", () => console.log("[ws CLOSE]"));
  });

  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 45_000 });
  const mic = page.getByRole("button", { name: /session vocale/i }).first();
  await mic.click({ timeout: 15_000 });
  console.log("[test] micro cliqué, attente 75 s…");
  await page.waitForTimeout(50000);
  // état final de la surface
  const body = await page.locator("body").innerText();
  console.log("[body-tail]", body.slice(-800));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});

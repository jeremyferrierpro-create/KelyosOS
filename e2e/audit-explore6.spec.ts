/** Audit apps — via la bande E2E (data-dock-item lance directement). */
import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";
const BASE = "http://localhost:3777";
const SCOPES = ["voice:read","voice:write","mission:read","mission:write","tool:execute","project:read","project:write","crm:read","crm:write","erp:read","erp:write","production:read","production:write","identity:read","runtime:read","os:execute"];
const APPS = ["crm","erp","mail","calendar","workspaces","production","files","code","terminal","diagrammes","maquettes","dashboard","notes","settings"];
test.setTimeout(280_000);
test("toutes les apps", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `a6-${stamp}@e2e.test`;
  const user = await provisionRealUser({ email, password: "x", tenantSlug: `a6-${stamp}`, label: "a6", scopes: SCOPES });
  const lr = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password: "x" } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  await context.addCookies([{ name: "kelyos_session", value: cookie!, domain: "localhost", path: "/" }]);
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 130)); });
  page.on("pageerror", (e) => errors.push(`PAGEERROR ${String(e).slice(0, 130)}`));
  page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().replace(BASE,"").slice(0, 90)}`); });
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 60_000 });
  await page.waitForTimeout(1500);

  for (const app of APPS) {
    const before = errors.length;
    await page.locator(`[data-testid="dock-e2e-apps"] [data-dock-item="${app}"]`).dispatchEvent("click").catch(() => {});
    await page.waitForTimeout(2500);
    const win = page.locator(`[data-win-app="${app}"]`);
    const opened = await win.count().catch(() => 0);
    let snippet = "";
    if (opened > 0) {
      snippet = (await win.first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 180);
      await win.first().locator("button[title='Close']").click({ timeout: 2000 }).catch(() => page.keyboard.press("Escape").catch(() => {}));
      await page.waitForTimeout(400);
    }
    const appErr = errors.slice(before).filter((e) => !/favicon|\.ico/.test(e));
    console.log(`[audit] ${app}: ${opened > 0 ? "OK" : "KO"} — ${snippet}`);
    if (appErr.length) console.log(`        err: ${appErr.slice(0, 2).join(" || ")}`);
  }
  console.log("[audit] === ERREURS GLOBALES ===");
  [...new Set(errors)].slice(0, 60).forEach((e) => console.log("  ", e));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});

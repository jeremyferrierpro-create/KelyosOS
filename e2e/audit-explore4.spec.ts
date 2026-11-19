/** Audit final — chaque app du dock + voix, sélecteurs data-*. */
import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";

const BASE = "http://localhost:3777";
const PASSWORD = "audit-060d";
const WAV = path.resolve(process.cwd(), "docs/neutts/samples/juliette-gap.wav");
const SCOPES = ["voice:read","voice:write","mission:read","mission:write","tool:execute","project:read","project:write","crm:read","crm:write","erp:read","erp:write","production:read","production:write","identity:read","runtime:read","os:execute"];

const APPS: Array<[string, string]> = [
  ["gestion","crm"],["gestion","erp"],["gestion","mail"],["gestion","calendar"],
  ["projet","workspaces"],["projet","production"],["projet","files"],
  ["outils","code"],["outils","terminal"],["outils","diagrammes"],["outils","maquettes"],
  ["pilotage","dashboard"],["systeme","notes"],["systeme","settings"],
];

test.use({ permissions: ["microphone"], launchOptions: { args: ["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",`--use-file-for-fake-audio-capture=${WAV}`] } });
test.setTimeout(280_000);

test("chaque app + voix", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `audit4-${stamp}@e2e.test`;
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: `audit4-${stamp}`, label: "Audit4", scopes: SCOPES });
  const lr = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  await context.addCookies([{ name: "kelyos_session", value: cookie!, domain: "localhost", path: "/" }]);

  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 130)); });
  page.on("pageerror", (e) => errors.push(`PAGEERROR ${String(e).slice(0, 130)}`));
  page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().replace(BASE,"").slice(0, 90)}`); });

  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 60_000 });
  await page.waitForTimeout(1500);

  for (const [space, app] of APPS) {
    const before = errors.length;
    await page.locator(`[data-dock-space="${space}"]`).hover({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    const item = page.locator(`[data-testid="dock-app-${app}"]`);
    if (!(await item.isVisible().catch(() => false))) { console.log(`[audit] ${app}: ABSENT du menu ${space}`); continue; }
    await item.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const win = page.locator(`[data-win-app="${app}"]`);
    const opened = await win.count().catch(() => 0);
    let snippet = "";
    if (opened > 0) {
      snippet = (await win.first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 220);
      // fermer la fenêtre
      await win.first().locator("button[title='Close']").click({ timeout: 2000 }).catch(async () => {
        await page.keyboard.press("Escape").catch(() => {});
      });
      await page.waitForTimeout(400);
    }
    const appErrors = errors.slice(before).filter((e) => !e.includes("favicon"));
    console.log(`[audit] ${space}/${app}: fenêtre=${opened > 0 ? "OK" : "KO"} ${snippet}`);
    if (appErrors.length) console.log(`        erreurs: ${appErrors.slice(0, 3).join(" || ")}`);
  }

  // Voix : micro + 50 s
  const mic = page.getByRole("button", { name: /session vocale/i }).first();
  if (await mic.isVisible().catch(() => false) && !(await mic.isDisabled())) {
    await mic.click();
    console.log("[audit] voix : 50 s d'écoute (parole injectée)");
    await page.waitForTimeout(50_000);
    // la zone de résultat vocale : tout texte près de l'orbe
    const body = await page.locator("body").innerText();
    const interesting = body.split("\n").filter((l) => /VOUS|Kelyos|écoute|parle|réflé|traitement|indisponible|erreur|proposition|mémoire/i.test(l)).slice(0, 15);
    console.log("[audit] surface vocale:", JSON.stringify(interesting));
    const stop = page.getByRole("button", { name: /Arrêter la session vocale/i }).first();
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => null);
  } else console.log("[audit] micro absent/désactivé");

  console.log("[audit] === ERREURS GLOBALES ===");
  [...new Set(errors)].slice(0, 60).forEach((e) => console.log("  ", e));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});

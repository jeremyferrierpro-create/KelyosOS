/** Audit DOM — inventaire réel des espaces/apps + erreurs, sans screenshots. */
import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";

const BASE = "http://localhost:3777";
const PASSWORD = "audit-060b";
const SCOPES = [
  "voice:read","voice:write","mission:read","mission:write","tool:execute",
  "project:read","project:write","crm:read","crm:write","erp:read","erp:write",
  "production:read","production:write","identity:read","runtime:read","os:execute",
];

test.use({ permissions: ["microphone"] });
test.setTimeout(240_000);

test("inventaire DOM complet", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `audit2-${stamp}@e2e.test`;
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: `audit2-${stamp}`, label: "Audit2", scopes: SCOPES });
  const lr = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  await context.addCookies([{ name: "kelyos_session", value: cookie!, domain: "localhost", path: "/" }]);

  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 140)); });
  page.on("pageerror", (e) => errors.push(`PAGEERROR ${String(e).slice(0, 140)}`));
  page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().replace(BASE,"").slice(0, 100)}`); });

  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 60_000 });
  await page.waitForTimeout(2000);

  // 1. Inventaire des espaces et de leurs apps (attributs aria)
  const spaces = await page.locator("[data-dock-space]").evaluateAll((els) =>
    els.map((e) => ({ id: e.getAttribute("data-dock-space"), label: e.getAttribute("aria-label") })));
  console.log("[audit] ESPACES:", JSON.stringify(spaces));

  // 2. Ouvrir le menu de chaque espace et lister les apps
  for (const s of spaces) {
    await page.locator(`[data-dock-space="${s.id}"]`).hover();
    await page.waitForTimeout(500);
    const menu = page.locator(`[data-testid="dock-space-menu-${s.id}"]`);
    const items = await menu.locator("button, [role='button'], a").evaluateAll((els) =>
      els.map((e) => (e.textContent ?? "").trim()).filter(Boolean));
    console.log(`[audit] espace ${s.id} → apps:`, JSON.stringify(items));
  }

  // 3. État des puces de statut en-tête
  const chips = await page.locator("header, [class*='header'], body").first().innerText().catch(() => "");
  console.log("[audit] en-tête:", chips.slice(0, 300).replace(/\n+/g, " | "));

  // 4. Voice status complet
  const vs = await context.request.get(`${BASE}/api/voice/status`);
  const vbody = await vs.json();
  console.log("[audit] voice/status:", JSON.stringify(vbody.voice ?? vbody).slice(0, 900));

  // 5. Clic micro + 40 s de parole
  const mic = page.getByRole("button", { name: /session vocale/i }).first();
  const micVisible = await mic.isVisible().catch(() => false);
  const micDisabled = micVisible ? await mic.isDisabled() : "n/a";
  console.log(`[audit] micro visible=${micVisible} disabled=${micDisabled}`);
  if (micVisible && !micDisabled) {
    await mic.click();
    await page.waitForTimeout(40_000);
    // surface vocale : texte sous l'orbe
    const zone = await page.locator("body").innerText();
    const idx = zone.search(/VOUS ›|Kelyos|écoute|indisponible/i);
    console.log("[audit] surface:", zone.slice(Math.max(0, idx), idx + 500).replace(/\n+/g, " | "));
    const stop = page.getByRole("button", { name: /Arrêter la session vocale/i }).first();
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => null);
  }

  console.log("[audit] === ERREURS (dédupliquées) ===");
  [...new Set(errors)].slice(0, 50).forEach((e) => console.log("  ", e));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});

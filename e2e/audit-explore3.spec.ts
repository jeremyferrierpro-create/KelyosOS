/** Audit ciblé — ouverture des apps + voix, tout en try/catch. */
import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";

const BASE = "http://localhost:3777";
const PASSWORD = "audit-060c";
const SCOPES = ["voice:read","voice:write","mission:read","mission:write","tool:execute","project:read","project:write","crm:read","crm:write","erp:read","erp:write","production:read","production:write","identity:read","runtime:read","os:execute"];
const WAV = path.resolve(process.cwd(), "docs/neutts/samples/juliette-gap.wav");

test.use({ permissions: ["microphone"], launchOptions: { args: ["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",`--use-file-for-fake-audio-capture=${WAV}`] } });
test.setTimeout(180_000);

test("apps + voix", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `audit3-${stamp}@e2e.test`;
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: `audit3-${stamp}`, label: "Audit3", scopes: SCOPES });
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

  // Ouvrir chaque app via son entrée de menu (survol espace → clic app)
  // specs/069 : l'app `production` est visible sous le libellé « Atelier ».
  const APPS_UNDER_TEST = ["CRM","ERP","Agenda","Mail","Espaces","Files","Atelier","Code Runner","Terminal","Diagrammes","Maquettes","Dashboard","Notes","Settings"];
  for (const space of ["gestion","projet","outils","pilotage","systeme"]) {
    await page.locator(`[data-dock-space="${space}"]`).hover({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    const menu = page.locator(`[data-testid="dock-space-menu-${space}"]`);
    const btns = menu.locator("button");
    const n = await btns.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const label = (await btns.nth(i).innerText().catch(() => "")).trim();
      if (!APPS_UNDER_TEST.some((a) => label.toLowerCase().includes(a.toLowerCase()))) continue;
      await btns.nth(i).click({ timeout: 3000 }).catch((e) => console.log(`[audit] clic KO ${label}: ${String(e).slice(0, 80)}`));
      await page.waitForTimeout(1800);
      // fenêtres ouvertes : texte des titres
      const wins = await page.locator("[data-window], [class*='window'], [role='dialog']").evaluateAll((els) => els.map((e) => (e.textContent ?? "").slice(0, 80))).catch(() => []);
      console.log(`[audit] app «${label}» → fenêtres:`, JSON.stringify(wins.slice(0, 4)));
      // fermer : bouton fermer de la fenêtre ou Échap
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(300);
    }
  }

  // Voix : micro + 45 s
  const mic = page.getByRole("button", { name: /session vocale/i }).first();
  if (await mic.isVisible().catch(() => false) && !(await mic.isDisabled())) {
    await mic.click();
    console.log("[audit] session vocale démarrée, écoute 45 s…");
    await page.waitForTimeout(45_000);
    const body = await page.locator("body").innerText();
    const m = body.match(/VOUS ›[^\n]*|Kelyos[^\n]{0,120}|écoute[^\n]{0,80}|indisponible[^\n]{0,80}/g);
    console.log("[audit] surface vocale:", JSON.stringify((m ?? []).slice(0, 8)));
    const stop = page.getByRole("button", { name: /Arrêter la session vocale/i }).first();
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => null);
  } else console.log("[audit] micro absent/désactivé");

  console.log("[audit] === ERREURS ===");
  [...new Set(errors)].slice(0, 50).forEach((e) => console.log("  ", e));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});

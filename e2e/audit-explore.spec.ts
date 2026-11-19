/** Audit exploratoire réel — pilote Kelyos comme un utilisateur. */
import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";

const BASE = "http://localhost:3777";
const PASSWORD = "audit-060";
const SHOTS = path.resolve(process.cwd(), ".audit-shots");
const SCOPES = [
  "voice:read","voice:write","mission:read","mission:write","tool:execute",
  "project:read","project:write","crm:read","crm:write","erp:read","erp:write",
  "production:read","production:write","identity:read","runtime:read",
  "os:execute",
];
const WAV = path.resolve(process.cwd(), "docs/neutts/samples/juliette-gap.wav");

test.use({
  permissions: ["microphone"],
  launchOptions: { args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    `--use-file-for-fake-audio-capture=${WAV}`,
  ]},
});
test.setTimeout(300_000);

test("exploration complète du bureau", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `audit-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `audit-${stamp}`,
    label: "Audit 060", scopes: SCOPES,
  });
  const lr = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  if (!cookie) throw new Error(`login KO ${lr.status()}`);
  await context.addCookies([{ name: "kelyos_session", value: cookie, domain: "localhost", path: "/" }]);

  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); });
  page.on("pageerror", (e) => errors.push(`PAGEERROR ${String(e).slice(0, 160)}`));
  page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().slice(0, 110)}`); });

  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/01-bureau.png` });
  console.log("[audit] bureau chargé");

  // État voix
  const vs = await context.request.get(`${BASE}/api/voice/status`);
  console.log("[audit] voice/status", vs.status(), (await vs.text()).slice(0, 400));

  // Chaque espace du dock
  const spaces = await page.locator("[data-dock-space]").all();
  console.log(`[audit] ${spaces.length} espaces dock`);
  for (const sp of spaces) {
    const id = await sp.getAttribute("data-dock-space");
    await sp.hover();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/02-espace-${id}.png` });
    const menuApps = await page.locator(`[data-testid="dock-space-menu-${id}"] button, [data-testid="dock-space-menu-${id}"] [role="button"], [data-testid="dock-space-menu-${id}"] *`).count();
    console.log(`[audit] espace ${id} — menu items ~${menuApps}`);
  }

  // Ouvrir chaque app listée dans APPS via le menu espace
  const appButtons = await page.locator("[data-testid^='dock-space-menu-'] >> visible=true").all();
  console.log(`[audit] ${appButtons.length} entrées de menu visibles`);

  // Session vocale réelle (micro factice + parole)
  const mic = page.getByRole("button", { name: /session vocale/i }).first();
  if (await mic.isVisible().catch(() => false)) {
    await mic.click();
    console.log("[audit] micro cliqué — écoute 60 s de parole injectée");
    await page.waitForTimeout(60_000);
    await page.screenshot({ path: `${SHOTS}/03-voix.png` });
    const txt = await page.locator("body").innerText();
    console.log("[audit] surface vocale:", txt.slice(-600).replace(/\n+/g, " | "));
    const stop = page.getByRole("button", { name: /Arrêter la session vocale/i }).first();
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => null);
  } else {
    console.log("[audit] BOUTON MICRO INTROUVABLE");
  }

  console.log("[audit] === ERREURS NAVIGATEUR ===");
  [...new Set(errors)].slice(0, 40).forEach((e) => console.log("  ", e));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});

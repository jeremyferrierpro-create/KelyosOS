/**
 * AUDIT specs 060–067 — parcours réel dans le navigateur + sondes API.
 *
 * Usage : npx playwright test e2e/audit-060-067.spec.ts
 * Compte jetable provisionné (scopes larges), login via le VRAI formulaire,
 * navigation dock → espaces → apps → Paramètres/Voix. Capture console,
 * erreurs page, requêtes échouées et screenshots dans
 * %TEMP%/kelyos-audit-060-067 (jamais dans le dépôt).
 *
 * Ce test est un AUDIT : il rapporte, il n'affirme pas de PASS métier —
 * les constats sont imprimés en lignes `[AUDIT]` pour le rapport.
 */
import { test, expect, request as apiRequest } from "@playwright/test";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import * as dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "audit-060-067";
const SHOTS = path.join(os.tmpdir(), "kelyos-audit-060-067");
fs.mkdirSync(SHOTS, { recursive: true });

const SCOPES = [
  "voice:read", "voice:write", "mission:write", "mission:read",
  "tool:execute", "project:read", "project:write",
  "aidf:read", "aidf:write", "os:execute", "memory:read", "memory:write",
];

const consoleErrors: string[] = [];
/** Capture bornée : le bureau animé (orbe WebGL) peut figer screenshot() —
 *  une preuve visuelle manquée ne doit jamais tuer l'audit. */
async function shot(page: import("@playwright/test").Page, name: string) {
  try {
    await page.screenshot({ path: path.join(SHOTS, name), timeout: 8_000 });
  } catch {
    console.log(`[AUDIT] capture ${name} ignorée (timeout)`);
  }
}
const pageErrors: string[] = [];
const failedRequests: string[] = [];
const apiResults: Record<string, { status: number; note: string }> = {};

async function probe(api: Awaited<ReturnType<typeof apiRequest.newContext>>, name: string, url: string, opts: Parameters<typeof api.get>[1] = {}) {
  try {
    const r = await api.fetch(url, opts);
    const ct = r.headers()["content-type"] ?? "";
    let note = "";
    if (ct.includes("json")) {
      const j = await r.json().catch(() => null);
      note = JSON.stringify(j).slice(0, 220);
    } else {
      note = `ct=${ct}`;
    }
    apiResults[name] = { status: r.status(), note };
    console.log(`[AUDIT] API ${name} → ${r.status()} ${note.slice(0, 160)}`);
  } catch (e) {
    apiResults[name] = { status: 0, note: String(e).slice(0, 160) };
    console.log(`[AUDIT] API ${name} → ERREUR ${String(e).slice(0, 120)}`);
  }
}

test("audit 060-067 — parcours navigateur + sondes", async ({ page }) => {
  test.setTimeout(240_000);
  const stamp = Date.now().toString(36);
  const email = `audit-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `audit-${stamp}`,
    label: "Audit 060-067", scopes: SCOPES,
  });

  // ── Sondes API authentifiées (cookie de session API) ──
  const bootstrap = await apiRequest.newContext({ baseURL: BASE });
  const loginRes = await bootstrap.post("/api/auth/login", { data: { email, password: PASSWORD } });
  const token = (loginRes.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
  console.log(`[AUDIT] login API → ${loginRes.status()} token=${token ? "ok" : "ABSENT"}`);
  const api = await apiRequest.newContext({
    baseURL: BASE,
    extraHTTPHeaders: { cookie: `kelyos_session=${token}` },
  });

  await probe(api, "voice/status", "/api/voice/status");
  await probe(api, "voice/library", "/api/voice/library");
  await probe(api, "voicestudio/status", "/api/voice/voicestudio/status");
  await probe(api, "voicestudio/profiles", "/api/voice/voicestudio/profiles");
  await probe(api, "voice/memory", "/api/voice/memory");
  await probe(api, "voice/failures", "/api/voice/failures");
  await probe(api, "routines", "/api/routines");
  await probe(api, "aidf/docs", "/api/aidf/docs");
  await probe(api, "runtime/diagnostic", "/api/runtime/diagnostic");
  // Routes réelles : /api/dev/git/status, /api/dev/db/schema,
  // /api/dev/{files,envs,ops}?project=<uuid>, /api/dev/sandbox POST-only.
  for (const d of ["git/status", "db/schema", "files", "envs", "sandbox", "ops"]) {
    await probe(api, `dev/${d}`, `/api/dev/${d}`);
  }
  // TTS Piper — synthèse réelle courte
  try {
    const r = await api.fetch("/api/voice/speak", {
      method: "POST",
      data: { voice: "kelyos", text: "Audit vocal." },
    });
    const buf = await r.body();
    const riff = buf.length > 4 && buf[0] === 0x52 && buf[1] === 0x49;
    apiResults["voice/speak-piper"] = { status: r.status(), note: `bytes=${buf.length} riff=${riff}` };
    console.log(`[AUDIT] API voice/speak piper → ${r.status()} bytes=${buf.length} riff=${riff}`);
  } catch (e) {
    apiResults["voice/speak-piper"] = { status: 0, note: String(e).slice(0, 120) };
  }
  await api.dispose();
  await bootstrap.dispose();

  // ── Navigateur réel : login via le formulaire ──
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 300)));
  page.on("requestfailed", (r) => failedRequests.push(`${r.method()} ${r.url()} :: ${r.failure()?.errorText}`));
  page.on("response", (r) => {
    if (r.status() >= 400) failedRequests.push(`${r.request().method()} ${r.url()} → ${r.status()}`);
  });

  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  // Le bandeau `dock-e2e-apps` (rendu UNIQUEMENT sous navigator.webdriver)
  // est invisible mais recouvre le dock et intercepte les survols — on le
  // masque pour tester le VRAI parcours utilisateur (menus au survol).
  await page.addStyleTag({ content: '[data-testid="dock-e2e-apps"]{display:none!important}' });
  await page.waitForTimeout(3000);
  await shot(page, "01-boot.png");

  // Boot cinématique : « Entrer dans Kelyos » ou attente de sa fin auto.
  const enterBtn = page.locator('button:has-text("Entrer"), button:has-text("Entrer dans Kelyos")').first();
  if (await enterBtn.count()) {
    await enterBtn.click();
    console.log("[AUDIT] boot → « Entrer » cliqué");
  }
  await page.waitForTimeout(4000);
  await shot(page, "01b-bureau.png");

  // Login — SessionMenu : le formulaire vit dans le popover session
  // (bouton aria-haspopup="dialog" dans la barre de menus).
  const trigger = page.locator('button[aria-haspopup="dialog"]').first();
  if (await trigger.count()) {
    await trigger.click();
    await page.waitForTimeout(800);
    const emailInput = page.locator("#kelyos-session-email");
    if (await emailInput.count()) {
      await emailInput.fill(email);
      await page.locator("#kelyos-session-password").fill(PASSWORD);
      await page.locator('button[type="submit"]:has-text("connecter")').first().click();
      await page.waitForTimeout(5000);
      console.log("[AUDIT] login UI soumis");
    } else {
      console.log("[AUDIT] ⚠ popover session ouvert mais formulaire login absent");
      await shot(page, "02b-popover.png");
    }
  } else {
    console.log("[AUDIT] ⚠ déclencheur session introuvable");
  }
  await shot(page, "02-apres-login.png");
  // État de session lu dans le DOM pour confirmer
  const sessionLabel = await page.locator('button[aria-haspopup="dialog"]').first().innerText().catch(() => "?");
  console.log(`[AUDIT] session UI label: « ${sessionLabel.trim()} »`);

  // ── Parcours dock : chaque espace ──
  for (const space of ["gestion", "projet", "ia", "outils", "pilotage", "systeme"]) {
    const wrap = page.locator(`[data-dock-group="${space}"]`);
    if (await wrap.count()) {
      await wrap.hover();
      await page.waitForTimeout(700);
      await shot(page, `03-espace-${space}.png`);
      // section lanceurs externes attendue dans « outils »
      if (space === "outils") {
        const osSection = page.locator('[data-testid="dock-os-section"]');
        console.log(`[AUDIT] outils → section applications externes: ${await osSection.count() ? "PRÉSENTE" : "ABSENTE"}`);
        const osApps = await page.locator('[data-testid^="dock-os-app-"]').count();
        console.log(`[AUDIT] outils → ${osApps} lanceur(s) externe(s) listé(s)`);
      }
    } else {
      console.log(`[AUDIT] espace dock « ${space} » absent du DOM`);
    }
  }

  // ── Lancement d'apps sûres (fenêtres internes, pas d'effet externe) ──
  for (const appId of ["settings", "dev", "production", "notes", "files"]) {
    const btn = page.locator(`[data-testid="dock-app-${appId}"]`);
    // les apps sont dans les menus d'espace — ouvrir l'espace puis cliquer
    // classes réelles : notes→systeme, files→projet (DOCK_APP_GROUP)
    const group = { settings: "systeme", dev: "projet", production: "projet", notes: "systeme", files: "projet" }[appId];
    const wrap = page.locator(`[data-dock-group="${group}"]`);
    if (await wrap.count()) {
      await wrap.hover();
      await page.waitForTimeout(600);
      if (await btn.count()) {
        await btn.first().click();
        await page.waitForTimeout(1500);
        console.log(`[AUDIT] app « ${appId} » lancée via dock`);
      } else {
        console.log(`[AUDIT] ⚠ app « ${appId} » introuvable dans l'espace ${group}`);
      }
    }
    await shot(page, `04-app-${appId}.png`);
    // fermer la fenêtre si un bouton close existe
    const closeBtn = page.locator('[data-testid="window-close"], button[aria-label*="Fermer"], button[aria-label*="Close"]').first();
    if (await closeBtn.count()) await closeBtn.click().catch(() => {});
    await page.waitForTimeout(400);
  }

  // ── Paramètres → Voix : panneau VoiceStudio ──
  const settingsBtn = page.locator('[data-testid="dock-app-settings"]');
  const sysWrap = page.locator('[data-dock-group="systeme"]');
  if (await sysWrap.count()) {
    await sysWrap.hover();
    await page.waitForTimeout(600);
    if (await settingsBtn.count()) {
      await settingsBtn.first().click();
      await page.waitForTimeout(2000);
      await shot(page, "05-settings.png");
      // onglet Voix si présent
      const voiceTab = page.locator('button:has-text("Voix"), [role="tab"]:has-text("Voix")').first();
      if (await voiceTab.count()) {
        await voiceTab.click();
        await page.waitForTimeout(2000);
        await shot(page, "06-settings-voix.png");
        const vsPanel = page.locator("text=VoiceStudio").first();
        console.log(`[AUDIT] settings/voix → panneau VoiceStudio: ${await vsPanel.count() ? "PRÉSENT" : "ABSENT"}`);
      } else {
        console.log("[AUDIT] ⚠ onglet Voix introuvable dans Paramètres");
      }
    }
  }

  console.log("\n===== CONSTATS =====");
  console.log("API:", JSON.stringify(apiResults, null, 1));
  console.log(`consoleErrors(${consoleErrors.length}):`, consoleErrors.slice(0, 15));
  console.log(`pageErrors(${pageErrors.length}):`, pageErrors.slice(0, 15));
  console.log(`failedRequests(${failedRequests.length}):`, failedRequests.slice(0, 20));
  console.log(`screenshots → ${SHOTS}`);
});

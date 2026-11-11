/**
 * Feature voix — E2E Playwright : la chaîne vocale de Kelyos contre le serveur RÉEL.
 *
 * Cible : Next dev réel + base réelle + sidecar TTS réel (127.0.0.1:8765).
 * Aucune interception réseau : une preuve interceptée ne prouve que le mock.
 *
 * Ce que la preuve établit :
 *   V-01  l'orbe vocal s'ouvre depuis le dock (geste utilisateur explicite) ;
 *   V-02  la reconnaissance Web Speech est supportée par le navigateur de test ;
 *   V-03  la synthèse Web Speech est supportée ;
 *   V-04  la session gouvernée est active pour l'opérateur provisionné ;
 *   V-05  le sidecar TTS local répond /health en 200 (NeuTTS français) ;
 *   V-06  le clic micro produit un RÉSULTAT NOMMÉ : transcription, erreur française
 *         affichée (voice-failure) ou retour à l'état idle — jamais un silence ;
 *   V-07  le bouton micro porte un libellé accessible en français.
 *
 * Usage :
 *   $env:E2E_BASE_URL="http://localhost:3777"
 *   node node_modules/@playwright/test/cli.js test e2e/voice-e2e.spec.ts
 */
import path from "node:path";
import {
  test,
  expect,
  request as apiRequest,
  type BrowserContext,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const VOICE_SERVICE = process.env.KELYOS_VOICE_URL ?? "http://127.0.0.1:8000";
const TTS_SIDECAR = process.env.KELYOS_TTS_URL ?? "http://127.0.0.1:8765";
const PASSWORD = "voice-e2e-2026";
const VOICE_SCOPES = ["identity:read", "mission:read"];

let token = "";
let tenantId = "";

test.describe("Voix Kelyos — E2E", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    const email = `voice-e2e-${stamp}@e2e.test`;
    const user = await provisionRealUser({
      email,
      password: PASSWORD,
      tenantSlug: `voice-e2e-${stamp}`,
      label: "Opérateur E2E Voix",
      scopes: VOICE_SCOPES,
    });
    tenantId = user.tenantId;
    const api = await apiRequest.newContext({ baseURL: BASE });
    try {
      const login = await api.post("/api/auth/login", { data: { email, password: PASSWORD } });
      token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
      if (!login.ok() || token.length < 10) {
        throw new Error(`session réelle refusée → ${login.status()} ${(await login.text()).slice(0, 300)}`);
      }
    } finally {
      await api.dispose();
    }
  });

  test.afterAll(async () => {
    if (tenantId) {
      const db = getDb();
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantId));
      const [row] = await db
        .select({ id: kernelTenants.id })
        .from(kernelTenants)
        .where(eq(kernelTenants.id, tenantId))
        .limit(1);
      expect(row, `résidu après suppression du tenant ${tenantId}`).toBeUndefined();
    }
  });

  async function openDesktop(context: BrowserContext) {
    await context.addCookies([
      { name: "kelyos_session", value: token, domain: new URL(BASE).hostname, path: "/" },
    ]);
    const page = await context.newPage();
    await page.goto(BASE);
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    return page;
  }

  async function openOrb(page: import("@playwright/test").Page) {
    await page.getByTestId("jarvis-dock-trigger").click();
    await expect(page.getByTestId("voice-orb")).toBeVisible({ timeout: 10_000 });
  }

  test("V-01 : l'orbe vocal s'ouvre depuis le dock", async ({ context }) => {
    const page = await openDesktop(context);
    await openOrb(page);
    await page.close();
  });

  test("V-02 : reconnaissance Web Speech supportée", async ({ context }) => {
    const page = await openDesktop(context);
    const supported = await page.evaluate(
      () => "SpeechRecognition" in window || "webkitSpeechRecognition" in window,
    );
    expect(supported, "Chromium doit exposer webkitSpeechRecognition").toBe(true);
    await page.close();
  });

  test("V-03 : synthèse Web Speech supportée", async ({ context }) => {
    const page = await openDesktop(context);
    const supported = await page.evaluate(() => "speechSynthesis" in window);
    expect(supported).toBe(true);
    await page.close();
  });

  test("V-04 : session gouvernée active", async ({ context }) => {
    const page = await openDesktop(context);
    const session = await page.evaluate(async () => {
      const res = await fetch("/api/session", { credentials: "same-origin" });
      return { status: res.status, body: await res.json() };
    });
    expect(session.status).toBe(200);
    expect(session.body?.ok).not.toBe(false);
    await page.close();
  });

  test("V-05 : service vocal local Speaches répond en 200 (STT+TTS)", async ({ request }) => {
    const res = await request.get(`${VOICE_SERVICE}/health`);
    expect(res.status(), `Speaches injoignable sur ${VOICE_SERVICE} — démarrez le serveur vocal local`).toBe(200);
    // STT : le modèle faster-whisper medium doit être chargé
    const models = await request.get(`${VOICE_SERVICE}/v1/models`);
    expect(models.status()).toBe(200);
    const body = (await models.json()) as { data?: Array<{ id?: string }> };
    const ids = (body.data ?? []).map((m) => m.id ?? "");
    expect(ids.some((id) => id.includes("faster-whisper")), "aucun modèle STT faster-whisper installé").toBe(true);
    expect(ids.some((id) => id.includes("Kokoro")), "aucun modèle TTS Kokoro installé").toBe(true);
  });

  test("V-05b : sidecar TTS NeuTTS legacy répond en 200 (repli)", async ({ request }) => {
    const res = await request.get(`${TTS_SIDECAR}/health`);
    expect(res.status(), `sidecar TTS injoignable sur ${TTS_SIDECAR} — lancez python scripts/kelyos-tts-sidecar.py`).toBe(200);
    const body = (await res.json()) as { ok?: boolean; model?: string };
    expect(body.ok, `sidecar TTS en erreur : ${JSON.stringify(body)}`).toBe(true);
  });

  test("V-06 : le clic micro produit un résultat nommé, jamais un silence", async ({ context }) => {
    const page = await openDesktop(context);
    await openOrb(page);
    await page.getByTestId("voice-mic").click();
    // En headless sans micro réel : la reconnaissance doit NOMMER son échec
    // (voice-failure en français) ou rendre une transcription. On attend l'un des deux.
    const failure = page.getByTestId("voice-failure");
    const transcript = page.getByTestId("voice-transcript");
    const outcome = page.getByTestId("voice-outcome");
    await expect(failure.or(transcript).or(outcome)).toBeVisible({ timeout: 20_000 });
    if (await failure.isVisible()) {
      const text = await failure.innerText();
      expect(text.length, "le message d'échec doit être explicite").toBeGreaterThan(10);
    }
    // L'orbe reste fonctionnel après l'erreur : pas de boucle de retry muette.
    await expect(page.getByTestId("voice-orb")).toBeVisible();
    await page.close();
  });

  test("V-07 : le bouton micro porte un libellé accessible en français", async ({ context }) => {
    const page = await openDesktop(context);
    await openOrb(page);
    const label = await page.getByTestId("voice-mic").getAttribute("aria-label");
    expect(label).toMatch(/Parler à ARIA|Reconnaissance vocale indisponible/);
    await page.close();
  });
});

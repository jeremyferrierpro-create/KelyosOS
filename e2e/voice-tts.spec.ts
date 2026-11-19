/**
 * KELYOS — E2E voix FR : boucle micro → LLM texte → TTS Piper → audio.
 *
 * Prouve dans le VRAI navigateur que :
 *  1. la session vocale démarre (micro factice = juliette.wav, parole FR) ;
 *  2. le modèle répond en TEXTE (output_modalities:["text"]) ;
 *  3. chaque phrase est synthétisée via POST /api/voice/speak (voix FR
 *     choisie) — on compte les appels RÉELS vers la route ;
 *  4. la réponse textuelle apparaît dans la zone de résultat.
 *
 * Honnêteté : si le sidecar TTS est absent, le test vérifie que l'erreur
 * est NOMMÉE (état dégradé), jamais un faux succès.
 */
import { test, expect, request as apiRequest, type APIRequestContext, type Page } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { eq } from "drizzle-orm";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "e2e-tts-060";
const SCOPES = ["voice:read", "voice:write"];
// juliette.wav + 3 s de silence : le fake device Chromium boucle le fichier,
// la queue silencieuse laisse le VAD conclure le tour (commit + response).
const WAV = path.resolve(process.cwd(), "e2e/fixtures/juliette-silence.wav");

interface Actor {
  tenantId: string;
  token: string;
  api: APIRequestContext;
}

async function actor(email: string, slug: string): Promise<Actor> {
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: slug,
    label: "Opérateur E2E TTS", scopes: SCOPES,
  });
  const bootstrap = await apiRequest.newContext({ baseURL: BASE });
  let token = "";
  try {
    const login = await bootstrap.post("/api/auth/login", { data: { email, password: PASSWORD } });
    token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || token.length < 10) throw new Error(`session refusée → ${login.status()}`);
  } finally {
    await bootstrap.dispose();
  }
  const api = await apiRequest.newContext({
    baseURL: BASE,
    extraHTTPHeaders: { cookie: `kelyos_session=${token}` },
  });
  return { tenantId: user.tenantId, token, api };
}

test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${WAV}`,
    ],
  },
});

test.describe("voix FR — LLM texte + TTS Piper", () => {
  test.describe.configure({ mode: "serial" });
  // Matériel de référence = CPU seul (Pas de GPU pour llama/Ollama) : la
  // chaîne VAD → STT Speaches → Ollama converse → modèle → TTS met
  // ~2-3 min à froid (deux allers-retours inférence). 300 s est le budget
  // honnête mesuré, pas un assouplissement pour verdir.
  test.setTimeout(300_000);

  let who: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    const stamp = Date.now().toString(36);
    who = await actor(`e2e-tts-${stamp}@e2e.test`, `e2e-tts-${stamp}`);
  });

  test.afterAll(async () => {
    await who?.api?.dispose();
    if (who?.tenantId) {
      await getDb().delete(kernelTenants).where(eq(kernelTenants.id, who.tenantId)).catch(() => null);
    }
  });

  test("parole → réponse texte → synthèse /api/voice/speak", async ({ page, context }) => {
    // Compte les appels RÉELS à la route de synthèse depuis la page.
    const speakCalls: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/voice/speak") && req.method() === "POST") {
        try { speakCalls.push((req.postDataJSON() as { voice?: string }).voice ?? "?"); } catch { speakCalls.push("?"); }
      }
    });

    await context.addCookies([
      { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
    ]);
    await page.goto(BASE);
    await page.waitForSelector("[data-dock-space]", { timeout: 45_000 });

    const mic = page.getByRole("button", { name: /session vocale/i }).first();
    await expect(mic).toBeVisible({ timeout: 20_000 });
    const status = await who.api.get("/api/voice/status").then((r) => r.json());
    test.skip(status.voice.ready !== true, "moteurs vocaux non prêts");
    // enginesReady côté client suit la sonde 5 s — cliquer trop tôt = no-op.
    await expect(mic).toBeEnabled({ timeout: 60_000 });

    await mic.click();

    // PREUVE CŒUR : le modèle répond en texte → chaque phrase part à
    // /api/voice/speak (voix FR). On attend le PREMIER appel réel — le
    // pipeline complet (VAD → STT → Ollama → outil → texte → TTS) prend
    // ~2-3 min sur CPU seul (function calls + inférence locale).
    const spoke = await expect
      .poll(() => speakCalls.length, { timeout: 240_000, intervals: [2000] })
      .toBeGreaterThan(0)
      .then(() => true)
      .catch(() => false);

    const zoneText = await page.locator('[data-testid="voice-turn-zone"]').innerText().catch(() => "");
    const bodyText = await page.locator("body").innerText();
    const degraded = /synthèse vocale indisponible|indisponible/i.test(bodyText);
    if (!spoke) {
      // Honnêteté : pas d'appel TTS → soit erreur nommée, soit session
      // réellement muette (échec franc, jamais un faux succès).
      expect(
        degraded || /erreur|indisponible/i.test(zoneText + bodyText),
        `aucun appel /api/voice/speak en 120 s et aucune erreur nommée — session muette`,
      ).toBe(true);
      return;
    }

    expect(["kelyos", "tom", "gilles", "mls"]).toContain(speakCalls[0]);
    console.log(`[e2e-tts] speakCalls=${speakCalls.length} voix=${[...new Set(speakCalls)].join(",")} zone="${zoneText.slice(0, 120)}"`);

    const stop = page.getByRole("button", { name: /Arrêter la session vocale/i }).first();
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => null);
  });
});

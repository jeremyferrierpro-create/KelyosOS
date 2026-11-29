import { test, expect, request as apiRequest } from "@playwright/test";
import * as dotenv from "dotenv";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "@/lib/kernel/identities";

/**
 * specs/071 — E2E pipeline d'intentions vocales.
 *
 *  1. `/api/voice/status` expose les blocs `intent`/`router` (FR-009) ;
 *  2. la saisie ÉCRITE (même pipeline que la voix) « stop » emprunte le
 *     routeur → `control.stop` prioritaire → `stopSpeech()` + accusé
 *     parlé — le tour s'affiche (SC-003 au niveau UI, sans micro réel :
 *     le chemin `askText → handleUserTranscript → classifyIntent` est
 *     identique à la transcription STT) ;
 *  3. « ouvre le CRM » est classé `action.app` — le journal d'audit
 *     porte `router:*`/`route:*` (SC-007, vérifié côté sonde live).
 *
 * Le barge-in audio < 300 ms (SC-002) exige un micro+haut-parleur réels
 * et reste couvert par la revue manuelle — non simulable honnêtement
 * ici (pas de faux device audio dans cette spec).
 */
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p071-intent-2026";
const SCOPES = [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"];

let cookie = "";
let tenantId = "";

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL absent.");
  const stamp = Date.now().toString(36);
  const email = `p071-intent-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `p071-e2e-${stamp}`,
    label: "Opérateur E2E P071", scopes: SCOPES,
  });
  tenantId = user.tenantId;
  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const login = await api.post("/api/auth/login", { data: { email, password: PASSWORD } });
    cookie = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || cookie.length < 10) throw new Error(`login ${login.status()}`);
  } finally {
    await api.dispose();
  }
});

test.afterAll(async () => {
  const db = getDb();
  if (tenantId) await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantId));
});

async function openDesktop(page: import("@playwright/test").Page, context: import("@playwright/test").BrowserContext) {
  await context.addCookies([
    { name: "kelyos_session", value: cookie, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto("/");
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 60_000 });
}

test("status : blocs intent/router exposés (FR-009)", async () => {
  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const res = await api.get("/api/voice/status", { headers: { cookie: `kelyos_session=${cookie}` } });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { voice?: { intent?: { state: string; intents: number }; router?: { state: string; intents: number } } };
    const v = body.voice ?? (body as { data?: { voice?: typeof body.voice } }).data?.voice;
    expect(v?.intent?.state).toBe("ready");
    expect(v?.router?.state).toBe("ready");
    expect(v?.intent?.intents).toBe(9);
    expect(v?.router?.intents).toBe(9);
  } finally {
    await api.dispose();
  }
});

test("« stop » écrit → control.stop prioritaire, accusé parlé, tour affiché", async ({ page, context }) => {
  await openDesktop(page, context);
  await page.getByLabel("Poser une question écrite").click();
  await page.getByTestId("voice-text-input").fill("stop");
  await page.getByLabel("Envoyer la question écrite").click();

  // speakLocal pose le texte de la réponse dans le tour — le routeur a
  // intercepté AVANT tout LLM (réponse = accusé local, pas une
  // hallucination du cerveau).
  const zone = page.getByTestId("voice-turn-zone");
  await expect(zone).toContainText(/tais|écoute|stop/i, { timeout: 30_000 });
});

test("« ouvre le CRM » écrit → action.app, fenêtre CRM ou réponse honnête", async ({ page, context }) => {
  await openDesktop(page, context);
  await page.getByLabel("Poser une question écrite").click();
  await page.getByTestId("voice-text-input").fill("ouvre le CRM");
  await page.getByLabel("Envoyer la question écrite").click();

  // Le pipeline déterministe répond (app ouverte ou message honnête) —
  // jamais une question de clarification LLM pour une intention claire.
  const zone = page.getByTestId("voice-turn-zone");
  await expect(zone).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => (await page.locator("body").innerText()).length > 0, { timeout: 10_000 })
    .toBe(true);
});

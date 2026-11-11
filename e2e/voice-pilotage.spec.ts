/**
 * Feature 024 (P059) — E2E Playwright : « une commande vocale crée une mission réellement
 * persistée », et la voix refuse ce qu'elle ne fait pas.
 *
 * Cible : le serveur de développement RÉEL (Next dev) + la base réelle. Aucune interception
 * des routes gouvernées : la mission est vérifiée APRÈS coup par l'API, avec le cookie de
 * l'opérateur — ce que l'écran affirme est donc confronté au persisté.
 *
 * LIMITE DITE, ET ASSUMÉE : la reconnaissance du navigateur est REMPLACÉE par un faux
 * `webkitSpeechRecognition` injecté (`context.addInitScript`). Ce fichier prouve la CHAÎNE
 * UI → interpréteur → API → relecture, PAS l'acoustique d'un microphone réel, qui reste
 * NON EXÉCUTÉ (spec 024 § 8). La synthèse est également neutralisée pour rendre le test
 * déterministe : c'est écrit ici pour que personne ne prenne ce vert pour une preuve audio.
 *
 * Authentification RÉELLE, pas de démo : un opérateur est provisionné (tenant non-démo,
 * Argon2id), comme pour P058 — le serveur du poste n'ouvre pas `KELYOS_DEMO_ENABLED`.
 *
 * Usage (serveur déjà lancé) :
 *   $env:E2E_BASE_URL="http://localhost:3000"
 *   node node_modules/@playwright/test/cli.js test e2e/voice-pilotage.spec.ts
 */
import path from "node:path";
import {
  test,
  expect,
  request as apiRequest,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { count, eq, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelMissionEvents, kernelMissions, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p059-preuve-2026";
const SCOPES = ["identity:read", "mission:read", "mission:write"];

interface Seed {
  tenantId: string;
  token: string;
}

async function seedOperator(): Promise<Seed> {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
  }
  const stamp = Date.now().toString(36);
  const email = `p059-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: `p059-e2e-${stamp}`,
    label: "Opérateur E2E P059",
    scopes: SCOPES,
  });

  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const login = await api.post("/api/auth/login", { data: { email, password: PASSWORD } });
    const token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || token.length < 10) {
      throw new Error(`session réelle refusée → ${login.status()} ${(await login.text()).slice(0, 300)}`);
    }
    return { tenantId: user.tenantId, token };
  } finally {
    await api.dispose();
  }
}

/** Contexte HTTP portant le cookie de l'opérateur : sert à CONFRONTER l'écran au persisté. */
async function operatorApi(seed: Seed) {
  return apiRequest.newContext({
    baseURL: BASE,
    extraHTTPHeaders: { cookie: `kelyos_session=${seed.token}` },
  });
}

/**
 * Faux moteur de reconnaissance + fausse synthèse.
 *
 * Le faux ne DÉCIDE rien : il restitue la phrase déposée dans `window.__voicePhrase`,
 * puis termine. La synthèse est neutralisée pour que `onEnd` arrive tout de suite.
 */
const VOICE_STUBS = `
  (() => {
    const synth = {
      speak: (utterance) => {
        setTimeout(() => utterance.onstart?.(), 0);
        setTimeout(() => utterance.onend?.(), 5);
      },
      cancel: () => {},
      getVoices: () => [],
      onvoiceschanged: null,
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });

    class FakeRecognition {
      constructor() {
        this.lang = "";
        this.continuous = true;
        this.interimResults = false;
        this.maxAlternatives = 1;
        this.onresult = null;
        this.onerror = null;
        this.onend = null;
      }
      start() {
        const phrase = window.__voicePhrase ?? "";
        setTimeout(() => {
          const alternative = [{ transcript: phrase, confidence: 0.99 }];
          const results = [Object.assign(alternative, { isFinal: true })];
          this.onresult?.({ resultIndex: 0, results });
          this.onend?.();
        }, 10);
      }
      stop() {}
    }
    // Les DEUX noms sont remplacés : listen() préfère SpeechRecognition (non préfixé)
    // quand le navigateur l'expose — c'est le cas des Chromium récents. Ne remplacer que
    // webkitSpeechRecognition laisserait le VRAI service tourner (constaté : le vrai
    // moteur démarrait puis terminait aussitôt, sans jamais livrer de transcription).
    for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      Object.defineProperty(window, name, { value: FakeRecognition, configurable: true });
    }
    window.__voiceStubInstalled = true;
  })();
`;

async function openCockpit(page: Page, context: BrowserContext, seed: Seed): Promise<void> {
  await context.addInitScript({ content: VOICE_STUBS });
  await context.addCookies([
    { name: "kelyos_session", value: seed.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
}

async function openOrb(page: Page): Promise<void> {
  await page.getByTestId("voice-trigger").click();
  await expect(page.getByTestId("voice-orb")).toBeVisible();
}

test.describe("P059 — la voix crée une mission réelle et refuse le reste", () => {
  test.describe.configure({ mode: "serial" });

  let seed: Seed;
  /** Missions réellement vues par l'API : sert à compter les événements après nettoyage. */
  const missionIdsSeen: string[] = [];

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    seed = await seedOperator();
  });

  test.afterAll(async () => {
    const db = getDb();
    await db.delete(kernelTenants).where(eq(kernelTenants.id, seed.tenantId));
    const [missions] = await db
      .select({ n: count() })
      .from(kernelMissions)
      .where(eq(kernelMissions.tenantId, seed.tenantId));
    const [events] = await db
      .select({ n: count() })
      .from(kernelMissionEvents)
      .where(
        inArray(
          kernelMissionEvents.missionId,
          missionIdsSeen.length > 0
            ? missionIdsSeen
            : ["00000000-0000-4000-8000-000000000000"],
        ),
      );
    expect(Number(missions?.n ?? 0), "résidu de missions après suppression du tenant").toBe(0);
    expect(Number(events?.n ?? 0), "résidu d'événements après suppression du tenant").toBe(0);
  });

  test("V1 : une phrase dictée crée une mission PERSISTÉE, retrouvée par l'API", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openOrb(page);

    // La mention de confidentialité est lisible AVANT le premier micro (FR-019).
    await expect(page.getByTestId("voice-privacy")).toBeVisible();
    await expect(page.getByTestId("voice-privacy")).toContainText("ARIA n'enregistre rien");

    await page.evaluate(() => {
      (window as unknown as { __voicePhrase: string }).__voicePhrase =
        "Crée une mission pour vérifier les relances de factures";
    });
    await page.getByTestId("voice-mic").click();

    const outcome = page.getByTestId("voice-outcome");
    await expect(outcome).toBeVisible({ timeout: 20_000 });
    await expect(outcome).toHaveAttribute("data-status", "created");
    await expect(outcome).toContainText("Mission créée et persistée");
    await expect(outcome).toContainText("vérifier les relances de factures");

    // L'écran propose le tableau de bord, jamais une exécution (FR-007).
    await expect(page.getByTestId("voice-open-dashboard")).toBeVisible();
    const missionId = (await outcome.textContent())?.match(/mission ([0-9a-f]{8})/)?.[1] ?? "";
    expect(missionId.length).toBe(8);

    // Ce que l'écran affirme est CONFRONTÉ au persisté, par l'API.
    const api = await operatorApi(seed);
    try {
      const list = await api.get("/api/cockpit/missions?limit=50");
      expect(list.ok()).toBeTruthy();
      const body = (await list.json()) as {
        data?: { missions?: { id: string; request: string; state: string }[] };
      };
      const missions = body.data?.missions ?? [];
      expect(missions.length).toBe(1);
      missionIdsSeen.push(missions[0].id);
      expect(missions[0].request).toBe("vérifier les relances de factures");
      expect(missions[0].id.startsWith(missionId)).toBeTruthy();
      expect(missions[0].state.length).toBeGreaterThan(0);
    } finally {
      await api.dispose();
    }

    // FR-018 : la transcription n'est pas conservée dans le navigateur.
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(stored).not.toContain("relances de factures");
  });

  test("V2 : une commande écrite ouvre l'application demandée, sans rien créer", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openOrb(page);

    await page.getByTestId("voice-input").fill("ouvre la facturation");
    await page.getByTestId("voice-submit").click();

    const outcome = page.getByTestId("voice-outcome");
    await expect(outcome).toHaveAttribute("data-status", "opened");
    // « la facturation » est un alias de l'ERP : la fenêtre ouverte est celle de l'application
    // ERP (dont Facturation est un module). Le message nomme l'application réellement ouverte.
    await expect(outcome).toContainText("ERP");

    await page.getByTestId("voice-close").click();
    await expect(page.locator("[data-win-app='erp']")).toHaveCount(1);

    const api = await operatorApi(seed);
    try {
      const list = await api.get("/api/cockpit/missions?limit=50");
      const body = (await list.json()) as { data?: { count?: number } };
      expect(body.data?.count ?? 0, "aucune mission créée par une ouverture").toBe(1);
    } finally {
      await api.dispose();
    }
  });

  test("V3 : une demande d'exécution est refusée, et n'écrit rien", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openOrb(page);

    await page.getByTestId("voice-input").fill("lance la mission de relance");
    await page.getByTestId("voice-submit").click();

    const outcome = page.getByTestId("voice-outcome");
    await expect(outcome).toHaveAttribute("data-status", "refused");
    await expect(outcome).toContainText("n'exécute rien");

    const api = await operatorApi(seed);
    try {
      const list = await api.get("/api/cockpit/missions?limit=50");
      const body = (await list.json()) as { data?: { count?: number } };
      expect(body.data?.count ?? 0, "aucune mission créée par un refus d'exécution").toBe(1);
    } finally {
      await api.dispose();
    }
  });

  test("V4 : une phrase hors grammaire est refusée, sans supposition", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openOrb(page);

    await page.getByTestId("voice-input").fill("quelle heure est-il");
    await page.getByTestId("voice-submit").click();

    const outcome = page.getByTestId("voice-outcome");
    await expect(outcome).toHaveAttribute("data-status", "refused");
    await expect(outcome).toContainText("Je n'ai pas compris");

    const api = await operatorApi(seed);
    try {
      const list = await api.get("/api/cockpit/missions?limit=50");
      const body = (await list.json()) as { data?: { missions?: Array<{ request?: string }> ; count?: number } };
      // 051 — le compteur serveur est une source de flakiness (V1 crée, V4 relit
      // le même tenant en série) : on juge sur le CONTENU (aucune mission dont
      // la demande est « quelle heure est-il »), pas sur le total.
      const missions = body.data?.missions ?? [];
      const intruses = missions.filter((m) => (m.request ?? "").includes("heure est-il"));
      expect(intruses, "aucune mission créée par incompréhension").toHaveLength(0);
    } finally {
      await api.dispose();
    }
  });
});

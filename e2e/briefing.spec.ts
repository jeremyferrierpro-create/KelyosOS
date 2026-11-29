import { test, expect, request as apiRequest } from "@playwright/test";
import * as dotenv from "dotenv";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "@/lib/kernel/identities";

/**
 * specs/070 T033 — E2E briefing : 1er lancement → génération réelle +
 * overlay + parole ; reload → dédup SANS re-présentation (un artefact
 * existant n'est jamais re-joué en modal) ; intent « refais le briefing »
 * → version `manual` + overlay rouvert.
 *
 * Serveur réel (:3777) + Neon + Ollama : la génération passe par la VRAIE
 * chaîne (3 familles de sources → composition LLM), d'où les timeouts
 * larges — le hook beforeAll est borné à 30 s, la génération vit dans le
 * test lui-même.
 */
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p070-briefing-2026";
const SCOPES = [
  ...DEFAULT_REAL_USER_SCOPES,
  "voice:read", "voice:write",
  "mail:read", "calendar:read", "crm:read", "erp:read",
  "atelier:read", "notification:read",
];

let cookie = "";
let tenantId = "";

test.describe.configure({ mode: "serial", timeout: 420_000 });

test.beforeAll(async () => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL absent.");
  const stamp = Date.now().toString(36);
  const email = `p070-briefing-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `p070-e2e-${stamp}`,
    label: "Opérateur E2E P070", scopes: SCOPES,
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

async function history() {
  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const res = await api.get("/api/voice/briefings?kind=briefing", {
      headers: { cookie: `kelyos_session=${cookie}` },
    });
    const body = (await res.json()) as { data?: { briefings?: { trigger?: string; version?: number }[] } };
    return body?.data?.briefings ?? [];
  } finally {
    await api.dispose();
  }
}

test("1er lancement → briefing généré, overlay ouvert, texte persisté affiché", async ({ page, context }) => {
  await openDesktop(page, context);
  // Le greeting : today → null → POST auto → artefact prêt → overlay + parole.
  await expect(page.getByTestId("briefing-overlay")).toBeVisible({ timeout: 240_000 });
  // specs/074 — l'overlay s'ouvre dès l'état `generating` (« Briefing
  // chargement… ») : le titre et le corps n'arrivent qu'à la finalisation
  // de l'artefact. Le timeout par défaut (5 s) était structurellement
  // intenable sous charge — même exigence, attente réaliste.
  await expect(page.getByText("Briefing du matin")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator(".glass-strong p").first()).not.toBeEmpty({ timeout: 30_000 });
  // L'artefact est bien persisté côté API (trigger auto, status ready).
  // specs/074 — la liste peut mettre du temps à refléter un artefact encore
  // en cours de finalisation sous charge : on sonde au lieu d'une lecture
  // unique (l'exigence « exactement 1 auto » est inchangée).
  await expect.poll(async () => (await history()).filter((b) => b.trigger === "auto").length, {
    timeout: 60_000, intervals: [3_000],
  }).toBe(1);
});

test("reload → dédup SANS re-présentation (pas de modal, pas de re-lecture)", async ({ page, context }) => {
  await openDesktop(page, context);
  await page.reload();
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 60_000 });
  // Laisse le greeting se dérouler : un artefact existant n'ouvre PLUS
  // l'overlay (seule une génération à l'instant T le fait). Un débriefing
  // fraîchement créé après l'heure de coupure reste possible — on vérifie
  // que ce n'est JAMAIS le briefing du matin qui se re-présente.
  await page.waitForTimeout(12_000);
  const overlay = page.getByTestId("briefing-overlay");
  if (await overlay.isVisible().catch(() => false)) {
    await expect(page.getByText("Briefing du matin")).toHaveCount(0);
  }
  const briefings = await history();
  expect(briefings.filter((b) => b.trigger === "auto")).toHaveLength(1);
});

test("intent « refais le briefing » → version manuelle + overlay rouvert", async ({ page, context }) => {
  await openDesktop(page, context);

  // Saisie écrite = même pipeline que la voix (handleUserTranscript).
  await page.getByLabel("Poser une question écrite").click();
  await page.getByTestId("voice-text-input").fill("refais le briefing");
  await page.getByLabel("Envoyer la question écrite").click();

  // La force manuelle crée une version `manual` — on pollue l'API (la
  // génération LLM locale peut dépasser 30 s) puis l'overlay doit être
  // rouvert sur le nouvel artefact.
  await expect.poll(async () => (await history()).some((b) => b.trigger === "manual"), {
    timeout: 240_000, intervals: [5_000],
  }).toBe(true);
  // specs/074 — l'artefact `manual` est listé dès `generating` (insert de
  // départ) alors que l'overlay ne se rouvre qu'au RETOUR du POST
  // synchrone (composition LLM, `spoken` prêt) : le délai peut atteindre
  // la durée totale de génération sous charge.
  await expect(page.getByTestId("briefing-overlay")).toBeVisible({ timeout: 240_000 });
});

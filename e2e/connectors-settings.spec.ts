/**
 * Feature 025 (P061 / C-104, T020) — E2E : la section « Connecteurs » de Réglages.
 *
 * Cible : le serveur de développement RÉEL (Next dev) + la base RÉELLE. Aucune interception
 * réseau : une preuve interceptée ne prouve que le mock (leçon écrite dans
 * `navigation-parcours.spec.ts` et `p062-company-settings.spec.ts`). L'inventaire vient du
 * serveur, l'état est celui que la passerelle calcule.
 *
 * Ce que la preuve établit, sans en inventer un de plus :
 *   - un opérateur RÉEL provisionné avec `connector:read` voit la section, avec les onze
 *     connecteurs déclarés et des états honnêtes (`clé présente` / `réservé au produit`) ;
 *   - AUCUNE valeur de clé du serveur n'apparaît dans le DOM ni dans `localStorage` — la
 *     vérification compare le texte rendu aux valeurs RÉELLES lues côté serveur ;
 *   - un anonyme appelé par le même navigateur reçoit `401` du noyau, et la passerelle n'a
 *     rien à exposer ;
 *   - un compte SANS `connector:read` voit le refus NOMMÉ sur la section (« Droit insuffisant »),
 *     pas une liste vide — « interdit » et « absent » ne se ressemblent jamais à l'écran.
 *
 * Nettoyage mesuré en `afterAll` : suppression des tenants éphémères, relecture SQL à ZÉRO résidu.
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
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";
import { readCredential } from "@/lib/connectors/credentials";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p061-e2e-2026";

const CONNECTOR_SCOPES = ["identity:read", "connector:read"];
const NO_CONNECTOR_SCOPES = ["identity:read"];

interface Actor {
  tenantId: string;
  token: string;
}

/** Provisionne un opérateur réel et ouvre une session RÉELLE par `/api/auth/login`. */
async function actor(email: string, slug: string, scopes: string[]): Promise<Actor> {
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: slug, label: "Opérateur E2E P061", scopes });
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

async function openSettings(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='settings']").click();
  await page.getByTestId("settings-tab-connecteurs").click();
  await expect(page.getByTestId("settings-panel-connecteurs")).toBeVisible({ timeout: 20_000 });
}

async function deleteTenant(id: string): Promise<void> {
  const db = getDb();
  await db.delete(kernelTenants).where(eq(kernelTenants.id, id));
  const [row] = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(eq(kernelTenants.id, id)).limit(1);
  expect(row, `résidu après suppression du tenant ${id}`).toBeUndefined();
}

/** Les clés dont la valeur RÉELLE sert de comparaison anti-fuite (celles présentes côté serveur). */
async function liveKeyValues(): Promise<Array<{ name: string; value: string }>> {
  const names = ["GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "FIGMA_TOKEN", "SERPAPI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"];
  const out: Array<{ name: string; value: string }> = [];
  for (const name of names) {
    const cred = await readCredential(name);
    if (cred.ok) out.push({ name, value: cred.value });
  }
  return out;
}

test.describe("P061 E2E — Réglages · section Connecteurs (passerelle gouvernée)", () => {
  test.describe.configure({ mode: "serial" });

  let operator: Actor; // connector:read → l'inventaire est ouvert
  let outsider: Actor; // session valide SANS connector:read → le refus est NOMMÉ
  const stamp = Date.now().toString(36);

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    operator = await actor(`p061-operateur-${stamp}@e2e.test`, `p061-operateur-${stamp}`, CONNECTOR_SCOPES);
    outsider = await actor(`p061-sans-portee-${stamp}@e2e.test`, `p061-sans-portee-${stamp}`, NO_CONNECTOR_SCOPES);
  });

  test.afterAll(async () => {
    if (operator?.tenantId) await deleteTenant(operator.tenantId);
    if (outsider?.tenantId) await deleteTenant(outsider.tenantId);
  });

  test("C1 : l'opérateur voit les onze connecteurs avec leurs états honnêtes, et ZÉRO secret", async ({ page, context }) => {
    await openSettings(page, context, operator);
    const section = page.getByTestId("connectors-section");
    await expect(section).toBeVisible({ timeout: 20_000 });

    // Table fermée : les onze lignes sont là, identifiées par leur id de contrat.
    for (const id of [
      "search.serpapi", "llm.gemini", "llm.groq", "llm.openrouter", "llm.xai", "design.figma",
      "llm.openai", "llm.anthropic", "search.duckduckgo", "search.wikipedia", "image.pollinations",
    ]) {
      await expect(page.getByTestId(`connector-state-${id}`)).toBeVisible();
    }

    // Les produits portent l'état `reserved` RENDU PAR LE SERVEUR, pas calculé par l'écran.
    await expect(page.getByTestId("connector-state-llm.openai")).toContainText("Capacité du produit");

    // Anti-fuite, comparé aux valeurs RÉELLES du serveur : ni le DOM, ni localStorage ne les contiennent.
    const secrets = await liveKeyValues();
    expect(secrets.length, "au moins une clé serveur présente pour que la sonde anti-fuite ait un sens").toBeGreaterThan(0);
    const domText = await section.innerText();
    const storage = await page.evaluate(() => {
      const parts: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        parts.push(k ?? "", String(localStorage.getItem(k ?? "") ?? ""));
      }
      return parts.join("\n");
    });
    for (const { name, value } of secrets) {
      expect(domText, `le DOM rend la valeur de ${name}`).not.toContain(value);
      expect(storage, `localStorage rend la valeur de ${name}`).not.toContain(value);
    }
  });

  test("C2 : un compte sans connector:read voit le refus NOMMÉ, jamais une liste vide", async ({ page, context }) => {
    await openSettings(page, context, outsider);
    await expect(page.getByTestId("connectors-error")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("connectors-error")).toContainText("connector:read");
    // Distinction fondatrice : « interdit » ne rend pas une liste vide qui se lirait « rien n'existe ».
    await expect(page.getByTestId("connectors-section")).toHaveCount(0);
  });

  test("C3 : anonyme → 401 du noyau sur la route réelle, aucune donnée servie", async () => {
    const api = await apiRequest.newContext({ baseURL: BASE });
    try {
      const res = await api.get("/api/connectors");
      expect(res.status()).toBe(401);
      const body = (await res.json()) as { ok: boolean; error?: { code?: string }; data?: unknown };
      expect(body.ok).toBe(false);
      expect(body.error?.code).toBe("unauthorized");
      expect(body.data).toBeUndefined();
    } finally {
      await api.dispose();
    }
  });
});

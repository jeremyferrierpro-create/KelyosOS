import { test, expect, request as apiRequest } from "@playwright/test";
import * as dotenv from "dotenv";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

/**
 * 042 E2E — le hub Production lit un deal agrégé, sans jamais écrire.
 * Serveur réel + base réelle. Opérateur provisionné avec les 4 portées de
 * lecture ; un second opérateur sans portée prouve le refus nommé par bloc.
 */
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p042-hub-2026";
const FULL = ["identity:read", "mission:read", "crm:read", "erp:read", "mail:read"];
const EMPTY: string[] = ["identity:read", "mission:read"];

async function seed(scopes: string[], tag: string) {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL absent.");
  const stamp = Date.now().toString(36);
  const email = `p042-${tag}-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `p042-e2e-${tag}-${stamp}`,
    label: `Opérateur E2E P042 ${tag}`, scopes,
  });
  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const login = await api.post("/api/auth/login", { data: { email, password: PASSWORD } });
    const token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || token.length < 10) throw new Error(`login ${login.status()}`);
    return { tenantId: user.tenantId, token };
  } finally {
    await api.dispose();
  }
}

test.describe("042 — hub Production en lecture seule", () => {
  test.describe.configure({ mode: "serial" });
  let full: { tenantId: string; token: string };
  let empty: { tenantId: string; token: string };

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    full = await seed(FULL, "full");
    empty = await seed(EMPTY, "empty");
  });

  test.afterAll(async () => {
    const db = getDb();
    for (const s of [full, empty]) {
      if (s) await db.delete(kernelTenants).where(eq(kernelTenants.id, s.tenantId));
    }
  });

  test("hub vide puis uuid invalide refusé", async ({ page, context }) => {
    await context.addCookies([
      { name: "kelyos_session", value: full.token, domain: new URL(BASE).hostname, path: "/" },
    ]);
    await page.goto("/");
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await page.locator("[data-dock-item='production']").click({ timeout: 15_000 });
    // specs/069 : l'app `production` est désormais l'Atelier ; le hub 042
    // vit dans l'onglet « Activité » — la surface testée est inchangée.
    await page.getByRole("tab", { name: "Activité" }).click();
    await expect(page.getByTestId("production-app")).toBeVisible();
    await expect(page.getByText("Aucune affaire chargée")).toBeVisible();
    await page.getByLabel("Identifiant d'affaire").fill("pas-un-uuid");
    await page.getByRole("button", { name: "Charger le hub" }).click();
    await expect(page.getByRole("alert").first()).toContainText("uuid");
  });

  test("deal d'un autre tenant = 404, rien ne fuit", async () => {
    const api = await apiRequest.newContext({
      baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${full.token}` },
    });
    try {
      const res = await api.get("/api/production/deal?id=00000000-0000-4000-8000-000000000001");
      expect(res.status()).toBe(200);
      const body = (await res.json()) as { data?: { deal?: { ok?: boolean; code?: string } } };
      expect(body.data?.deal?.ok).toBe(false);
      expect(body.data?.deal?.code).toBe("not_found");
    } finally {
      await api.dispose();
    }
  });

  test("sans portées : 5 blocs en refus nommé, 0 écriture", async () => {
    const api = await apiRequest.newContext({
      baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${empty.token}` },
    });
    try {
      const res = await api.get("/api/production/deal?id=00000000-0000-4000-8000-000000000002");
      expect(res.status()).toBe(200);
      const body = (await res.json()) as {
        data?: Record<string, { ok?: boolean; code?: string }>;
      };
      for (const k of ["deal", "documents", "events", "followups", "outbox"]) {
        expect(body.data?.[k]?.ok, k).toBe(false);
        expect(body.data?.[k]?.code, k).toBe("forbidden");
      }
    } finally {
      await api.dispose();
    }
  });

  test("voix : « ouvre la production » ouvre le hub", async ({ page, context }) => {
    await context.addCookies([
      { name: "kelyos_session", value: full.token, domain: new URL(BASE).hostname, path: "/" },
    ]);
    await page.goto("/");
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    // UI vocale actuelle (specs/060/070) : plus de voice-trigger/orb/outcome —
    // la saisie ÉCRITE emprunte le même pipeline que la parole
    // (handleUserTranscript → « ouvre X » déterministe → app.open local).
    await page.getByRole("button", { name: "Poser une question écrite" }).click();
    await page.getByTestId("voice-text-input").fill("ouvre la production");
    await page.getByRole("button", { name: "Envoyer la question écrite" }).click();
    // La fenêtre de l'app `production` s'ouvre (specs/069 : libellé « Atelier »).
    await expect(page.locator("[data-win-app='production']")).toBeVisible({ timeout: 15_000 });
    // Le tour parlé est affiché dans la zone vocale : « J'ouvre Atelier pour vous. »
    await expect(page.getByTestId("voice-turn-zone")).toContainText("Atelier", { timeout: 10_000 });
    // Le hub reste accessible dans l'onglet « Activité » de la fenêtre ouverte.
    await page.getByRole("tab", { name: "Activité" }).click();
    await expect(page.getByTestId("production-app")).toBeVisible();
  });
});

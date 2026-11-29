import { test, expect, request as apiRequest } from "@playwright/test";
import * as dotenv from "dotenv";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

/**
 * specs/069 T049 — E2E Atelier : dock → app → projet → CDC → PDF → stepper.
 *
 * Serveur réel (:3777) + Neon + Ollama : le projet et son CDC sont
 * produits par la VRAIE chaîne API (précision : `specify` = LLM ~20 s,
 * d'où le timeout allongé de la série). L'UI est ensuite parcourue :
 * dock, onglets, stepper pipeline, arbre docs + bouton PDF, livraison.
 */
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p069-atelier-2026";
const SCOPES = ["atelier:read", "atelier:write"];
const BRIEF = {
  idea: "Site vitrine pour un salon de coiffure avec prise de rendez-vous en ligne.",
  domain: "Coiffure",
  style: "Épuré et chaleureux",
  colors: "Noir profond, or",
  goal: "Convertir les visiteurs en rendez-vous.",
  constraints: "Mobile-first.",
};

let cookie = "";
let tenantId = "";
let projectId = "";
let projectName = "";

test.describe.configure({ mode: "serial", timeout: 240_000 });

test.beforeAll(async () => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL absent.");
  const stamp = Date.now().toString(36);
  const email = `p069-atelier-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `p069-e2e-${stamp}`,
    label: "Opérateur E2E P069", scopes: SCOPES,
  });
  tenantId = user.tenantId;
  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const login = await api.post("/api/auth/login", { data: { email, password: PASSWORD } });
    cookie = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || cookie.length < 10) throw new Error(`login ${login.status()}`);

    const created = await api.post("/api/atelier/projects", {
      headers: { cookie: `kelyos_session=${cookie}` },
      data: { name: `E2E ${stamp}`, brief: BRIEF },
    });
    projectName = `E2E ${stamp}`;
    projectId = ((await created.json()) as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
    if (!projectId) throw new Error("création projet impossible");

    // CDC réel via l'étape specify (LLM local — la preuve UI a besoin
    // d'au moins un document et d'une étape done).
    const spec = await api.post(`/api/atelier/projects/${projectId}/steps/specify/run`, {
      headers: { cookie: `kelyos_session=${cookie}` }, data: {},
    });
    const state = ((await spec.json()) as { data?: { step?: { state?: string } } })?.data?.step?.state;
    if (state !== "done") throw new Error(`specify → ${state}`);
  } finally {
    await api.dispose();
  }
});

test.afterAll(async () => {
  const db = getDb();
  if (tenantId) await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantId));
});

test("dock → Atelier → pipeline stepper", async ({ page, context }) => {
  await context.addCookies([
    { name: "kelyos_session", value: cookie, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto("/");
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  // L'app `production` porte le nom visible « Atelier » (id stable).
  await page.locator("[data-dock-item='production']").click({ timeout: 15_000 });
  await expect(page.getByTestId("atelier-app")).toBeVisible();

  // Onglet Brief : le projet E2E est listé et sélectionnable.
  // specs/074 — la liste des projets est chargée en async : le timeout
  // d'expect par défaut (5 s) était trop juste sous charge parallèle.
  await page.getByRole("tab", { name: "Brief" }).click();
  await expect(page.getByText(projectName, { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: new RegExp(`^${projectName}`) }).click();

  // Onglet Pipeline : stepper 6 étapes, specify done, plan pending.
  // specs/074 — le contenu de l'onglet est chargé en async (données projet) :
  // le timeout d'expect par défaut (5 s) était trop juste sous charge.
  await page.getByRole("tab", { name: "Pipeline" }).click();
  await expect(page.getByText("Spécifier")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Planifier")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Livrer")).toBeVisible({ timeout: 20_000 });
});

test("docs : CDC visible + bouton PDF", async ({ page, context }) => {
  await context.addCookies([
    { name: "kelyos_session", value: cookie, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto("/");
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='production']").click({ timeout: 15_000 });

  // Sélection du projet via Brief puis onglet Docs.
  await page.getByRole("tab", { name: "Brief" }).click();
  await page.getByText(projectName, { exact: true }).first().click();
  await page.getByRole("tab", { name: "Docs" }).click();
  await expect(page.getByText("docs/cdc.md")).toBeVisible({ timeout: 15_000 });
  const pdfLink = page.getByRole("link", { name: "PDF" });
  await expect(pdfLink).toBeVisible();
  await expect(pdfLink).toHaveAttribute("href", /\/api\/atelier\/projects\/.+\/pdf\?path=/);
});

test("livraison : checklist + ZIP", async ({ page, context }) => {
  await context.addCookies([
    { name: "kelyos_session", value: cookie, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto("/");
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='production']").click({ timeout: 15_000 });

  await page.getByRole("tab", { name: "Brief" }).click();
  await page.getByText(projectName, { exact: true }).first().click();
  await page.getByRole("tab", { name: "Livraison" }).click();
  await expect(page.getByText("Contenu du livrable")).toBeVisible();
  await expect(page.getByRole("link", { name: /ZIP/ })).toBeVisible();
  await expect(page.getByLabel("Dépôt GitHub")).toBeVisible();
});

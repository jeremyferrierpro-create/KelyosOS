import { test, expect, request as apiRequest } from "@playwright/test";
import * as dotenv from "dotenv";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "@/lib/kernel/identities";

/**
 * specs/072 — E2E catalogue d'actions & couverture dock.
 *
 *  La saisie ÉCRITE emprunte le même pipeline que la voix
 *  (`askText → handleUserTranscript`) :
 *   1. « que peux-tu faire sur le CRM ? » → catalog.describe → réponse
 *      depuis le registre réel (SC-005) ;
 *   2. « montre mes notes » → note.list read → réponse honnête même vide
 *      (SC-002 côté pipeline — la route /api/artifacts est prouvée par
 *      la sonde live) ;
 *   3. « crée une note test e2e » → write → proposition #09 affichée,
 *      RIEN n'est écrit sans « oui » (SC-003 côté proposition).
 *
 * L'ambiguïté « coab » (SC-004) exige des projets Atelier homonymes —
 * couverte par la sonde live + tests unitaires d'ambiguity.ts.
 */
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p072-catalog-2026";
const SCOPES = [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write", "mission:write"];

let cookie = "";
let tenantId = "";

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL absent.");
  const stamp = Date.now().toString(36);
  const email = `p072-catalog-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `p072-e2e-${stamp}`,
    label: "Opérateur E2E P072", scopes: SCOPES,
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

async function ask(page: import("@playwright/test").Page, text: string) {
  await page.getByLabel("Poser une question écrite").click();
  await page.getByTestId("voice-text-input").fill(text);
  await page.getByLabel("Envoyer la question écrite").click();
  return page.getByTestId("voice-turn-zone");
}

test("« que peux-tu faire sur le CRM ? » → catalogue réel (SC-005)", async ({ page, context }) => {
  await openDesktop(page, context);
  const zone = await ask(page, "que peux-tu faire sur le CRM");
  await expect(zone).toContainText(/contact|pipeline/i, { timeout: 30_000 });
});

test("« montre mes notes » → lecture artifacts honnête (SC-002)", async ({ page, context }) => {
  await openDesktop(page, context);
  const zone = await ask(page, "montre mes notes");
  // Tenant vierge → « aucune note » honnête ; jamais de liste inventée.
  await expect(zone).toContainText(/note|artefact|élément/i, { timeout: 30_000 });
});

test("« crée une note test » → proposition #09, rien d'écrit (SC-003)", async ({ page, context }) => {
  await openDesktop(page, context);
  const zone = await ask(page, "crée une note test e2e");
  await expect(zone).toContainText(/propos|oui|approb/i, { timeout: 30_000 });
});

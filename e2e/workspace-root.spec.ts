/**
 * 039 · T015 — E2E (SC-007) : le panneau « Atelier » de l'écran Espaces, bout-en-bout RÉEL.
 *
 * Serveur réel (next dev, loopback:3777) + base Neon réelle + VRAI disque. Aucune simulation :
 * l'opérateur est un vrai compte provisionné (portées serveur `project:read`+`project:write`),
 * son projet est une vraie ligne `kernel_projects` sans racine, et le provisionnement passe par
 * le VRAI `POST /api/projects/[id]/workspace` qui écrit le dossier sous la racine mère.
 *
 * Ce que la scène prouve (FR-015/FR-016/FR-017, SC-007) :
 *   1. un projet sans atelier affiche « Atelier non provisionné. » et l'invite de provisionnement ;
 *   2. provisionner DEPUIS L'ÉCRAN (two-step, la cible est nommée avant écriture) crée la racine ;
 *   3. l'état repasse à « Atelier provisionné — <chemin> », le CHEMIN EST AFFICHÉ ;
 *   4. un second provisionnement n'est plus proposable à l'écran (le formulaire a disparu :
 *      `canProvision` n'est vrai que sur `missing`) — refus à l'écran, pas seulement côté API ;
 *   5. **0** erreur console, et **0** requête HTTP ≥ 400 sur l'endpoint d'atelier.
 *
 * Nettoyage STRICTEMENT borné : le tenant/projet/session/crédidentité/identité créés par ce run
 * sont supprimés, le dossier d'atelier créé est retiré. Résidu visé : **0**.
 *
 * Prérequis : DATABASE_URL (Neon de test). Sans base, la suite est déclarée et sautée.
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import * as dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "e2e-atelier-2026";
// Portées d'un opérateur d'atelier (serveur-authoritatives — jamais élargies par le client).
const SCOPES = ["identity:read", "mission:read", "project:read", "project:write"];

// État collecté pour le nettoyage (réservé à CE run uniquement).
const runStamp = Date.now().toString(36);
const email = `e2e-atelier-${runStamp}@atelier.test`;
const tenantSlug = `e2e-atelier-${runStamp}`;
const folderName = `e2e-atelier-${runStamp}`;
let createdTenantId = "";
let createdProjectId = "";

async function loginOperator(request: APIRequestContext, tok: { value: string }): Promise<void> {
  const res = await request.post(`${BASE}/api/auth/login`, {
    data: { email, password: PASSWORD },
    headers: { Origin: BASE },
  });
  expect(res.ok(), `connexion réel attendu OK, reçu ${res.status()}`).toBeTruthy();
  const sc = res.headers()["set-cookie"] ?? "";
  const m = sc.match(/kelyos_session=([^;]+)/);
  tok.value = m ? m[1] : "";
  expect(tok.value, "cookie kelyos_session posé à la connexion").toBeTruthy();
}

test.describe("039 T015 — Atelier (provisionnement confiné) depuis l'écran Espaces", () => {
  test.setTimeout(150_000);

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
    if (!process.env.DATABASE_URL) return; // suite sautée faute de base
    const { provisionRealUser } = await import("../src/lib/kernel/identities");
    const { getDb } = await import("../src/lib/db");
    // Tables du schéma via le module `schema` directement : le ré-export `export *` du module
    // compilé `db` n'est pas enumerable en import dynamique (interop CJS).
    const { kernelProjects } = await import("../src/lib/db/schema");
    const workshop = process.env.KELYOS_WORKSHOP_ROOT;
    // La racine mère doit exister comme dossier : sinon l'admin répond workshop_root_not_a_directory.
    if (workshop) fs.mkdirSync(workshop, { recursive: true });

    const u = await provisionRealUser({ email, password: PASSWORD, tenantSlug, label: "Opérateur atelier E2E", scopes: SCOPES });
    createdTenantId = u.tenantId;
    const [proj] = await getDb()
      .insert(kernelProjects)
      .values({ tenantId: u.tenantId, slug: `e2e-atelier-${runStamp}`, name: "Espace atelier E2E", workspaceRoot: null })
      .returning();
    createdProjectId = proj.id;
  });

  test("provisionner l'atelier depuis l'écran, relire l'état, et ne plus pouvoir re-provisionner", async ({
    page,
    context,
  }) => {
    test.skip(!createdProjectId, "DATABASE_URL absent : suite sautée");

    // Erreurs console et requêtes d'atelier ≥ 400 : collectées pour l'assertion finale (SC-007).
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));
    const workspaceFailures: number[] = [];
    page.on("response", (res) => {
      if (res.url().includes("/workspace") && res.status() >= 400) workspaceFailures.push(res.status());
    });

    // Authentifie le navigateur par le cookie d'une VRAIE connexion opérateur.
    const tok = { value: "" };
    await loginOperator(context.request, tok);
    await context.addCookies([{ name: "kelyos_session", value: tok.value, url: BASE }]);

    const panel = page.getByTestId(`workspace-root-panel-${createdProjectId}`);
    const state = page.getByTestId(`workspace-root-state-${createdProjectId}`);

    // Ouvre Espaces (desktop → dock).
    await page.goto(BASE);
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await page.locator("[data-dock-item='workspaces']").click();

    // 1) Le panneau lit l'état serveur : « Atelier non provisionné. » + invite de provisionnement.
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(state).toContainText("Atelier non provisionné", { timeout: 20_000 });
    const input = page.locator(`#ws-folder-${createdProjectId}`);
    const provisionBtn = page.getByTestId(`workspace-provision-btn-${createdProjectId}`);
    await expect(input).toBeVisible();
    await expect(provisionBtn).toBeDisabled(); // aucune écriture tant que la cible n'est pas nommée

    // 2) Provisionner DEPUIS l'écran : on nomme le dossier, puis confirmation explicite (FR-016).
    await input.fill(folderName);
    await expect(provisionBtn).toBeEnabled();
    await provisionBtn.click();
    const confirm = page.getByTestId(`workspace-provision-confirm-${createdProjectId}`);
    await expect(confirm).toBeVisible();
    await expect(panel.getByText(folderName)).toBeVisible(); // la cible est nommée AVANT écriture
    await confirm.click();

    // 3) L'état repasse à « Atelier provisionné — <chemin> », chemin affiché (FR-015).
    await expect(state).toContainText("Atelier provisionné", { timeout: 30_000 });
    await expect(state).toContainText(folderName, { timeout: 10_000 });

    // 4) Le formulaire a disparu : `canProvision` n'est vrai que sur `missing`. Pas de re-essai à l'écran.
    await expect(page.getByTestId(`workspace-provision-btn-${createdProjectId}`)).toHaveCount(0);

    // Le dossier existe bien SUR DISQUE, sous la racine mère (cohérence écran ↔ réalité).
    const workshop = process.env.KELYOS_WORKSHOP_ROOT;
    if (workshop) {
      const landed = path.join(workshop, folderName);
      expect(fs.existsSync(landed) && fs.statSync(landed).isDirectory(), `atelier créé : ${landed}`).toBeTruthy();
    }

    // 5) SC-007 : 0 erreur console, 0 requête d'atelier ≥ 400 non voulue.
    expect(workspaceFailures, `requêtes atelier ≥ 400 : ${workspaceFailures.join(",")}`).toHaveLength(0);
    expect(consoleErrors, `erreurs console : ${consoleErrors.join(" | ")}`).toHaveLength(0);
  });

  test.afterAll(async () => {
    if (!createdTenantId) return;
    try {
      const { getDb, isDatabaseConfigured } = await import("../src/lib/db");
      const schema = await import("../src/lib/db/schema");
      const { inArray } = await import("drizzle-orm");
      if (isDatabaseConfigured()) {
        const db = getDb();
        const principals = await db
          .select({ id: schema.kernelPrincipals.id })
          .from(schema.kernelPrincipals)
          .where(inArray(schema.kernelPrincipals.tenantId, [createdTenantId]));
        const pids = principals.map((p) => p.id);
        await db.delete(schema.kernelProjects).where(inArray(schema.kernelProjects.tenantId, [createdTenantId]));
        await db.delete(schema.kernelSessions).where(inArray(schema.kernelSessions.tenantId, [createdTenantId]));
        if (pids.length > 0) await db.delete(schema.kernelCredentials).where(inArray(schema.kernelCredentials.principalId, pids));
        await db.delete(schema.kernelIdentities).where(inArray(schema.kernelIdentities.tenantId, [createdTenantId]));
        await db.delete(schema.kernelPrincipals).where(inArray(schema.kernelPrincipals.tenantId, [createdTenantId]));
        await db.delete(schema.kernelTenants).where(inArray(schema.kernelTenants.id, [createdTenantId]));
      }
      const workshop = process.env.KELYOS_WORKSHOP_ROOT;
      if (workshop) fs.rmSync(path.join(workshop, folderName), { recursive: true, force: true });
      console.log(`[T015 e2e] nettoyage : tenant ${createdTenantId} + projet + dossier atelier supprimés.`);
    } catch (e) {
      console.error("[T015 e2e] nettoyage échoué :", e instanceof Error ? e.message : String(e));
    }
  });
});

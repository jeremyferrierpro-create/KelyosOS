/**
 * Feature 046 (D-FK-02, T026) — E2E : l'écran Réglages rend le refus COMME un refus.
 *
 * Cible : le serveur de développement RÉEL (Next dev) + la base RÉELLE. Aucune interception
 * réseau : une preuve interceptée ne prouve que le mock (leçon écrite dans
 * `navigation-parcours.spec.ts`). Ce spec joue le trajet complet navigateur → route gouvernée →
 * garde → enveloppe → client typé → écran.
 *
 * Le défaut corrigé était PRÉCIS (mesuré avant la vague) : `src/lib/api.ts` renvoyait `null`
 * sur tout `!res.ok`. Un 401 devient donc, à l'écran, un **inventaire vide** lu comme « aucune
 * clé stockée », et un 403 un « Renseigne DATABASE_URL + ENCRYPTION_KEY » — c'est-à-dire une
 * faute de portée présentée comme une panne d'infrastructure. La garde serveur était vraie ;
 * l'affichage était faux. Les quatre preuves ci-dessous sont exactement cette frontière.
 *
 * Comptes : des opérateurs RÉELS provisionnés (comme `connectors-settings.spec.ts`), parce que
 * le compte de démonstration est RÉCONCILIÉ à `DEMO_SCOPES` à chaque connexion et ne peut donc
 * pas porter `settings:write` — lui donner cette portée serait ouvrir l'écriture de secrets à
 * tout visiteur du démo public.
 *
 * Écriture live : jouée seulement si l'emplacement de clé est LIBRE (mesuré en base). Écraser la
 * clé réelle de l'opérateur pour fabriquer une preuve serait une dégradation, pas un test ; le
 * cas échéant le test se déclare SKIP avec sa raison, sans jamais se colorer en succès.
 *
 * Nettoyage mesuré en `afterAll` : tenant éphémère supprimé, ligne `settings` de test retirée,
 * relecture SQL à ZÉRO résidu.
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
import { eq, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants, settings } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "e2e-046-2026";
/** Le préfixe unique rend toute fuite résiduelle identifiable ET nettoyable sans ambiguïté. */
const MARQUE = `sk-e2e-046-${Date.now().toString(36)}`;
const CLE_TEST = "secret.apikey.openai";

const NO_SETTINGS_SCOPES = ["identity:read", "mission:read"];
const READ_SCOPES = [...NO_SETTINGS_SCOPES, "settings:read"];
const WRITE_SCOPES = [...READ_SCOPES, "settings:write"];

interface Actor {
  tenantId: string;
  token: string;
}

async function actor(email: string, slug: string, scopes: string[]): Promise<Actor> {
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: slug, label: "Opérateur E2E 046", scopes });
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

/** Ouvre l'application Réglages du cockpit avec la session de `who` (aucune interception). */
async function openSettings(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([{ name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='settings']").click();
  await expect(page.getByText("Entreprise", { exact: true })).toBeVisible({ timeout: 20_000 });
}

/** Ouvre Réglages SANS aucune session (contexte frais, aucun cookie). */
async function openSettingsAnonyme(page: Page): Promise<void> {
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='settings']").click();
  await expect(page.getByText("Entreprise", { exact: true })).toBeVisible({ timeout: 20_000 });
}

async function deleteTenant(id: string): Promise<void> {
  const db = getDb();
  await db.delete(kernelTenants).where(eq(kernelTenants.id, id));
  const [row] = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(eq(kernelTenants.id, id)).limit(1);
  expect(row, `résidu après suppression du tenant ${id}`).toBeUndefined();
}

async function settingsRow(): Promise<{ key: string; isEncrypted: boolean; value: string } | undefined> {
  const db = getDb();
  const [row] = await db
    .select({ key: settings.key, isEncrypted: settings.isEncrypted, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, [CLE_TEST]))
    .limit(1);
  return row;
}

/**
 * Nettoyage de la ligne que CE spec a écrite. `nousAvonsEcrit` est posé uniquement quand la voie
 * de pose a réellement été jouée : une ligne préexistante (clé réelle de l'opérateur) n'est PAS
 * à nous et n'est jamais touchée.
 */
async function purgeRowOfOurKey(nousAvonsEcrit: boolean): Promise<void> {
  if (!nousAvonsEcrit) return;
  const db = getDb();
  const rows = await db.select({ key: settings.key, value: settings.value }).from(settings).where(eq(settings.key, CLE_TEST));
  if (rows.length > 0) console.log(`[afterAll] ligne ${CLE_TEST} encore présente (${rows[0].value.length} caractère(s)) — retirée.`);
  await db.delete(settings).where(eq(settings.key, CLE_TEST));
}

test.describe("046 E2E — Réglages · gouvernance des secrets (refus ≠ inventaire vide)", () => {
  test.describe.configure({ mode: "serial" });

  let sansPortee: Actor;
  let lecteur: Actor;
  let epaisseur: Actor; // settings:read + settings:write
  const stamp = Date.now().toString(36);
  /** L'emplacement était-il libre AVANT le spec ? Détermine si l'écriture live est jouable. */
  let slotLibre = false;
  /** La voie de pose a-t-elle RÉELLEMENT écrit ? Seul cas où le spec a le droit de nettoyer. */
  let poseEffectuee = false;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    sansPortee = await actor(`046-sans-portee-${stamp}@e2e.test`, `v046-e2a-${stamp}`, NO_SETTINGS_SCOPES);
    lecteur = await actor(`046-lecteur-${stamp}@e2e.test`, `v046-e2b-${stamp}`, READ_SCOPES);
    epaisseur = await actor(`046-ecriture-${stamp}@e2e.test`, `v046-e2c-${stamp}`, WRITE_SCOPES);
    slotLibre = (await settingsRow()) === undefined;
    console.log(`[atelier] emplacement ${CLE_TEST} : ${slotLibre ? "LIBRE (écriture live jouée)" : "OCCUPÉ par une clé réelle (écriture live déclarée SKIP)"}`);
  });

  test.afterAll(async () => {
    await purgeRowOfOurKey(poseEffectuee);
    for (const who of [sansPortee, lecteur, epaisseur]) if (who?.tenantId) await deleteTenant(who.tenantId);
    if (poseEffectuee) expect(await settingsRow(), "résidu de la ligne de test en base").toBeUndefined();
  });

  test("G1 : anonyme → l'écran AFFICHE le refus, et ne le rend pas comme un inventaire vide", async ({ page }) => {
    await openSettingsAnonyme(page);

    // Le bandeau de refus est visible SANS avoir à basculer le moteur sur « API key » : la
    // lecture d'inventaire est refusée dès l'ouverture, quel que soit le brain choisi.
    const refus = page.getByTestId("settings-server-refus");
    await expect(refus).toBeVisible({ timeout: 20_000 });
    await expect(refus).toContainText("Le serveur a refusé");
    // Le message est celui du SERVEUR (jamais un texte plaqué par l'écran).
    await expect(refus).toContainText(/session|jeton/i);
    // La distinction fondatrice : « on ne sait pas » n'est PAS « il n'y a rien ».
    // Le descripteur d'état d'inventaire ne vit que dans le bloc « API key » : on y bascule.
    // (Le BANDEAU de refus, lui, est rendu hors de ce bloc — c'est le point 046.)
    await page.getByRole("button", { name: "API key", exact: true }).click();
    await expect(page.getByText("Inventaire non rendu par le serveur", { exact: false })).toBeVisible();
    // Et le vieux mensonge ne revient pas : aucune suggestion de configuration d'infrastructure
    // sur un simple refus d'authentification.
    await expect(refus).not.toContainText("DATABASE_URL");

    // Les trois méthodes sont refusées 401 sur la route RÉELLE, sous enveloppe gouvernée.
    const api = await apiRequest.newContext({ baseURL: BASE });
    try {
      const get = await api.get("/api/settings");
      const post = await api.post("/api/settings", { data: { key: CLE_TEST, value: MARQUE, isEncrypted: true } });
      const del = await api.delete(`/api/settings?key=${CLE_TEST}`);
      for (const [nom, res] of [["GET", get], ["POST", post], ["DELETE", del]] as const) {
        expect(res.status(), `${nom} /api/settings`).toBe(401);
        const body = (await res.json()) as { ok: boolean; error?: { code?: string }; data?: unknown };
        expect(body.ok).toBe(false);
        expect(body.error?.code).toBe("unauthorized");
        expect(body.data, `aucune donnée servie à un anonyme en ${nom}`).toBeUndefined();
      }
    } finally {
      await api.dispose();
    }
  });

  test("G2 : session valide SANS la portée → 403 NOMMÉ + la commande de délivrance à l'écran", async ({ page, context }) => {
    await openSettings(page, context, sansPortee);

    const refus = page.getByTestId("settings-server-refus");
    await expect(refus).toBeVisible({ timeout: 20_000 });
    await expect(refus).toContainText("settings:read");
    await expect(refus).toContainText("Le serveur a refusé");
    // Ce que l'opérateur doit FAIRE, rendu par l'écran : la portée se délivre, elle ne se devine pas.
    await expect(page.getByTestId("settings-grant-command")).toContainText(
      "scripts/operator-account.ts --grant settings:read,settings:write",
    );
    // Un refus de portée n'est pas une panne d'infrastructure.
    await expect(refus).not.toContainText("ENCRYPTION_KEY");
    // Et le bouton « Store » ne prétend rien : aucune clé n'est annoncée comme présente.
    await expect(page.getByText("A key is already stored encrypted", { exact: false })).toHaveCount(0);
  });

  test("G3 : avec settings:read → l'inventaire est RENDU et le bandeau de refus a disparu", async ({ page, context }) => {
    await openSettings(page, context, lecteur);
    await expect(page.getByTestId("settings-server-refus")).toHaveCount(0);

    // La route appelée par l'écran, vue du navigateur : 200 + tableau sous `data`.
    const frais = await apiRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${lecteur.token}` } });
    try {
      const res = await frais.get("/api/settings");
      expect(res.status()).toBe(200);
      const body = (await res.json()) as { ok: boolean; data?: unknown };
      expect(body.ok).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);
      // Aucun `encrypted:true` sans la valeur : la clé privée du serveur ne sort jamais.
      expect(JSON.stringify(body.data)).not.toContain(MARQUE);
    } finally {
      await frais.dispose();
    }
  });

  test("G4 : avec settings:write → la voie gouvernée pose, puis retire, résidu 0", async ({ page, context }) => {
    test.skip(!slotLibre, `l'emplacement ${CLE_TEST} porte une clé RÉELLE : l'écraser pour prouver n'est pas une preuve.`);

    await openSettings(page, context, epaisseur);
    await page.getByRole("button", { name: "API key", exact: true }).click();
    await page.getByRole("button", { name: "openai", exact: true }).click();
    await page.getByPlaceholder("sk-…").fill(MARQUE);
    await page.getByRole("button", { name: /Store|Re-store/ }).click();

    // Succès RÉEL : la ligne verte du serveur, pas un calcul de l'écran.
    await expect(page.getByText("Stored & encrypted", { exact: false })).toBeVisible({ timeout: 25_000 });
    poseEffectuee = true;
    await expect(page.getByTestId("settings-server-refus")).toHaveCount(0);

    // La base porte une ligne CHIFFRÉE (la valeur soumise ne s'y trouve pas).
    const ecrite = await settingsRow();
    expect(ecrite?.isEncrypted, "la ligne posée est marquée chiffrée").toBe(true);
    expect(ecrite?.value.includes(MARQUE), "le clair soumis ne reste pas en base").toBe(false);

    // Le DOM ne trahit ni le clair ni la valeur chiffrée.
    const dom = await page.locator("body").innerText();
    expect(dom).not.toContain(MARQUE);
    expect(dom).not.toContain(ecrite?.value.slice(0, 12) ?? "\u0000");

    // Retrait par la route gouvernée (DELETE sous settings:write), puis résidu compté.
    const frais = await apiRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${epaisseur.token}` } });
    try {
      const del = await frais.delete(`/api/settings?key=${CLE_TEST}`);
      expect(del.status()).toBe(200);
    } finally {
      await frais.dispose();
    }
    expect(await settingsRow(), "résidu de l'écriture live").toBeUndefined();
  });

  test("G5 : écriture HORS FENÊTRE et pose EN CLAIR sont refusées nommément — rien n'est écrit", async ({ page, context }) => {
    await openSettings(page, context, epaisseur);
    // Ce compte lit l'inventaire : aucun bandeau de refus (le refus ci-dessous vient de l'ÉCRITURE).
    await expect(page.getByTestId("settings-server-refus")).toHaveCount(0);
    await page.getByRole("button", { name: "API key", exact: true }).click();

    // La fenêtre de clés (`SETTINGS_WRITE_KEYS`) est le contrat : une clé préfixée « de test »
    // n'y entre pas. Tenter l'écriture par la route RÉELLE doit rendre un 422 NOMMÉ.
    const frais = await apiRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${epaisseur.token}` } });
    try {
      const res = await frais.post("/api/settings", {
        data: { key: `secret.apikey.046-${stamp}`, value: MARQUE, isEncrypted: true },
      });
      expect(res.status()).toBe(422);
      const body = (await res.json()) as { error?: { code?: string; details?: { key?: string } } };
      expect(body.error?.code).toBe("unprocessable");
      expect(body.error?.details?.key).toBe(`secret.apikey.046-${stamp}`);
    } finally {
      await frais.dispose();
    }
    const db = getDb();
    const [residu] = await db
      .select({ key: settings.key })
      .from(settings)
      .where(inArray(settings.key, [`secret.apikey.046-${stamp}`]))
      .limit(1);
    expect(residu, "un refus de fenêtre n'écrit RIEN en base").toBeUndefined();

    // Deuxième refus de contrat, sur une clé DONT la fenêtre autorise l'écriture : la version
    // EN CLAIR. Le chiffrement n'est pas une option du client ; la route doit refuser avant
    // tout SQL, et la voie canonique doit rester vide (aucune écriture partielle).
    const second = await apiRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${epaisseur.token}` } });
    try {
      const res = await second.post("/api/settings", { data: { key: CLE_TEST, value: MARQUE, isEncrypted: false } });
      expect(res.status()).toBe(422);
      const body = (await res.json()) as { error?: { code?: string; details?: { code?: string } } };
      expect(body.error?.code).toBe("unprocessable");
      expect(body.error?.details?.code).toBe("secret_must_be_encrypted");
    } finally {
      await second.dispose();
    }
    expect(await settingsRow(), "la voie canonique n'a pas été écrite en clair").toBeUndefined();
  });
});

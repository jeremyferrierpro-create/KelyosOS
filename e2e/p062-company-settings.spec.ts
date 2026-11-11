/**
 * Feature 027 (P062 / C-106, T033) — E2E-3 : la section « Entreprise » de Réglages.
 *
 * Cible : le serveur de développement RÉEL (Next dev) + la base RÉELLE. Aucune interception
 * réseau dans ce fichier : une preuve interceptée ne prouve que le mock (leçon du LOT 23, déjà
 * écrite dans `navigation-parcours.spec.ts`). L'annuaire est donc appelé POUR DE VRAI, et ce que
 * la base contient est relu EN SQL à chaque étape.
 *
 * AUTHENTIFICATION RÉELLE, PAS DE DÉMO. Le compte de démonstration porte une liste de portées
 * ÉPINGLÉE (`DEMO_SCOPES`, testée dans `session.test.ts`) qui exclut tout domaine métier — donc
 * `company:*`. Ce n'est pas un obstacle à contourner : c'est la règle. La preuve provisionne des
 * OPÉRATEURS RÉELS avec les portées voulues, ce qui démontre les deux branches du mandat :
 *   - le parcours nominal (lire, saisir, pré-remplir) sous `company:read` + `company:write` ;
 *   - le REFUS nommé quand `company:write` manque — la clause de preuve de T033.
 *
 * ✅ EXÉCUTÉ EN LIVE le 31/10 (C-106 / phase 8) : `playwright test e2e/p062-company-settings.spec.ts`
 * → S1..S6 VERTS contre le serveur de dev réel + base réelle, sans interception réseau. La clause
 * « voir la mention de test sur un document » n'est pas portée par CE fichier (elle concerne la
 * descente `is_test_data` jusqu'au XML) : elle est prouvée par les tests unitaires CII/UBL et par la
 * preuve live `scripts/verify-einvoicing-live.ts`, qui émet un vrai conteneur Factur-X relu en base.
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

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p062-preuve-2026";

/**
 * SIREN RÉEL (PEUGEOT SA) : Luhn valide, et la clé de TVA est CELLE que calcule la règle
 * française — (12 + 3 × 552100554 mod 97) mod 97 = 96. Un numéro de test à la clé fausse se
 * ferait refuser par la garde qu'on est en train de prouver.
 */
const SIREN = "552100554";
const VAT = "FR96552100554";

const WRITE_SCOPES = ["identity:read", "mission:read", "company:read", "company:write"];
const READ_ONLY_SCOPES = ["identity:read", "mission:read", "company:read"];

interface Actor {
  tenantId: string;
  token: string;
}

/** Relit le profil EN SQL — la base, pas l'affichage, est le juge. */
async function readRow(tenantId: string) {
  const db = getDb();
  const [row] = await db
    .select({
      legalName: kernelTenants.legalName,
      countryCode: kernelTenants.countryCode,
      vatNumber: kernelTenants.vatNumber,
      vatOnDebits: kernelTenants.vatOnDebits,
      capitalCents: kernelTenants.capitalCents,
      isTestData: kernelTenants.isTestData,
    })
    .from(kernelTenants)
    .where(eq(kernelTenants.id, tenantId))
    .limit(1);
  return row ?? null;
}

/**
 * Provisionne un opérateur réel et ouvre une session par `/api/auth/login`.
 * Tout refus est PROPAGÉ : une preuve qui ne peut pas se connecter doit être rouge.
 */
async function actor(email: string, slug: string, scopes: string[]): Promise<Actor> {
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: slug,
    label: "Opérateur E2E P062",
    scopes,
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

async function openSettings(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='settings']").click();
  await page.getByTestId("settings-tab-entreprise").click();
  await expect(page.getByTestId("settings-panel-entreprise")).toBeVisible({ timeout: 20_000 });
}

/**
 * `exact` partout : « Adresse » est une sous-chaîne de « Complément d'adresse », et le mode
 * strict de Playwright rendrait rouge un libellé pourtant parfaitement saisi.
 */
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

test.describe("P062 E2E-3 — Réglages · section Entreprise (identité légale du vendeur)", () => {
  test.describe.configure({ mode: "serial" });

  let seller: Actor; // company:read + company:write
  let reader: Actor; // company:read SEUL → l'écriture doit être refusée NOMMÉMENT

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    seller = await actor(`p062-seller-${stamp}@e2e.test`, `p062-seller-${stamp}`, WRITE_SCOPES);
    reader = await actor(`p062-reader-${stamp}@e2e.test`, `p062-reader-${stamp}`, READ_ONLY_SCOPES);
  });

  test.afterAll(async () => {
    // Nettoyage mesuré : la suppression du tenant cascade sur principaux, identités, sessions.
    const db = getDb();
    for (const id of [seller?.tenantId, reader?.tenantId]) {
      if (!id) continue;
      await db.delete(kernelTenants).where(eq(kernelTenants.id, id));
      expect(await readRow(id), `résidu après suppression du tenant ${id}`).toBeNull();
    }
  });

  test("S1 : un espace sans identité dit le refus nommé, et n'invente AUCUNE valeur", async ({ page, context }) => {
    await openSettings(page, context, seller);

    // Aucun repli : ni « FR », ni pays supposé, ni capital à 0.
    await expect(field(page, "Dénomination légale")).toHaveValue("");
    await expect(field(page, "Pays")).toHaveValue("");
    await expect(field(page, "Capital social en euros")).toHaveValue("");

    // Le verdict vient du serveur, en français, et nomme le champ qui manque.
    const emission = page.getByTestId("company-emission");
    await expect(emission).toBeVisible();
    await expect(emission).toContainText("Le pays du vendeur n'est pas renseigné");
    await expect(emission).toContainText("pays");

    // Un espace provisionné n'est PAS un vendeur de test : le bandeau doit rester absent.
    await expect(page.getByTestId("company-test-banner")).toHaveCount(0);
  });

  test("S2 : la saisie s'enregistre, est relue en base, et le pays est normalisé par le serveur", async ({
    page,
    context,
  }) => {
    await openSettings(page, context, seller);

    await field(page, "Dénomination légale").fill("KELYOS E2E P062");
    await field(page, "Forme juridique").fill("SAS");
    await field(page, "SIREN").fill(SIREN);
    await field(page, "N° de TVA intracommunautaire").fill(VAT);
    await field(page, "Adresse").fill("2 rue du Grand Pont");
    await field(page, "Code postal").fill("78140");
    await field(page, "Ville").fill("Vélizy-Villacoublay");
    // Saisi en minuscules : la NORMALISATION appartient au serveur, pas au formulaire.
    await field(page, "Pays").fill("fr");
    // Tiers état : « Non appliquée » est un CHOIX déclaré, distinct de « Non déclaré ».
    await page.getByRole("button", { name: "Non appliquée", exact: true }).click();
    await field(page, "Capital social en euros").fill("1 000,50");

    await expect(page.getByTestId("company-save")).toBeEnabled();
    // Verrou de la jambe, ajouté après un échec RÉEL : le montage émet DEUX `GET /api/company`
    // (rejouement StrictMode, mesuré dans le log du serveur de développement). La seconde
    // réponse arrivait APRÈS les deux premières saisies et les effaçait du formulaire ; le PATCH
    // partait ensuite sans la dénomination ni la forme juridiques. La règle de fusion
    // (`src/lib/company/form-reload.ts`) est ce qui l'empêche — sans cette ligne, le défaut se
    // relisait plus bas sous forme de refus d'émission, sans nommer la mention perdue.
    await expect(field(page, "Dénomination légale")).toHaveValue("KELYOS E2E P062");
    await expect(field(page, "Forme juridique")).toHaveValue("SAS");

    await page.getByTestId("company-save").click();

    await expect(page.getByTestId("company-saved")).toContainText("enregistrée", { timeout: 20_000 });
    await expect(page.getByTestId("company-emission")).toContainText("Identité complète", { timeout: 20_000 });

    // Le formulaire s'est resaisi SUR LA RÉPONSE : le code pays ressort normalisé, la ville non.
    await expect(field(page, "Pays")).toHaveValue("FR");
    await expect(field(page, "Ville")).toHaveValue("Vélizy-Villacoublay");
    await expect(field(page, "Capital social en euros")).toHaveValue("1000,50");

    // Et la base porte exactement cela — pas l'affichage : le `bigint` de centimes.
    const row = await readRow(seller.tenantId);
    expect(row?.legalName).toBe("KELYOS E2E P062");
    expect(row?.countryCode).toBe("FR");
    expect(row?.vatNumber).toBe(VAT);
    expect(row?.vatOnDebits).toBe(false); // DÉCLARÉE non appliquée, non confondue avec NULL
    expect(Number(row?.capitalCents)).toBe(100050);
    expect(row?.isTestData).toBe(false);
  });

  test("S3 : « Pré-remplir par annuaire » propose — et n'écrit rien, vérifié en base", async ({
    page,
    context,
  }) => {
    await openSettings(page, context, seller);
    const before = await readRow(seller.tenantId);
    expect(before?.legalName).toBe("KELYOS E2E P062"); // l'état de S2, socle de la comparaison

    await field(page, "SIREN ou SIRET à rechercher dans l'annuaire des entreprises").fill(SIREN);
    await page.getByTestId("company-lookup").click();

    await expect(page.getByTestId("company-lookup-note")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("company-lookup-note")).toContainText("recherche-entreprises.api.gouv.fr");
    await expect(page.getByTestId("company-lookup-note")).toContainText("rien n'est enregistré");
    // La proposition est DANS le formulaire : l'humain la voit, la relit, puis Enregistre.
    await expect(field(page, "Dénomination légale")).not.toHaveValue(before?.legalName ?? "");

    // Cœur de la preuve : rien n'a quitté le navigateur.
    const after = await readRow(seller.tenantId);
    expect(after?.legalName).toBe(before?.legalName);
    expect(after?.countryCode).toBe(before?.countryCode);
    expect(after?.vatNumber).toBe(before?.vatNumber);

    // Une proposition non enregistrée s'annule, sans effet en base.
    await page.getByTestId("company-cancel").click();
    await expect(field(page, "Dénomination légale")).toHaveValue(before?.legalName ?? "");
    expect((await readRow(seller.tenantId))?.legalName).toBe(before?.legalName);
  });

  test("S4 : une valeur mal formée est refusée à l'écriture, nommée, et rien n'est enregistré", async ({
    page,
    context,
  }) => {
    await openSettings(page, context, seller);
    const before = await readRow(seller.tenantId);

    await field(page, "N° de TVA intracommunautaire").fill("FR00552100554"); // clé fausse
    await page.getByTestId("company-save").click();

    await expect(page.getByTestId("company-refusals")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("company-refusals")).toContainText("vatNumber");
    await expect(page.getByTestId("company-refusals")).toContainText("clé de contrôle");
    expect((await readRow(seller.tenantId))?.vatNumber).toBe(before?.vatNumber);

    // Le formulaire n'est PAS verrouillé : une valeur corrigée s'écrit. La valeur choisie est
    // volontairement DIFFÉRENTE de celle de S2 (autre SIREN, autre clé, toutes deux justes) : la
    // rejouer à l'identique ne produirait aucun écart avec le profil servi, le bouton resterait
    // inactif — ce qui est le bon comportement (rien à écrire), mais ne prouverait rien.
    // Le SIREN `000000000` passe Luhn et sa clé française est `12` : `(12 + 3 × 0) mod 97 = 12`.
    await field(page, "N° de TVA intracommunautaire").fill("FR12000000000");
    await expect(page.getByTestId("company-save")).toBeEnabled();
    await page.getByTestId("company-save").click();
    await expect(page.getByTestId("company-saved")).toContainText("enregistrée", { timeout: 20_000 });
    expect((await readRow(seller.tenantId))?.vatNumber).toBe("FR12000000000");
  });

  test("S5 : sans company:write, la configuration est REFUSÉE — et la lecture reste possible", async ({
    page,
    context,
  }) => {
    await openSettings(page, context, reader);

    // La LECTURE est accordée : le profil de cet espace est vide, et l'écran le dit.
    await expect(page.getByTestId("company-emission")).toContainText("Le pays du vendeur");

    await field(page, "Dénomination légale").fill("DOIT ÊTRE REFUSÉ");
    await page.getByTestId("company-save").click();

    await expect(page.getByText(/forbidden/)).toBeVisible({ timeout: 20_000 });
    expect((await readRow(reader.tenantId))?.legalName).toBeNull();
  });

  test("S6 : le bandeau « données de test » vient du serveur, et n'est pas saisissable", async ({
    page,
    context,
  }) => {
    const db = getDb();
    await db.update(kernelTenants).set({ isTestData: true }).where(eq(kernelTenants.id, seller.tenantId));

    await openSettings(page, context, seller);
    await expect(page.getByTestId("company-test-banner")).toContainText("Données de test");

    // Aucune case à cocher, aucun libellé saisissable : le drapeau ne se touche pas ici.
    await expect(page.getByRole("checkbox")).toHaveCount(0);

    // Un PATCH qui tenterait de le blanchir est REFUSÉ À L'ENTRÉE (`.strict()`), pas ignoré.
    const api = await apiRequest.newContext({
      baseURL: BASE,
      extraHTTPHeaders: { cookie: `kelyos_session=${seller.token}` },
    });
    try {
      const attempt = await api.patch("/api/company", { data: { isTestData: false }, headers: { origin: BASE } });
      expect(attempt.status()).toBe(400);
      expect((await readRow(seller.tenantId))?.isTestData).toBe(true);
    } finally {
      await api.dispose();
      await db.update(kernelTenants).set({ isTestData: false }).where(eq(kernelTenants.id, seller.tenantId));
    }
  });
});

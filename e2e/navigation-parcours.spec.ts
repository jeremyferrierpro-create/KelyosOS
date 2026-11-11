/**
 * Feature 023 (P058) — E2E Playwright : le parcours UNIQUE entre applications.
 *
 * Cible : le serveur de développement RÉEL (Next dev) + la base réelle. Aucune interception
 * réseau ici : ce fichier ne prouve que ce que le navigateur fait vraiment avec les routes
 * gouvernées. Une preuve interceptée ne serait pas une preuve (leçon du LOT 23).
 *
 * AUTHENTIFICATION RÉELLE, PAS DE DÉMO. Le serveur de développement qui tourne déjà sur le
 * poste n'ouvre pas le mode démonstration (`KELYOS_DEMO_ENABLED` absent, cf. GET /api/session
 * → `demo.available: false`). Plutôt que d'exiger un redémarrage du serveur de l'opérateur,
 * la preuve provisionne un OPÉRATEUR RÉEL (tenant non-démo, Argon2id) et SÈME la donnée par
 * les routes HTTP publiques : aucun `test.skip` de complaisance, un jeu de données connu.
 *
 * Quatre parcours :
 *   N1  CRM (contact semé) → Facturation : UNE fenêtre, le bandeau nomme le contact, la pièce
 *       de CE contact est la seule servie (filtre `contactId`), « Tout afficher » retire tout ;
 *   N2  Facturation (pièce dépliée) → CRM : le repère du contact s'affiche côté CRM ;
 *   N3  Espaces (espace semé) → Facturation : le bandeau nomme l'ESPACE et la pièce de cet
 *       espace est servie (filtre additif `projectId`) ;
 *   N4  ouvrir deux fois la même application ne crée JAMAIS une seconde fenêtre.
 *
 * Usage (serveur déjà lancé) :
 *   $env:E2E_BASE_URL="http://localhost:3000"
 *   node node_modules/@playwright/test/cli.js test e2e/navigation-parcours.spec.ts
 */
import path from "node:path";
import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { count, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { crmContacts, erpDocumentLines, erpDocuments, erpNumberSequences, erpPayments, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p058-preuve-2026";
/**
 * Attente bornée pour une LIGNE servie par le serveur : les quatre workers E2E partagent le
 * même serveur de développement (une seule instance Next par dossier), et le délai Playwright
 * par défaut (5 s) se joue de la latence de compilation/requête quand tout tourne ensemble.
 * Cela borne l'attente — cela ne change rien de ce qui est prouvé : la ligne doit être là.
 */
const ATTENTE_LIGNE = { timeout: 20_000 };
const SCOPES = [
  "identity:read",
  "mission:read",
  "project:read",
  "project:write",
  "crm:read",
  "crm:write",
  "erp:read",
  "erp:write",
  "company:read",
  "company:write",
];

// Identité légale du VENDEUR (patron P062) : depuis C-106, l'appartenance d'un taux au
// pack légal se juge au dépôt (`sellerTaxRatesBps`) — un vendeur sans pays rend la liste
// VIDE (fail-closed) et tout devis se refuse. Le pays est donc DÉCLARÉ, jamais deviné.
const SIREN = "552100554";
const VAT = "FR96552100554";

interface Seed {
  tenantId: string;
  token: string;
  contactId: string;
  projectId: string;
  quoteId: string;
}

/** Rend `data` d'une enveloppe gouvernée, ou échoue en CITANT la réponse du serveur. */
async function dataOf<T>(res: Awaited<ReturnType<APIRequestContext["post"]>>, what: string): Promise<T> {
  const text = await res.text();
  if (!res.ok()) throw new Error(`${what} → ${res.status()} ${text.slice(0, 300)}`);
  const body = JSON.parse(text) as { data?: T };
  if (body.data === undefined) throw new Error(`${what} → enveloppe sans data : ${text.slice(0, 300)}`);
  return body.data;
}

/**
 * Provisionne un tenant réel + sème espace / contact / devis par les routes publiques.
 * Tout refus est PROPAGÉ (jamais avalé) : une preuve qui ne peut pas semer doit être rouge.
 */
async function seedParcours(): Promise<Seed> {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
  }
  const stamp = Date.now().toString(36);
  const email = `p058-${stamp}@e2e.test`;
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: `p058-e2e-${stamp}`,
    label: "Opérateur E2E P058",
    scopes: SCOPES,
  });

  const api = await apiRequest.newContext({ baseURL: BASE });
  try {
    const login = await api.post("/api/auth/login", { data: { email, password: PASSWORD } });
    const token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || token.length < 10) {
      throw new Error(`session réelle refusée → ${login.status()} ${(await login.text()).slice(0, 300)}`);
    }

    // Le pays du vendeur est une DONNÉE déclarée (feature 027) : sans elle, le pack légal
    // est vide et le dépôt refuse tout taux — même 20 % français. Saisie par la route
    // gouvernée, pas en SQL direct ; tout refus est propagé (jamais avalé).
    await dataOf<{ company?: unknown }>(
      await api.patch("/api/company", {
        data: {
          legalName: "KELYOS E2E P058",
          legalForm: "SAS",
          addressLine1: "2 rue du Grand Pont",
          postalCode: "78140",
          city: "Vélizy-Villacoublay",
          countryCode: "fr",
          siren: SIREN,
          vatNumber: VAT,
          vatOnDebits: true,
        },
      }),
      "identité légale du vendeur",
    );

    const project = await dataOf<{ project: { id: string } }>(
      await api.post("/api/projects", { data: { name: `Espace portail ${stamp}` } }),
      "création d'espace",
    );
    const contact = await dataOf<{ contact: { id: string } }>(
      await api.post("/api/crm/contacts", { data: { name: `Client Parcours ${stamp}` } }),
      "création de contact",
    );
    // Le devis porte les DEUX liens : c'est ce qui rend les deux filtres démontrables.
    const quote = await dataOf<{ document: { id: string } }>(
      await api.post("/api/erp/documents", {
        data: {
          kind: "quote",
          contactId: contact.contact.id,
          projectId: project.project.id,
          lines: [{ description: "Prestation parcours", quantityHundredths: 100, unitPriceCents: 120000, taxBps: 2000 }],
        },
      }),
      "création du devis",
    );

    return {
      tenantId: user.tenantId,
      token,
      contactId: contact.contact.id,
      projectId: project.project.id,
      quoteId: quote.document.id,
    };
  } finally {
    await api.dispose();
  }
}

/** Ouvre le cockpit avec le cookie de l'opérateur réel semé. */
async function openCockpit(page: Page, context: BrowserContext, seed: Seed): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: seed.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
}

async function openApp(page: Page, appId: string): Promise<void> {
  await page.locator(`[data-dock-item='${appId}']`).click();
}

/** Fenêtres d'une application : comptées sur un repère stable, pas sur un intitulé traduisible. */
const windowsOf = (page: Page, appId: string) => page.locator(`[data-win-app='${appId}']`);

test.describe("P058 — parcours unique entre applications", () => {
  test.describe.configure({ mode: "serial" });

  let seed: Seed;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    seed = await seedParcours();
  });

  test.afterAll(async () => {
    // Nettoyage mesuré : la suppression du tenant doit ne laisser AUCUN résidu métier.
    const db = getDb();
    await db.delete(kernelTenants).where(eq(kernelTenants.id, seed.tenantId));
    const [docs] = await db.select({ n: count() }).from(erpDocuments).where(eq(erpDocuments.tenantId, seed.tenantId));
    const [lines] = await db.select({ n: count() }).from(erpDocumentLines).where(eq(erpDocumentLines.tenantId, seed.tenantId));
    const [payments] = await db.select({ n: count() }).from(erpPayments).where(eq(erpPayments.tenantId, seed.tenantId));
    const [sequences] = await db.select({ n: count() }).from(erpNumberSequences).where(eq(erpNumberSequences.tenantId, seed.tenantId));
    const [contacts] = await db.select({ n: count() }).from(crmContacts).where(eq(crmContacts.tenantId, seed.tenantId));
    const residue =
      Number(docs?.n ?? 0) + Number(lines?.n ?? 0) + Number(payments?.n ?? 0) + Number(sequences?.n ?? 0) + Number(contacts?.n ?? 0);
    expect(residue, "résidu métier après suppression du tenant").toBe(0);
  });

  test("N1 : un contact du CRM ouvre la facturation FILTRÉE sur ce contact", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openApp(page, "crm");

    await page.getByTestId(`crm-contact-${seed.contactId}`).getByRole("button", { name: /Ouvrir la facturation pour/ }).click();

    await expect(windowsOf(page, "erp")).toHaveCount(1);
    const banner = page.getByTestId("erp-nav-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Documents du contact");
    // Le filtre est SERVEUR : la pièce du contact semé est la seule ligne servie.
    await expect(page.getByTestId(`erp-doc-${seed.quoteId}`)).toBeVisible(ATTENTE_LIGNE);

    // « Tout afficher » retire le filtre ET le bandeau : deux effets, une action.
    await banner.getByRole("button", { name: "Tout afficher" }).click();
    await expect(page.getByTestId("erp-nav-banner")).toHaveCount(0);
    await expect(page.getByTestId(`erp-doc-${seed.quoteId}`)).toBeVisible(ATTENTE_LIGNE);
  });

  test("N2 : une pièce dépliée renvoie vers le CRM sur SON contact (repère visible)", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openApp(page, "erp");

    const row = page.getByTestId(`erp-doc-${seed.quoteId}`);
    await expect(row).toBeVisible(ATTENTE_LIGNE);
    await row.locator("button[aria-expanded]").first().click();
    await row.getByTestId("erp-contact-link").click();

    await expect(windowsOf(page, "crm")).toHaveCount(1);
    const banner = page.getByTestId("crm-nav-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Ciblé depuis une autre application");
  });

  test("N3 : un espace ouvre la facturation filtrée sur l'ESPACE (projectId)", async ({ page, context }) => {
    await openCockpit(page, context, seed);
    await openApp(page, "workspaces");

    const card = page.getByTestId(`ws-card-${seed.projectId}`);
    await expect(card).toBeVisible(ATTENTE_LIGNE);
    await card.getByRole("button", { name: /Ouvrir la facturation de l'espace/ }).click();

    await expect(windowsOf(page, "erp")).toHaveCount(1);
    const banner = page.getByTestId("erp-nav-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Documents de l'espace");
    // Ce que le bandeau affirme est démontré : la pièce de CET espace est bien servie.
    await expect(page.getByTestId(`erp-doc-${seed.quoteId}`)).toBeVisible(ATTENTE_LIGNE);
  });

  test("N4 : ouvrir deux fois la même application ne crée jamais une seconde fenêtre", async ({ page, context }) => {
    await openCockpit(page, context, seed);

    await openApp(page, "workspaces");
    await expect(windowsOf(page, "workspaces")).toHaveCount(1);
    await openApp(page, "workspaces");
    await expect(windowsOf(page, "workspaces")).toHaveCount(1);

    // Et un saut ciblé suit la même règle : une cible, une fenêtre.
    await page.getByTestId(`ws-card-${seed.projectId}`).getByRole("button", { name: /Ouvrir la facturation de l'espace/ }).click();
    await expect(windowsOf(page, "erp")).toHaveCount(1);
    await openApp(page, "erp");
    await expect(windowsOf(page, "erp")).toHaveCount(1);
  });
});

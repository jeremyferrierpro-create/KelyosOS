/**
 * Feature 043 (C-122 / P067) **T028** — ERP › Prestations, parcours navigateur.
 *
 * La case : « prestation créée dans ERP › Services **reparaît**, prix **relu du serveur**, total
 * affiché = total calculé (SC-005). **1** test. »
 *
 * Les trois membres sont jugés deux fois, et c'est le sujet :
 *  - **reparaît** : la ligne créée est relue PAR LE MONTAGE (le panneau relance `GET /api/erp/services`
 *    après l'écriture), puis contredite ou confirmée par `erp_services` en SQL — une insertion qui
 *    n'affiche que ce que le client avait saisi ne prouve pas la persistance ;
 *  - **prix relu du serveur** : le tarif n'est JAMAIS saisé dans ce formulaire (aucun champ « prix »,
 *    c'est D14) — il sort de la carte de taux posée sous Réglages, et la ligne du devis le dit
 *    (« carte du 01/01/2026 »), avec la mention du digest ;
 *  - **total affiché = total calculé** : le juge est `erp_price_versions.total_cents`, la somme que LE
 *    MOTEUR a écrite, reformattée par la seule fonction de découpage de l'application. Un total
 *    recompté dans le test comme à l'écran rendrait rouge un devis juste — et vert un devis faux.
 *
 * Le refus final est lui aussi double : chiffrer à une date sans carte doit nommer
 * `RATE_CARD_ABSENT` à l'écran **et** ne laisser aucune version de prix en base. Un écran qui rendrait
 * « 0,00 EUR » sur une lecture impossible est la faute que la case cherche.
 *
 * CIBLE RÉELLE : serveur de dev + base réelle, **aucune interception réseau**. Le compte est un
 * opérateur réel porteur de `erp:*` (le domaine métier), de `settings:*` (la carte de taux est un
 * RÉGLAGE d'atelier, pas une pièce du devis) et de `company:write` — la garde TVA du moteur juge le
 * PAYS du vendeur avant le reste, et un espace sans pays rendu `FR` par `/api/company` n'est pas un
 * détail de scénarisation : c'est la loi de `assertTaxBpsDuVendeur`.
 *
 * ACTE DE BASE : tables de `drizzle/0031_pricing_engine.sql`, confirmé par le propriétaire le
 * **04/11/2026** (« Les deux, 0031 puis 0032 ») et joué (`log/v8-apply-0031.log`, hash `02764c063181`,
 * idempotence prouvée par le rejeu `SKIP`).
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
import { desc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import {
  erpPriceVersions,
  erpServices,
  kernelTenants,
} from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";
import { eurosLabel } from "@/lib/pricingClient";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "t028-preuve-2026";

const SCOPES = [
  "identity:read",
  "mission:read",
  "erp:read",
  "erp:write",
  "settings:read",
  "settings:write",
  "company:read",
  "company:write",
];

/** La carte posée sous Réglages : 4 500,00 EUR la journée, ouverte au 01/01/2026. */
const TARIF_CENTS = 450_000;
const CARTE_VALID_FROM = "2026-01-01";
const DATE_DU_DEVIS = "2026-03-01";

interface Actor {
  tenantId: string;
  token: string;
  api: APIRequestContext;
}

async function actor(email: string, slug: string): Promise<Actor> {
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: slug,
    label: "Opérateur E2E T028",
    scopes: SCOPES,
  });
  const bootstrap = await apiRequest.newContext({ baseURL: BASE });
  let token = "";
  try {
    const login = await bootstrap.post("/api/auth/login", { data: { email, password: PASSWORD } });
    token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || token.length < 10) {
      throw new Error(`session réelle refusée → ${login.status()} ${(await login.text()).slice(0, 300)}`);
    }
  } finally {
    await bootstrap.dispose();
  }
  const api = await apiRequest.newContext({
    baseURL: BASE,
    extraHTTPHeaders: { cookie: `kelyos_session=${token}` },
  });
  return { tenantId: user.tenantId, token, api };
}

/** La dernière version de prix écrite pour cet espace : c'est ELLE qui définit le total attendu. */
async function readDerniereVersion(tenantId: string) {
  const db = getDb();
  const [row] = await db
    .select({
      id: erpPriceVersions.id,
      subtotalCents: erpPriceVersions.subtotalCents,
      taxCents: erpPriceVersions.taxCents,
      totalCents: erpPriceVersions.totalCents,
      currency: erpPriceVersions.currency,
    })
    .from(erpPriceVersions)
    .where(eq(erpPriceVersions.tenantId, tenantId))
    .orderBy(desc(erpPriceVersions.createdAt))
    .limit(1);
  return row ?? null;
}

async function compterVersions(tenantId: string): Promise<number> {
  const db = getDb();
  return (await db.select({ id: erpPriceVersions.id }).from(erpPriceVersions).where(eq(erpPriceVersions.tenantId, tenantId))).length;
}

async function openServices(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='erp']").click();
  await page.getByTestId("erp-module-services").click();
  await expect(page.getByTestId("services-section")).toBeVisible({ timeout: 20_000 });
}

/**
 * Les quatre champs du chiffrage, désignés par leur **étiquette visible**.
 *
 * `exact: true` est écarté **par mesure, non par paresse** (`log/v8-probe-t028-labels-2.log`) : le
 * markup est un `<label>` qui **englobe** son contrôle — l'association sans `id` ni `htmlFor`, et le nom
 * accessible rendu au lecteur d'écran est bien `"prestation"` (`combobox "prestation"`). Mais Playwright
 * compare `getByLabel(..., { exact: true })` au **texte complet** de l'élément `<label>`, qui porte aussi
 * les `<option>` qu'il contient : `"prestation— choisir —"`. Exiger l'égalité sur ce markup-là ne jugerait
 * pas l'écran, mais une coïncidence de DOM. Sans `exact` la recherche reste **stricte** : deux étiquettes
 * candidates feraient échouer le test plutôt que de désigner un mauvais champ. Les trois autres — des
 * `<input>` dont le `<label>` n'enferme aucune option — rendent `exact=1` de toute façon.
 */
const champ = (page: Page, label: string) => page.getByLabel(label);

test.describe("T028 E2E — ERP · Prestations (reparution, prix relu, total du moteur)", () => {
  test.describe.configure({ mode: "serial" });

  let who: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    who = await actor(`t028-prestations-${stamp}@e2e.test`, `t028-prestations-${stamp}`);

    // Le pays du vendeur : sans lui le moteur juge `TAX_RATE_ABSENT` AVANT de regarder la carte.
    const company = await who.api.patch("/api/company", {
      data: { legalName: "KELYOS E2E T028", countryCode: "fr", siren: "552100554", vatNumber: "FR96552100554" },
      headers: { origin: BASE },
    });
    expect(company.ok(), `profil vendeur → ${company.status()} ${await company.text()}`).toBeTruthy();

    // La famille s'ouvre par sa marge cible (loi de `familyIdDuTenant`), puis la carte se pose.
    const marge = await who.api.post("/api/settings/pricing", {
      data: { familyMargins: [{ code: "web_build", targetMarginBps: 3000 }] },
      headers: { origin: BASE },
    });
    expect(marge.ok(), `marge web_build → ${marge.status()} ${await marge.text()}`).toBeTruthy();

    const carte = await who.api.post("/api/settings/pricing/rate-cards", {
      data: {
        rateKind: "bill",
        familyCode: "web_build",
        rateCents: TARIF_CENTS,
        currency: "EUR",
        unit: "day",
        validFrom: CARTE_VALID_FROM,
      },
      headers: { origin: BASE },
    });
    expect(carte.ok(), `carte de taux → ${carte.status()} ${await carte.text()}`).toBeTruthy();
  });

  test.afterAll(async () => {
    await who?.api?.dispose();
    if (who?.tenantId) {
      const db = getDb();
      await db.delete(kernelTenants).where(eq(kernelTenants.id, who.tenantId));
      expect(await compterVersions(who.tenantId), "résidu de versions de prix après suppression").toBe(0);
      const services = await db.select({ id: erpServices.id }).from(erpServices).where(eq(erpServices.tenantId, who.tenantId));
      expect(services, "résidu de prestations après suppression").toEqual([]);
    }
  });

  test("S1 : prestation créée reparaît, chiffrée à la carte relue, total = celui que le moteur a écrit — et refus nommé sans carte", async ({
    page,
    context,
  }) => {
    // specs/074 — boot + estimate par le moteur réel : sous 4 workers le
    // calcul dépasse les budgets d'origine (60 s global / 20 s interne).
    test.setTimeout(120_000);
    await openServices(page, context, who);

    // ── 1./catalogue vide : rien n'est inventé, la liste dit le vide.
    await expect(page.getByTestId("services-empty")).toBeVisible();

    // ── 2. LA PRESTATION SE CRÉE SANS PRIX : aucun champ montant ici, c'est D14.
    const code = `E2E-T028-${Date.now().toString(36)}`;
    const titre = "Journée de développement (preuve E2E)";
    await page.getByTestId("services-new").getByPlaceholder("code", { exact: true }).fill(code);
    await page.getByTestId("services-new").getByPlaceholder("libellé", { exact: true }).fill(titre);
    await page.getByTestId("services-new").getByRole("button", { name: "Créer" }).click();

    // Elle REPARAÎT, dans la liste relue du serveur — pas dans une liste que le client aurait tenue.
    const ligne = page.getByTestId("services-service-row");
    await expect(ligne).toHaveCount(1, { timeout: 20_000 });
    await expect(ligne).toContainText(titre);
    await expect(ligne).toContainText(code);
    await expect(ligne).toContainText("web_build");
    await expect(ligne).toContainText("/ day");

    // Et la base la porte, sans colonne de prix : `erp_services` ne SAIT PAS ce que ça coûte.
    const db = getDb();
    const [rowService] = await db
      .select({ code: erpServices.code, title: erpServices.title, unit: erpServices.unit })
      .from(erpServices)
      .where(eq(erpServices.tenantId, who.tenantId))
      .limit(1);
    expect(rowService?.code).toBe(code);
    expect(rowService?.title).toBe(titre);
    expect(rowService?.unit).toBe("day");

    // ── 3. LE CHIFFRAGE N'ENVOIE QUE TROIS INTENTIONS : date, taux, quantité.
    await champ(page, "prestation").selectOption({ label: `${titre} (day)` });
    await champ(page, "à la date du").fill(DATE_DU_DEVIS);
    await champ(page, "TVA (points de base)").fill("2000");
    await champ(page, "quantité (centièmes d’unité, 100 = 1)").fill("100");
    await page.getByTestId("services-estimate-run").click();

    await expect(page.getByTestId("services-estimate-result")).toBeVisible({ timeout: 45_000 });
    // Le tarif affiché SORT DE LA CARTE : même découpage que le réglage, même chiffre, et sa date.
    const ligneDevis = page.getByTestId("services-estimate-line");
    await expect(ligneDevis).toHaveCount(1);
    await expect(ligneDevis).toContainText(eurosLabel(TARIF_CENTS, "EUR"));
    await expect(ligneDevis).toContainText("carte du 01/01/2026");
    await expect(ligneDevis).toContainText(eurosLabel(TARIF_CENTS, "EUR")); // total de la ligne = 1 journée
    await expect(page.getByTestId("services-estimate-digest")).toContainText("digest");

    // ── 4. LE TOTAL AFFICHÉ EST LE TOTAL CALCULÉ — par le moteur, et écrit par lui en base.
    const version = await readDerniereVersion(who.tenantId);
    expect(version, "le chiffrage a persisté une version de prix").not.toBeNull();
    // Le moteur a posé 450 000 de sous-total et 90 000 de TVA (20 %) : la somme est la sienne.
    expect(Number(version?.subtotalCents)).toBe(TARIF_CENTS);
    expect(Number(version?.taxCents)).toBe(Math.round(TARIF_CENTS * 0.2));
    expect(Number(version?.totalCents)).toBe(TARIF_CENTS + Math.round(TARIF_CENTS * 0.2));
    // Et l'écran montre EXACTEMENT ce chiffre-là, reformatté — pas une addition navigateur.
    await expect(page.getByTestId("services-estimate-total")).toHaveText(
      eurosLabel(Number(version!.totalCents), version!.currency),
    );

    // ── 5. SANS CARTE À CETTE DATE, LE REFUS EST NOMMÉ ET RIEN N'EST ÉCRIT.
    const versionsAvant = await compterVersions(who.tenantId);
    await champ(page, "à la date du").fill("2020-01-01");
    await page.getByTestId("services-estimate-run").click();

    const refus = page.getByTestId("services-refusals");
    await expect(refus).toBeVisible({ timeout: 20_000 });
    await expect(refus).toContainText("RATE_CARD_ABSENT");
    // Pas de devis à 0 en remplacement d'une lecture impossible : le résultat a disparu de l'écran…
    await expect(page.getByTestId("services-estimate-result")).toHaveCount(0);
    // …et la base n'a rien reçu.
    expect(await compterVersions(who.tenantId), "le refus d'un chiffrage n'écrit aucune version de prix").toBe(
      versionsAvant,
    );
  });
});

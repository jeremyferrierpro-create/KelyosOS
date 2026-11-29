/**
 * Feature 043 (C-122 / P067) **T027** — Réglages · « Paramétrage tarifaire ».
 *
 * La case : « une carte **remplacée à date** et non modifiée, la marge cible posée depuis l'écran,
 * le refus visible à l'écran. **1** test. » Les trois membres sont joués dans cet ordre, parce que
 * c'est l'ordre que le serveur impose : une carte refuse une famille non ouverte
 * (`famille « … » non ouverte dans cet atelier : posez d'abord sa marge cible`), donc la **marge**
 * est le premier geste, la **carte** le second, le **remplacement** le troisième, le **recouvrement**
 * le quatrième.
 *
 * CE QUE LA PREUVE REGARDE : qu'aucun geste d'ici n'écrase jamais un tarif. `RATE_CARD_IMMUTABLE` est
 * une loi du serveur ; à l'écran, la traduction est l'absence de champ « modifier le taux » et la
 * présence de deux gestes (`Fermer la période`, `Remplacer à compter du`). Le juge est double :
 * le DOM **et** `erp_rate_cards` relu en SQL — la ligne d'avant doit porter exactement le même
 * `rate_cents` qu'à l'insertion, avec son `valid_to` posé. Une preuve qui ne regarderait que l'écran
 * validerait un affichage, pas une période.
 *
 * CIBLE RÉELLE : serveur de dev + base réelle, **aucune interception réseau** (leçon du LOT 23,
 * déjà écrite dans `navigation-parcours.spec.ts`). Le compte est un **opérateur réel** provisionné
 * avec `settings:read` + `settings:write` — la démo n'a aucune de ces deux portées (`DEMO_SCOPES`,
 * testée dans `session.test.ts`) et ce n'est pas un obstacle à contourner.
 *
 * ACTE DE BASE : cette spec écrit dans `erp_service_families` / `erp_rate_cards`, tables de
 * `drizzle/0031_pricing_engine.sql`. L'acte **W1** a été confirmé par le propriétaire le **04/11/2026**
 * (« Les deux, 0031 puis 0032 ») et joué — `log/v8-apply-0031.log`, hash `02764c063181`, idempotence
 * prouvée par le rejeu `SKIP`.
 */
import path from "node:path";
import { test, expect, request as apiRequest, type BrowserContext, type Page } from "@playwright/test";
import * as dotenv from "dotenv";
import { and, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { erpRateCards, erpServiceFamilies, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "t027-preuve-2026";

const SCOPES = ["identity:read", "mission:read", "settings:read", "settings:write"];

interface Actor {
  tenantId: string;
  token: string;
}

async function readRateRows(tenantId: string) {
  const db = getDb();
  return db
    .select({
      id: erpRateCards.id,
      rateCents: erpRateCards.rateCents,
      currency: erpRateCards.currency,
      unit: erpRateCards.unit,
      validFrom: erpRateCards.validFrom,
      validTo: erpRateCards.validTo,
    })
    .from(erpRateCards)
    .where(eq(erpRateCards.tenantId, tenantId));
}

async function readMarginRow(tenantId: string, code: string) {
  const db = getDb();
  const [row] = await db
    .select({ targetMarginBps: erpServiceFamilies.targetMarginBps })
    .from(erpServiceFamilies)
    .where(and(eq(erpServiceFamilies.tenantId, tenantId), eq(erpServiceFamilies.code, code)))
    .limit(1);
  return row ?? null;
}

async function actor(email: string, slug: string): Promise<Actor> {
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: slug,
    label: "Opérateur E2E T027",
    scopes: SCOPES,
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

async function openPricingPanel(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='settings']").click();
  // Le paramétrage tarifaire vit dans l'onglet dédié (9 onglets depuis l'ajout
  // Connecteurs/Messagerie — avant, le panneau était visible d'office).
  await page.getByTestId("settings-tab-tarifaire").click();
  await expect(page.getByTestId("pricing-panel")).toBeVisible({ timeout: 20_000 });
}

/** Les libellés de l'écran sont des `<label>` englobants : `exact` partout, sinon « famille »
 *  attraperait aussi « Monnaie par défaut »… et le mode strict rendrait rouge un geste correct. */
const champ = (page: Page, label: string) => page.getByLabel(label, { exact: true });

test.describe("T027 E2E — Réglages · Paramétrage tarifaire (carte = période, pas valeur)", () => {
  // specs/074 — le parcours écrit pour de vrai en base (marge → carte →
  // remplacement → refus) : ~23 s à froid mesuré, le budget de 30 s du
  // `playwright.config` tombait sous parallélisme. Budget dédié, pas un
  // assouplissement : chaque attente reste bornée par ses `timeout:` propres.
  test.setTimeout(90_000);
  let who: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    who = await actor(`t027-tarif-${stamp}@e2e.test`, `t027-tarif-${stamp}`);
  });

  test.afterAll(async () => {
    const db = getDb();
    if (who?.tenantId) {
      await db.delete(kernelTenants).where(eq(kernelTenants.id, who.tenantId));
      expect(await readRateRows(who.tenantId), "résidu de cartes de taux après suppression").toEqual([]);
      expect(await readMarginRow(who.tenantId, "web_build"), "résidu de famille après suppression").toBeNull();
    }
  });

  test("P1 : marge posée → carte insérée → carte REMPLACÉE à date (l'ancienne n'est pas modifiée) → recouvrement REFUSÉ et dit à l'écran", async ({
    page,
    context,
  }) => {
    await openPricingPanel(page, context, who);

    // ── 1. ÉTAT DE DÉPART : un espace neuf n'a ni carte ni famille. Rien n'est inventé à l'écran.
    await expect(page.getByText("Aucune carte de taux facturée pour cet atelier")).toBeVisible();
    await expect(page.getByTestId("pricing-card-row")).toHaveCount(0);
    // La monnaie est relue du serveur (repli `EUR` de `readPricingSettings`), pas codée en dur ici.
    await expect(champ(page, "Monnaie par défaut")).toHaveValue("EUR");

    // ── 2. LA MARGE CIBLE SE POSE DEPUIS L'ÉCRAN (c'est ce que la case nomme « posée depuis l'écran »).
    // Six saisies (une par famille de service) : la première est `web_build` dans l'ordre de
    // `SERVICE_FAMILY_CODES`. Seule celle qui a été touchée est envoyée — le patch est partiel.
    await page.getByTestId("pricing-family-margin").first().fill("3000");
    await page.getByRole("button", { name: "Poser les marges", exact: true }).click();

    // L'écran affiche la marge **relue**, dans le format du serveur (`bpsLabel`) : 3000 bps → 30,00 %.
    await expect(page.getByText("— actuellement 30,00 %")).toBeVisible({ timeout: 20_000 });
    // Et la base porte ce chiffre : c'est la colonne que l'écran relit, pas une promesse.
    expect((await readMarginRow(who.tenantId, "web_build"))?.targetMarginBps).toBe(3000);

    // ── 3. LA CARTE SE POSE PAR UNE DATE DE DÉPART.
    await champ(page, "tarif (euros)").fill("800");
    await champ(page, "à compter du").fill("2026-01-01");
    await page.getByTestId("pricing-card-new").getByRole("button", { name: "Insérer la période" }).click();

    await expect(page.getByTestId("pricing-card-row")).toHaveCount(1, { timeout: 20_000 });
    const premiereLigne = page.getByTestId("pricing-card-row").first();
    await expect(premiereLigne).toContainText("800,00 EUR / day");
    await expect(premiereLigne.getByTestId("pricing-card-period")).toContainText(
      "à compter du 01/01/2026 — ouverte",
    );
    await expect(premiereLigne.getByText("Création web")).toBeVisible();

    const cartesInserees = await readRateRows(who.tenantId);
    expect(cartesInserees.length).toBe(1);
    const idCarte1 = cartesInserees[0]!.id;
    expect(cartesInserees[0]!.rateCents).toBe(80_000);
    expect(cartesInserees[0]!.validTo).toBeNull();

    // ── 4. REMPLACER À DATE : l'unique voie légale de changer un tarif. Aucun champ « modifier »
    //         n'existe sur la ligne — c'est `RATE_CARD_IMMUTABLE` rendu visible.
    await premiereLigne.getByTestId("pricing-card-replace").click();
    await page.getByTestId("pricing-card-replace-from").fill("2026-04-01");
    await page.getByTestId("pricing-card-replace-rate").fill("900");
    await page
      .getByRole("button", { name: "Clôturer l’ancienne puis insérer la suivante" })
      .click();

    await expect(page.getByTestId("pricing-card-row")).toHaveCount(2, { timeout: 20_000 });
    // L'ancienne est **fermée**, pas réécrite : son tarif reste 800 à l'écran…
    await expect(premiereLigne).toContainText("800,00 EUR / day");
    await expect(premiereLigne.getByTestId("pricing-card-period")).toContainText(
      "à compter du 01/01/2026 à 01/04/2026 exclus",
    );
    await expect(premiereLigne.getByTestId("pricing-card-close")).toHaveText("Période fermée");
    // …et la nouvelle commence où l'ancienne s'arrête.
    const nouvelleLigne = page.getByTestId("pricing-card-row").nth(1);
    await expect(nouvelleLigne).toContainText("900,00 EUR / day");
    await expect(nouvelleLigne.getByTestId("pricing-card-period")).toContainText(
      "à compter du 01/04/2026 — ouverte",
    );

    // JUGES SQL : deux lignes, l'ancienne **inchangée** sur son tarif et sa date de départ, avec sa
    // clôture posée ; la suivante née ouverte. Un UPDATE sur `rate_cents` ferait rouge cette ligne.
    const apresRemplacement = await readRateRows(who.tenantId);
    expect(apresRemplacement.length).toBe(2);
    const carte1 = apresRemplacement.find((c) => c.id === idCarte1);
    expect(carte1?.rateCents, "le tarif d'une carte remplacée ne se réécrit pas").toBe(80_000);
    expect(carte1?.validFrom).toBe("2026-01-01");
    expect(carte1?.validTo, "le remplacement clôture la période, il ne la supprime pas").toBe("2026-04-01");
    const carte2 = apresRemplacement.find((c) => c.id !== idCarte1);
    expect(carte2?.rateCents).toBe(90_000);
    expect(carte2?.validFrom).toBe("2026-04-01");
    expect(carte2?.validTo).toBeNull();

    // ── 5. LE REFUS EST VISIBLE À L'ÉCRAN : une troisième carte qui retombe dans la période ouverte.
    await champ(page, "tarif (euros)").fill("1 000");
    await champ(page, "à compter du").fill("2026-05-01");
    await page.getByTestId("pricing-card-new").getByRole("button", { name: "Insérer la période" }).click();

    const refus = page.getByTestId("pricing-refusals");
    await expect(refus).toBeVisible({ timeout: 20_000 });
    await expect(refus).toContainText("RATE_CARD_OVERLAP");
    await expect(refus).toContainText("chevauche");
    // La garde nomme aussi la voie légale — c'est ce qui empêche l'opérateur de chercher un « éditer ».
    await expect(refus).toContainText("PATCH { id, validTo }");

    // Le refus n'a rien écrit : la liste à l'écran et la base restent à deux cartes.
    await expect(page.getByTestId("pricing-card-row")).toHaveCount(2);
    expect((await readRateRows(who.tenantId)).length).toBe(2);
  });
});

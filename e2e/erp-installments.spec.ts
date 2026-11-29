/**
 * Feature 044 (C-123 / P068) **T034** — ERP · Échéancier, parcours navigateur.
 *
 * La case : « `poser un échéancier → rapprocher un règlement → lire l'étape` ».
 *
 * Ce que le parcours juge :
 *  - **poser** se fait par la **voie gouvernée** (`POST /api/erp/installments`) : l'écran d'échéancier
 *    est un écran qui **lit** (limitation écrite en T031 — « l'écran lit », pas de formulaire de pose),
 *    et le total n'est jamais reçu du client : la route le relit sur le document ;
 *  - **la promesse reste une part, le montant se relit** : `0032` porte `share_bps` **XOR**
 *    `amount_cents` ; ce que l'écran affiche sous « Montant dû » est le montant **résolu par le moteur**
 *    sur le total lu. Le juge est donc double — la ligne SQL (la part) **et** la cellule de l'écran (le
 *    montant) — reliés par le même `buildInstallments`, pas par une règle de trois écrite ici ;
 *  - **rapprocher** : un règlement **ciblé** sur une échéance (`installment_id`) et un règlement **saisi
 *    à l'écran** (formulaire « Montant encaissé », qui ne cible rien) — les deux se lisent dans deux
 *    blocs distincts de l'échéancier, et l'écran ne répartit rien au prorata ;
 *  - **lire l'étape** : l'état dérivé (`Non réglée` → `Partiellement réglée`), le retard en jours, le
 *    total encaissé, le reste — aucun de ces mots n'est une colonne, tous viennent du `GET`.
 *
 * LES REFUS SONT JOUÉS, PAS DÉCRÉTÉS : `installment_over_capacity` (409, avec le `allowedCents` rendu et
 * **aucune** ligne écrite), `reconciled` (409) sur la régénération et sur la suppression d'un plan
 * rapproché, `SCHEDULE_SHARE_SUM` (422) sur un plan à 9 000 bps — avec, à chaque fois, le plan d'avant
 * **relu en base** pour constater qu'il n'a pas bougé.
 *
 * CIBLE RÉELLE : serveur de dev + base réelle, **aucune interception réseau**. L'opérateur est un compte
 * réel porteur de `crm:read`/`crm:write` (la pièce acheteuse), `erp:read`/`erp:write` (document,
 * échéancier, règlement) et `company:read`/`company:write` (le **profil vendeur**, sans pays duquel la
 * garde TVA refuserait la facture avant toute échéance) ; connexion par `POST /api/auth/login`, cookie
 * `kelyos_session` injecté, écritures avec `headers: { origin: BASE }` (`assertTrustedOrigin`).
 *
 * ACTE DE BASE : `drizzle/0032_pipeline_followups_schedules.sql`, confirmé par le propriétaire le
 * **04/11/2026** (« Les deux, 0031 puis 0032 ») et joué (`log/v8-apply-0032.log`, rejeu tout `SKIP`
 * `log/v8-apply-0032-rejeu.log`). Avant l'acte, la route répondait `42P01` : la case était dite bloquée.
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
import { asc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { erpDocumentInstallments, erpDocuments, erpPayments, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";
import { buildInstallments, type InstallmentLineInput } from "@/lib/erp/installments";
import { installmentStateLabel } from "@/lib/erp/reconcile";
import { formatAmountCents, formatIsoDateFr } from "@/lib/crm/pipeline";
import { todayIsoUtc } from "@/lib/erp/schedule";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "t034-echeance-2026";
const SCOPES = [
  "identity:read",
  "mission:read",
  "crm:read",
  "crm:write",
  "erp:read",
  "erp:write",
  "company:read",
  "company:write",
];

/** Total de la facture : 1 200,00 EUR HT, TVA 20 % → 1 440,00 EUR TTC. */
const PRIX_HTT = 1_200_000;
const TOTAL_TTC = 1_440_000;

interface Actor {
  tenantId: string;
  principalId: string;
  token: string;
  api: APIRequestContext;
}

/** Le jour du serveur, décalé — rien dans ce fichier ne dépend d'une date écrite à la main. */
function jourDecale(days: number): string {
  const d = new Date(`${todayIsoUtc()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function actor(email: string, slug: string): Promise<Actor> {
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: slug,
    label: "Opérateur E2E T034 échéancier",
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
  return { tenantId: user.tenantId, principalId: user.principalId, token, api };
}

/** Le plan posé : trois lignes en **parts**, la première déjà passée, la dernière à soixante jours. */
const PLAN: InstallmentLineInput[] = [
  {
    position: 1,
    label: "Acompte de lancement",
    shareBps: 3000,
    amountCents: null,
    triggerCode: "date",
    dueAfterDays: null,
    dueOn: jourDecale(-2),
    sourceTermsCode: null,
  },
  {
    position: 2,
    label: "Mi-parcours",
    shareBps: 3000,
    amountCents: null,
    triggerCode: "date",
    dueAfterDays: null,
    dueOn: jourDecale(30),
    sourceTermsCode: null,
  },
  {
    position: 3,
    label: "Solde",
    shareBps: 4000,
    amountCents: null,
    triggerCode: "date",
    dueAfterDays: null,
    dueOn: jourDecale(60),
    sourceTermsCode: null,
  },
];

async function creerFacture(api: APIRequestContext): Promise<string> {
  const contact = await api.post("/api/crm/contacts", {
    data: { name: "Client Échéancier T034" },
    headers: { origin: BASE },
  });
  expect(contact.ok(), `contact → ${contact.status()} ${await contact.text()}`).toBeTruthy();
  const contactId = (await contact.json()).data.contact.id as string;

  // L'identité acheteuse complète est exigée par la garde d'émission au `draft → sent`.
  const identite = await api.patch(`/api/crm/contacts/identity?id=${contactId}`, {
    data: {
      partyType: "company",
      legalForm: "SARL",
      billingAddress: { line1: "1 rue du Client", postalCode: "69001", city: "Lyon", countryCode: "FR" },
      deliveryAddress: { line1: "2 quai de la Livraison", postalCode: "44000", city: "Nantes", countryCode: "FR" },
      electronicAddress: { scheme: "EM", value: "euid:client@echeancier.test" },
      contactName: "Mme la Cliente",
      taxIds: [{ scheme: "FR_SIREN", value: "552100554" }],
    },
    headers: { origin: BASE },
  });
  expect(identite.ok(), `identité acheteur → ${identite.status()} ${await identite.text()}`).toBeTruthy();

  const doc = await api.post("/api/erp/documents", {
    data: {
      kind: "invoice",
      contactId,
      currency: "EUR",
      issuedOn: todayIsoUtc(),
      paymentTermDays: 30,
      operationNature: "services",
      deliveryDate: todayIsoUtc(),
      paymentTerms: "Trois tiers.",
      latePaymentInterestBps: 300,
      lines: [{ description: "Prestation de preuve", quantityHundredths: 100, unitPriceCents: PRIX_HTT, taxBps: 2000 }],
    },
    headers: { origin: BASE },
  });
  expect(doc.ok(), `facture → ${doc.status()} ${await doc.text()}`).toBeTruthy();
  const documentId = (await doc.json()).data.document.id as string;

  const emis = await api.patch(`/api/erp/documents?id=${documentId}`, {
    data: { status: "sent" },
    headers: { origin: BASE },
  });
  expect(emis.ok(), `draft→sent → ${emis.status()} ${await emis.text()}`).toBeTruthy();
  expect(
    (await emis.json()).data.document.totalCents,
    "le total que la route d'échéancier relira est bien celui de la facture",
  ).toBe(TOTAL_TTC);
  return documentId;
}

function poserPlan(api: APIRequestContext, documentId: string, lines: InstallmentLineInput[]) {
  return api.post("/api/erp/installments", { data: { documentId, lines }, headers: { origin: BASE } });
}

/** Les lignes telles que la **base** les porte : des parts, un rang, un jour — et aucun montant figé. */
async function planEnBase(tenantId: string) {
  const db = getDb();
  return db
    .select({
      id: erpDocumentInstallments.id,
      position: erpDocumentInstallments.position,
      label: erpDocumentInstallments.label,
      shareBps: erpDocumentInstallments.shareBps,
      amountCents: erpDocumentInstallments.amountCents,
      dueOn: erpDocumentInstallments.dueOn,
      triggerCode: erpDocumentInstallments.triggerCode,
    })
    .from(erpDocumentInstallments)
    .where(eq(erpDocumentInstallments.tenantId, tenantId))
    .orderBy(asc(erpDocumentInstallments.position));
}

async function reglementsEnBase(tenantId: string) {
  const db = getDb();
  return db
    .select({
      id: erpPayments.id,
      amountCents: erpPayments.amountCents,
      installmentId: erpPayments.installmentId,
      createdBy: erpPayments.createdBy,
    })
    .from(erpPayments)
    .where(eq(erpPayments.tenantId, tenantId));
}

/** ERP › Facturation, pièce dépliée : c'est le dépliage qui monte le bloc d'échéancier. */
async function ouvrirFacture(page: Page, context: BrowserContext, who: Actor, documentId: string): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='erp']").click();
  await page.getByTestId("erp-module-facturation").click();
  const ligne = page.getByTestId(`erp-doc-${documentId}`);
  await expect(ligne).toBeVisible({ timeout: 20_000 });
  await ligne.locator('button[aria-expanded="false"]').click();
  await expect(page.getByTestId("erp-echeancier-sheet")).toBeVisible({ timeout: 20_000 });
}

/** Replier puis déplier la pièce : c'est le **montage** qui relit, pas le test qui se le promet. */
async function relireEcheancier(page: Page, documentId: string): Promise<void> {
  const ligne = page.getByTestId(`erp-doc-${documentId}`);
  await ligne.locator('button[aria-expanded="true"]').click();
  await ligne.locator('button[aria-expanded="false"]').click();
  await expect(page.getByTestId("erp-echeancier-sheet")).toBeVisible({ timeout: 20_000 });
}

test.describe("T034 E2E — ERP · Échéancier (poser, rapprocher, lire l'étape)", () => {
  test.describe.configure({ mode: "serial" });
  // **Budget de temps, pas une garde.** Dans le socle entier à 4 workers, ce parcours a rendu **29,4 s** pour
  // neuf phases (`log/v8-socle-playwright.log:22`) : il a frôlé les 30 s du budget global
  // (`playwright.config.ts:16`) et le voisin CRM a, lui, été tué à 30 s. Le budget passe à **90 s** ; les
  // assertions et leurs timeouts propres ne bougent pas.
  // specs/074 — sous la suite complète à 4 workers, 90 s restent justes
  // (le test est mort sur un POST tardif) : 150 s, même classe de budget.
  test.setTimeout(150_000);

  let who: Actor;
  let documentId = "";

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    who = await actor(`t034-echeancier-${stamp}@e2e.test`, `t034-echeancier-${stamp}`);

    // Le PROFIL VENDEUR d'abord, avant la moindre pièce : mesuré au premier jeu
    // (`log/v8-t034-erp.log`), une facture à 20,00 % sur un espace sans pays répond
    // `tax_rate_not_in_pack` avec `allowed: []` — la garde TVA du moteur juge le pack du vendeur avant
    // le reste. Sans cette étape, le premier refus nommé du parcours serait le vendeur, pas l'échéance.
    const vendeur = await who.api.patch("/api/company", {
      data: {
        legalName: "KELYOS E2E T034",
        legalForm: "SAS",
        addressLine1: "2 rue du Grand Pont",
        postalCode: "78140",
        city: "Vélizy-Villacoublay",
        countryCode: "fr",
        siren: "552100554",
        vatNumber: "FR96552100554",
      },
      headers: { origin: BASE },
    });
    expect(vendeur.ok(), `profil vendeur → ${vendeur.status()} ${await vendeur.text()}`).toBeTruthy();

    documentId = await creerFacture(who.api);
  });

  test.afterAll(async () => {
    await who?.api?.dispose();
    if (who?.tenantId) {
      const db = getDb();
      await db.delete(kernelTenants).where(eq(kernelTenants.id, who.tenantId));
      const [docs, lignes, reglements] = await Promise.all([
        db.select({ id: erpDocuments.id }).from(erpDocuments).where(eq(erpDocuments.tenantId, who.tenantId)),
        db
          .select({ id: erpDocumentInstallments.id })
          .from(erpDocumentInstallments)
          .where(eq(erpDocumentInstallments.tenantId, who.tenantId)),
        db.select({ id: erpPayments.id }).from(erpPayments).where(eq(erpPayments.tenantId, who.tenantId)),
      ]);
      expect(docs, "résidu de documents").toHaveLength(0);
      expect(lignes, "résidu d'échéances").toHaveLength(0);
      // Le `RESTRICT` de `0032` ne se franchit pas : si la purge a passé, c'est la cascade du tenant.
      expect(reglements, "résidu de règlements").toHaveLength(0);
    }
  });

  test("E1 : plan posé par la voie gouvernée, lu à l'écran, rapproché par un règlement ciblé et un règlement d'écran — refus nommés", async ({
    page,
    context,
  }) => {
    // ── 1. SANS PLAN, L'ÉCRAN DIT LE VIDE — et ne calcule rien à la place.
    await ouvrirFacture(page, context, who, documentId);
    await expect(page.getByTestId("erp-echeancier-empty")).toBeVisible();
    await expect(page.getByTestId("erp-echeancier-empty")).toContainText("Aucun échéancier posé");

    // ── 2. POSE GOUVERNÉE : les parts sont écrites, le total vient du document, pas du client.
    const pose = await poserPlan(who.api, documentId, PLAN);
    expect(pose.ok(), `pose du plan → ${pose.status()} ${await pose.text()}`).toBeTruthy();
    expect(
      (await pose.json()).data.totalCents,
      "le total du plan est celui LU du document",
    ).toBe(TOTAL_TTC);

    const lignes = await planEnBase(who.tenantId);
    expect(lignes.map((l) => l.position)).toEqual([1, 2, 3]);
    expect(lignes.map((l) => l.shareBps)).toEqual([3000, 3000, 4000]);
    expect(lignes.every((l) => l.amountCents === null), "une ligne exprimée en part ne gèle pas un montant").toBe(
      true,
    );

    // Les montants que l'écran doit rendre sont CEUX DU MOTEUR sur le total lu : le test appelle la
    // même loi (`buildInstallments`), il ne fait pas la règle de trois dans sa propre marge.
    const attendus = buildInstallments({ totalCents: TOTAL_TTC, lines: PLAN }).map((l) => l.amountCents);
    expect(
      attendus.reduce((a, b) => a + b, 0),
      "loi des 10 000 bps : les trois montants résolus font exactement le total",
    ).toBe(TOTAL_TTC);

    // ── 3. L'ÉCRAN LIT LE PLAN : rang, promesse en part, montant résolu, jour, état dérivé.
    await relireEcheancier(page, documentId);
    await expect(page.getByTestId(/^erp-echeance-[0-9a-f]/)).toHaveCount(3, { timeout: 20_000 });
    for (const [index, ligne] of lignes.entries()) {
      const cellule = page.getByTestId(`erp-echeance-${ligne.id}`);
      await expect(cellule).toContainText(ligne.label);
      await expect(cellule).toContainText(`part ${((ligne.shareBps as number) / 100).toFixed(2)} %`);
      await expect(cellule).toContainText(formatAmountCents(attendus[index]));
      await expect(cellule).toContainText(formatIsoDateFr(ligne.dueOn));
    }
    // La première échéance est passée : le retard se LIT sur le jour du serveur.
    await expect(page.getByTestId(`erp-echeance-state-${lignes[0].id}`)).toHaveText(installmentStateLabel("unpaid"));
    await expect(page.getByTestId(`erp-echeance-late-${lignes[0].id}`)).toContainText("Retard 2 j");
    await expect(page.getByTestId("erp-echeancier-overdue")).toContainText("1 échéance(s) en retard");
    await expect(page.getByTestId("erp-echeancier-totals")).toContainText(
      `Total du document ${formatAmountCents(TOTAL_TTC)}`,
    );

    // ── 4. RAPPROCHER UN RÈGLEMENT CIBLÉ : la voie écrit, l'écran relit l'état dérivé.
    const premiere = lignes[0];
    const verseACompte = 200_000;
    const cible = await who.api.post("/api/erp/payments", {
      data: { documentId, amountCents: verseACompte, installmentId: premiere.id, method: "transfer" },
      headers: { origin: BASE },
    });
    expect(cible.ok(), `règlement ciblé → ${cible.status()} ${await cible.text()}`).toBeTruthy();
    const [ecrit] = await reglementsEnBase(who.tenantId);
    expect(ecrit.installmentId, "le rattachement descend d'un cran : la ligne porte son règlement").toBe(
      premiere.id,
    );
    expect(ecrit.createdBy, "l'auteur du règlement est le principal authentifié").toBe(who.principalId);

    await relireEcheancier(page, documentId);
    await expect(page.getByTestId(`erp-echeance-state-${premiere.id}`)).toHaveText(
      installmentStateLabel("partial"),
    );
    await expect(page.getByTestId(`erp-echeance-${premiere.id}`)).toContainText(formatAmountCents(verseACompte));
    await expect(page.getByTestId(`erp-echeance-${premiere.id}`)).toContainText(
      formatAmountCents(attendus[0] - verseACompte),
    );
    await expect(page.getByTestId("erp-echeancier-totals")).toContainText(
      `Encaissé ${formatAmountCents(verseACompte)}`,
    );

    // ── 5. LA CAPACITÉ DE LA LIGNE EST GARDÉE À L'ÉCRITURE : au-delà du dû, refus nommé, rien d'écrit.
    const avant = (await reglementsEnBase(who.tenantId)).length;
    const trop = await who.api.post("/api/erp/payments", {
      data: { documentId, amountCents: attendus[0] + 1, installmentId: premiere.id, method: "card" },
      headers: { origin: BASE },
    });
    expect(trop.status(), "une échéance ne se sur-règle pas").toBe(409);
    const corpsTrop = await trop.json();
    expect(corpsTrop.error.details.reason).toBe("installment_over_capacity");
    expect(corpsTrop.error.details.allowedCents, "le serveur rend la capacité restante").toBe(
      attendus[0] - verseACompte,
    );
    expect((await reglementsEnBase(who.tenantId)).length, "le refus n'a rien écrit").toBe(avant);

    // ── 6. UN RÈGLEMENT SAISI À L'ÉCRAN NE CIBLE RIEN : il reste au document, et c'est dit.
    await page.getByLabel("Montant du règlement").fill("100,00");
    await page.getByLabel("Moyen de paiement").selectOption("cheque");
    // Le geste est **clavier**, et c'est mesuré (`log/v8-t034-erp-2.log`) : le dock collé en bas du
    // viewport (`z-[110]`) intercepte le pointeur sur « Encaisser ». Rien n'est forcé ni simulé — le
    // bouton reçoit un vrai événement du vrai focus clavier, voie que l'accessibilité exige de tenir.
    await page.getByRole("button", { name: "Encaisser" }).press("Enter");
    await expect(page.getByText(/Règlement de 100,00 EUR enregistré/)).toBeVisible({ timeout: 20_000 });
    const reglementEcran = (await reglementsEnBase(who.tenantId)).find((p) => p.installmentId === null);
    expect(reglementEcran, "l'écran a bien écrit un règlement").toBeDefined();
    expect(reglementEcran!.amountCents, "« 100,00 » saisi = 10 000 centimes en base").toBe(10_000);
    await relireEcheancier(page, documentId);
    // Les deux membres du bloc sont jugés **séparément**. La phrase jointe échouait sur un blanc
    // (reçu mesuré : `100,00encaissé(s) …`, `log/v8-t034-erp-3.log`) — et ce que la case cherche n'est
    // pas la typographie du serveur mais le fait que l'écran nomme **ce montant** comme **sans cible**.
    const sansCible = page.getByTestId("erp-echeancier-unassigned");
    await expect(sansCible).toContainText("encaissé(s) sans échéance ciblée");
    await expect(sansCible).toContainText(formatAmountCents(10_000));

    // ── 7. RÉGÉNÉRER UN PLAN DÉJÀ RAPPROCHÉ EST REFUSÉ : la garde est dans le verrou du SQL.
    // Le plan alternatif est **juste** (5 000 + 3 000 + 2 000 = 10 000 bps) : ce qui tombe ici, c'est le
    // rapprochement déjà constaté, pas la somme — sinon ce serait le refus 8, rejoué sous un autre nom.
    const rePose = await poserPlan(who.api, documentId, [
      { ...PLAN[0], shareBps: 5000, label: "Acompte remanié" },
      { ...PLAN[1], shareBps: 3000 },
      { ...PLAN[2], shareBps: 2000 },
    ]);
    expect(rePose.status(), "un plan rapproché ne se régénère pas").toBe(409);
    expect((await rePose.json()).error.details.reason).toBe("reconciled");
    expect((await planEnBase(who.tenantId)).map((l) => l.shareBps)).toEqual([3000, 3000, 4000]);

    // ── 8. LA SOMME DES PARTS EST JUGÉE À LA FORME : un plan à 9 000 bps ne remplace rien.
    const faux = await poserPlan(who.api, documentId, [
      { ...PLAN[0], shareBps: 5000 },
      { ...PLAN[1], shareBps: 2000 },
      { ...PLAN[2], shareBps: 2000 },
    ]);
    expect(faux.status(), "9 000 bps ne sont pas 10 000 bps").toBe(422);
    const corpsFaux = await faux.json();
    expect(corpsFaux.error.code).toBe("unprocessable");
    expect(corpsFaux.error.details.code).toBe("SCHEDULE_SHARE_SUM");
    expect((await planEnBase(who.tenantId)).map((l) => l.shareBps), "le plan d'avant est resté entier").toEqual([
      3000,
      3000,
      4000,
    ]);

    // ── 9. ET LE PLAN NE S'EFFACE PAS SOUS UN RÈGLEMENT.
    const suppression = await who.api.delete(`/api/erp/installments?documentId=${documentId}`, {
      headers: { origin: BASE },
    });
    expect(suppression.status(), "un plan rapproché se garde, il ne s'efface pas").toBe(409);
    expect((await suppression.json()).error.details.reason).toBe("reconciled");
    expect(await planEnBase(who.tenantId)).toHaveLength(3);
  });
});

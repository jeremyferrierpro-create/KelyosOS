/**
 * Feature 044 (C-123 / P068) **T034** — CRM · Relances, parcours navigateur.
 *
 * La case : « `programmer une relance → la voir dérivée → la clore par un résultat` ».
 *
 * Ce que le parcours juge, et pourquoi il est joué ici et pas ailleurs :
 *  - **programmer** passe par le **formulaire de l'écran** (canal, modèle, intitulé, jour) : le corps
 *    envoyé ne porte **ni tenant, ni auteur, ni jour de clôture** — les trois viennent du serveur ;
 *  - **la voir dérivée** : l'état affiché (`Programmée`, `En retard`) n'est **pas une colonne**. `0032`
 *    ne porte aucune colonne d'état ; le juge est donc double — écran **et** base relue — et la base est
 *    lue colonne par colonne pour constater qu'il n'y a rien à lire d'un état ;
 *  - **la clore par un résultat** : la loi « on ne clôt pas avant le jour attendu » est jouée **sur
 *    l'écran** ; son refus doit s'y afficher **et** ne rien écrire ;
 *  - **un seul geste fait foi** : la seconde clôture (même relance, autre résultat) reçoit
 *    `already_closed` avec les faits **réellement en base**, et la base n'a pas bougé.
 *
 * ET RIEN N'EST ENVOYÉ : `kernel_mail_outbox` est compté à chaque étape. Programmer une relance ne met
 * aucune file d'envoi (invariant 4 de la charte) — un compte à zéro **lu en base** vaut mieux qu'une phrase.
 *
 * CIBLE RÉELLE : serveur de dev + base réelle, **aucune interception réseau**. L'opérateur est un compte
 * réel porteur de `crm:read`/`crm:write`, connecté par `POST /api/auth/login` et injecté par le cookie
 * `kelyos_session`. Les écritures portent `headers: { origin: BASE }` (`assertTrustedOrigin`).
 *
 * ACTE DE BASE : `drizzle/0032_pipeline_followups_schedules.sql`, confirmé par le propriétaire le
 * **04/11/2026** (« Les deux, 0031 puis 0032 ») et joué (`log/v8-apply-0032.log`, idempotence prouvée le
 * même jour par le rejeu tout `SKIP`, `log/v8-apply-0032-rejeu.log`). Avant cet acte, `crm_followups`
 * n'existait pas et ce parcours répondait `42P01` : la case était dite bloquée, pas simulée.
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
import { and, asc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { crmFollowups, kernelMailOutbox, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";
import { dueStateLabel, followupResultLabel } from "@/lib/crm/followups";
import { formatIsoDateFr } from "@/lib/crm/pipeline";
import { todayIsoUtc } from "@/lib/erp/schedule";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "t034-preuve-2026";
const SCOPES = ["identity:read", "mission:read", "crm:read", "crm:write"];

interface Actor {
  tenantId: string;
  principalId: string;
  token: string;
  api: APIRequestContext;
}

/** Le jour du serveur, décalé : la relance se juge par rapport à LUI, jamais à une date figée. */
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
    label: "Opérateur E2E T034",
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

async function creerContact(api: APIRequestContext, nom: string): Promise<string> {
  const res = await api.post("/api/crm/contacts", { data: { name: nom }, headers: { origin: BASE } });
  expect(res.ok(), `création contact → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()).data.contact.id as string;
}

async function creerAffaire(api: APIRequestContext, contactId: string, titre: string): Promise<string> {
  const res = await api.post("/api/crm/deals", {
    data: { contactId, title: titre, amountCents: 180_000, currency: "EUR", stage: "new" },
    headers: { origin: BASE },
  });
  expect(res.ok(), `création affaire → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()).data.deal.id as string;
}

/**
 * La file telle que la **base** la porte, dans l'ordre du temps d'écriture. Les colonnes lues sont
 * exactement celles de `0032` : il n'y a **pas** de colonne d'état à sélectionner, et c'est le fait
 * que la case cherche — l'état se dérive, il ne se stocke pas.
 */
async function relancesEnBase(tenantId: string) {
  const db = getDb();
  return db
    .select({
      id: crmFollowups.id,
      dealId: crmFollowups.dealId,
      channel: crmFollowups.channel,
      templateCode: crmFollowups.templateCode,
      title: crmFollowups.title,
      dueOn: crmFollowups.dueOn,
      result: crmFollowups.result,
      completedOn: crmFollowups.completedOn,
      decidedBy: crmFollowups.decidedBy,
      createdBy: crmFollowups.createdBy,
      mailOutboxId: crmFollowups.mailOutboxId,
    })
    .from(crmFollowups)
    .where(eq(crmFollowups.tenantId, tenantId))
    .orderBy(asc(crmFollowups.createdAt));
}

async function compterRelances(tenantId: string): Promise<number> {
  const db = getDb();
  return (await db.select({ id: crmFollowups.id }).from(crmFollowups).where(eq(crmFollowups.tenantId, tenantId)))
    .length;
}

/** Le compte d'outbox est lu à chaque étape : « décider n'envoie rien » se vérifie, cela ne s'affirme pas. */
async function compterOutbox(tenantId: string): Promise<number> {
  const db = getDb();
  return (await db.select({ id: kernelMailOutbox.id }).from(kernelMailOutbox).where(eq(kernelMailOutbox.tenantId, tenantId)))
    .length;
}

/**
 * Fiche d'affaire ouverte sur sa file. La voie d'entrée est la **carte du pipeline** : le CRM s'ouvre
 * sur l'onglet Contacts (mesuré au premier jeu, `log/v8-t034-crm.log` — `crm-column-new` introuvable
 * parce que le kanban n'était pas monté), donc l'onglet `Pipeline` se clique avant toute attente.
 */
async function ouvrirFile(page: Page, context: BrowserContext, who: Actor, dealId: string): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='crm']").click();
  await page.getByRole("tab", { name: /^Pipeline/ }).click();
  await expect(page.getByTestId("crm-column-new")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId(`crm-deal-${dealId}`)).toBeVisible({ timeout: 20_000 });
  await page.getByTestId(`crm-relances-toggle-${dealId}`).click();
  await expect(page.getByTestId("crm-relances-sheet")).toBeVisible({ timeout: 20_000 });
}

test.describe("T034 E2E — CRM · Relances (programmer, dériver, clore)", () => {
  test.describe.configure({ mode: "serial" });
  // **Budget de temps, pas une garde.** Seul : 13,7 s (`log/v8-socle-2rouges-seul.log`). Dans le socle entier à
  // 4 workers : tué à 30 s sur sa septième phase (`log/v8-socle-playwright.log`) — le budget du serveur de test
  // (`playwright.config.ts:16`) est consommé par les chargements de page, non par une attente qui aurait échoué.
  // La correction est donc le budget (`90 s`, comme `e2e/lot18-operator-core.spec.ts:80`), **pas** un `expect`
  // relâché : toutes les assertions et tous leurs timeouts propres restent tels quels.
  test.setTimeout(90_000);

  let who: Actor;
  let dealId = "";

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    who = await actor(`t034-relances-${stamp}@e2e.test`, `t034-relances-${stamp}`);
    const contactId = await creerContact(who.api, "Client Relances T034");
    dealId = await creerAffaire(who.api, contactId, "Affaire à relancer (preuve E2E)");
  });

  test.afterAll(async () => {
    await who?.api?.dispose();
    if (who?.tenantId) {
      const db = getDb();
      await db.delete(kernelTenants).where(eq(kernelTenants.id, who.tenantId));
      // Le résidu est COMPTÉ après la purge, par la même sonde qui a compté pendant le jeu.
      expect(await compterRelances(who.tenantId), "résidu de relances après suppression du tenant").toBe(0);
      expect(await compterOutbox(who.tenantId), "résidu d'outbox après suppression du tenant").toBe(0);
    }
  });

  test("R1 : programmée à l'écran, dérivée à l'écran et en base, clôturée par un résultat — et la loi du jour gardée", async ({
    page,
    context,
  }) => {
    await ouvrirFile(page, context, who, dealId);

    // ── 1. Le vide est RENDU comme vide : aucune ligne inventée sous une affaire sans file.
    await expect(page.getByTestId("crm-relances-empty")).toBeVisible();
    expect(await compterRelances(who.tenantId), "aucune relance n'apparaît sans geste").toBe(0);

    // ── 2. PROGRAMMER depuis le formulaire : quatre intentions, ni tenant ni auteur dans le corps.
    const jourFutur = jourDecale(7);
    const intitule = "Relancer le devis envoyé (preuve écran)";
    await page.locator(`#crm-relance-canal-${dealId}`).selectOption({ value: "tel" });
    await page.locator(`#crm-relance-modele-${dealId}`).selectOption({ value: "relance_devis" });
    await page.locator(`#crm-relance-titre-${dealId}`).fill(intitule);
    await page.locator(`#crm-relance-jour-${dealId}`).fill(jourFutur);
    await page.getByTestId("crm-relances-schedule").click();

    // L'identifiant vient de la relecture en base : c'est LUI que l'écran doit porter, pas un ordre deviné.
    const [posée] = await attenteRelance(page, who.tenantId);
    await expect(page.getByTestId(`crm-relance-${posée.id}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(`crm-relance-${posée.id}`)).toContainText(intitule);
    await expect(page.getByTestId(`crm-relance-${posée.id}`)).toContainText(formatIsoDateFr(jourFutur));
    await expect(page.getByTestId(`crm-relance-state-${posée.id}`)).toHaveText(dueStateLabel("scheduled"));
    await expect(page.getByTestId("crm-relances-notice")).toContainText("Relance programmée");
    // La mention de non-envoi est à l'écran, pas seulement dans le code.
    await expect(page.getByTestId("crm-relances-notice")).toContainText("pas été envoyée");

    // ── 3. LA BASE PORTE LE FAIT, ET RIEN D'AUTRE.
    expect(posée.channel).toBe("tel");
    expect(posée.templateCode).toBe("relance_devis");
    expect(posée.dueOn).toBe(jourFutur);
    expect(posée.result, "programmer ne clôture pas").toBeNull();
    expect(posée.completedOn).toBeNull();
    expect(posée.decidedBy).toBeNull();
    expect(posée.createdBy, "l'auteur est le principal authentifié, jamais une valeur du corps").toBe(
      who.principalId,
    );
    expect(posée.mailOutboxId).toBeNull();
    // Rien n'entre en file d'envoi : la voie e-mail gouvernée décide des envois, pas la relance.
    expect(await compterOutbox(who.tenantId), "programmer une relance n'écrit aucune outbox").toBe(0);

    // ── 4. LA LOI DU JOUR, JOUÉE À L'ÉCRAN : clôturer avant le jour attendu est refusé, RIEN N'EST ÉCRIT.
    await page.getByTestId(`crm-relance-close-${posée.id}`).selectOption({ value: "answered" });
    const refus = page.getByTestId("crm-relances-error");
    await expect(refus).toBeVisible({ timeout: 20_000 });
    await expect(refus).toContainText("ne se clôture pas avant son jour attendu");
    const apresRefus = await quiEstEnBase(who.tenantId, posée.id);
    expect(apresRefus?.result, "le refus de clôture n'a rien écrit").toBeNull();
    expect(apresRefus?.completedOn).toBeNull();
    await expect(page.getByTestId(`crm-relance-state-${posée.id}`)).toHaveText(dueStateLabel("scheduled"));

    // ── 5. UNE RELANCE À JOUR PASSÉ se dérive `En retard`, et SE CLÔT sur le jour du serveur.
    const hier = jourDecale(-3);
    const ecrite = await who.api.post("/api/crm/followups", {
      data: {
        dealId,
        channel: "mail",
        dueOn: hier,
        templateCode: "relance_attente",
        title: "Relance en retard (preuve écran)",
      },
      headers: { origin: BASE },
    });
    expect(
      ecrite.ok(),
      `programmation d'une relance à jour passé → ${ecrite.status()} ${await ecrite.text()}`,
    ).toBeTruthy();
    const idRetard = (await ecrite.json()).data.followup.id as string;

    // La file est relue par le **montage** de l'écran, pas par une écriture dont le test se vanterait.
    await ouvrirFile(page, context, who, dealId);
    await expect(page.getByTestId(`crm-relance-state-${idRetard}`)).toHaveText(dueStateLabel("overdue"), {
      timeout: 20_000,
    });

    await page.getByTestId(`crm-relance-close-${idRetard}`).selectOption({ value: "refused" });
    await expect(page.getByTestId(`crm-relance-result-${idRetard}`)).toContainText(
      followupResultLabel("refused"),
      { timeout: 20_000 },
    );
    await expect(page.getByTestId(`crm-relance-state-${idRetard}`)).toHaveText(dueStateLabel("done"));

    const relanceClose = await quiEstEnBase(who.tenantId, idRetard);
    expect(relanceClose?.result).toBe("refused");
    expect(relanceClose?.completedOn, "le jour de clôture est celui du serveur").toBe(todayIsoUtc());
    expect(relanceClose?.decidedBy).toBe(who.principalId);

    // ── 6. UN SEUL GESTE FAIT FOI : la seconde clôture reçoit les faits de la base, pas les siennes.
    const seconde = await who.api.patch(`/api/crm/followups?id=${idRetard}`, {
      data: { result: "answered" },
      headers: { origin: BASE },
    });
    expect(seconde.status(), "une relance close ne se reclose pas").toBe(409);
    const corps = await seconde.json();
    expect(corps.error.details.reason).toBe("already_closed");
    expect(corps.error.details.result, "le résultat rendu est celui posé par le PREMIER geste").toBe("refused");
    expect(corps.error.details.completedOn).toBe(todayIsoUtc());
    expect(corps.error.details.decidedBy).toBe(who.principalId);
    expect((await quiEstEnBase(who.tenantId, idRetard))?.result).toBe("refused");

    // Et l'écran, remonté, rend le premier résultat — jamais celui que la seconde tentative envoyait.
    await ouvrirFile(page, context, who, dealId);
    await expect(page.getByTestId(`crm-relance-result-${idRetard}`)).toContainText(followupResultLabel("refused"));
    await expect(page.getByTestId(`crm-relance-state-${idRetard}`)).toHaveText(dueStateLabel("done"));

    // ── 7. TOUT AU LONG DU JEU, AUCUN ENVOI.
    expect(await compterOutbox(who.tenantId), "file d'envoi toujours vide").toBe(0);
    expect(await compterRelances(who.tenantId), "deux relances au total, pas une de plus").toBe(2);
  });
});

/**
 * La relance la plus récente, **attendue** : l'écran écrit par `POST` puis relit la file, et une
 * course entre les deux ne se juge pas en lisant un tableau vide une seule fois.
 */
async function attenteRelance(page: Page, tenantId: string) {
  for (let tentative = 0; tentative < 40; tentative += 1) {
    const lignes = await relancesEnBase(tenantId);
    if (lignes.length > 0) return lignes;
    await page.waitForTimeout(250);
  }
  throw new Error("aucune relance écrite en base après le geste de l'écran");
}

async function quiEstEnBase(tenantId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .select({
      result: crmFollowups.result,
      completedOn: crmFollowups.completedOn,
      decidedBy: crmFollowups.decidedBy,
      dueOn: crmFollowups.dueOn,
    })
    .from(crmFollowups)
    .where(and(eq(crmFollowups.tenantId, tenantId), eq(crmFollowups.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * specs/030 (C-109 / P073) **T026** — atelier › volet schéma, parcours navigateur (P5 de la case).
 *
 * La case : « modèle → **deux vues** → diff, **aucune écriture** ». Les trois mots se jugent chacun là
 * où seul un navigateur peut les juger :
 *  - **deux vues** : MCD et MLD affichés **différents** et issus d'un seul modèle relu en base — la garde
 *    `views.test.ts` le prouve hors fenêtre ; ici c'est la chaîne entière, voie HTTP comprise ;
 *  - **diff** : la zone est rendue, lecture seule ;
 *  - **aucune écriture** : le compte d'artefacts du tenant est le **même avant et après**, et le projet
 *    n'a même pas d'espace — la voie `GET /api/atelier/reverse-schema` est la seule appelée, et `POST`
 *    n'existe pas sur ce chemin (garde de méthode jouée en T018).
 *
 * Deux limites sont **dites à l'écran** et le test l'exige, parce que c'est le produit qui les promet :
 * la relecture est une **photographie datée** d'un **schéma partagé** (`atelier-limite-reverse`) — ce
 * n'est pas une isolation tenant — et le DDL généré n'est **pas** appliqué : il est matière pour le hub
 * `specs/042` (`atelier-limite-ddl`).
 *
 * Pas de mot d'application : la présence d'un bouton « Appliquer · Exécuter · Migrer · Pousser » est
 * exactement la faute que cette case empêche.
 *
 * ACTE DE BASE : provisionne un opérateur réel (donc écrit un tenant éphémère, supprimé en `afterAll`,
 * résidu vérifié). Joué après la confirmation **datée** du propriétaire.
 */
import path from "node:path";
import { test, expect, request as apiRequest, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import * as dotenv from "dotenv";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelTenants } from "@/lib/db";
import { artifacts } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "t026-schema-2026";
const SCOPES = ["identity:read", "mission:read", "project:read"];

interface Actor {
  tenantId: string;
  token: string;
  api: APIRequestContext;
}

async function actor(email: string, slug: string): Promise<Actor> {
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: slug, label: "Opérateur E2E T026 schéma", scopes: SCOPES });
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
  const api = await apiRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `kelyos_session=${token}` } });
  return { tenantId: user.tenantId, token, api };
}

async function ouvrirVoletSchema(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([{ name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='diagrammes']", { timeout: 30_000 });
  await page.locator("[data-dock-item='diagrammes']").click();
  await expect(page.getByTestId("atelier-root")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("atelier-tab-schema").click();
}

async function compterArtefacts(tenantId: string): Promise<number> {
  const db = getDb();
  return (await db.select({ id: artifacts.id }).from(artifacts).where(eq(artifacts.tenantId, tenantId))).length;
}

test.describe("T026 E2E — atelier · schéma (photographie datée, deux vues, diff, aucune écriture)", () => {
  test.describe.configure({ mode: "serial" });

  let who: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    who = await actor(`t026-schema-${stamp}@e2e.test`, `t026-schema-${stamp}`);
  });

  test.afterAll(async () => {
    await who?.api?.dispose();
    if (who?.tenantId) {
      const db = getDb();
      await db.delete(kernelTenants).where(eq(kernelTenants.id, who.tenantId));
      expect(await compterArtefacts(who.tenantId), "résidu d'artefacts après suppression").toBe(0);
    }
  });

  test("relecture → les deux vues, le refus nommé et le DDL d'un sous-ensemble ; la base du tenant reste vide", async ({ page, context }) => {
    // Deux temps, deux lectures de la base, plus le premier rendu de l'écran en `next dev` : le budget
    // de 30 s de la configuration est un budget de parcours simple, pas d'un parcours qui attend
    // l'en-cl-en-route du compilateur puis deux requêtes de catalogue.
    test.setTimeout(150_000);
    const avant = await compterArtefacts(who.tenantId);
    await ouvrirVoletSchema(page, context, who);

    // Rien n'est encore relu : l'écran le dit, il n'invente pas un modèle vide.
    await expect(page.getByTestId("atelier-schema-rien")).toBeVisible({ timeout: 15_000 });

    // specs/074 — le catalogue a grandi au-delà du plafond de relecture
    // (`MAX_TABLES` = 60 tables ; mesuré : 74 en base). La voie refuse
    // désormais la relecture NON FILTRÉE par un refus NOMMÉ — c'est la garde
    // anti-énumération qui travaille, pas une panne : l'écran doit le dire.
    await page.getByTestId("atelier-action-reverse").click();
    await expect(page.getByTestId("atelier-schema-erreur")).toContainText("nommez les tables", { timeout: 60_000 });

    // La relecture ciblée passe par le même bouton : le filtre nomme les tables.
    // Sous-ensemble choisi pour reproduire les DEUX issues à l'écran :
    //  - `artifacts + kernel_tenants + crm_contacts + crm_deals` : les clefs
    //    composites tenant+id sont innommables par le modèle → DDL refusé
    //    avec `FK_TARGET_NOT_IDENTITY` (mesuré via `lireSchemaPublic` + `genererDdl`) ;
    //  - `artifacts + kernel_tenants + projects + missions` : DDL généré.
    await page.getByTestId("atelier-schema-tables").fill("artifacts, kernel_tenants, crm_contacts, crm_deals");
    await page.getByTestId("atelier-action-reverse").click();
    const panneau = page.getByTestId("atelier-schema");
    await expect(panneau).toBeVisible({ timeout: 60_000 });

    // ── 1. Des entités réellement relues, désignées par leur nom de table.
    const entites = page.getByTestId("atelier-entites");
    await expect(entites).toBeVisible();
    expect(await entites.locator("li").count(), "au moins une entité relue en base").toBeGreaterThan(0);
    await expect(page.getByTestId("atelier-entite-artifacts")).toBeVisible();

    // ── 2. DEUX vues, différentes, sorties d'un seul modèle.
    const mcd = await page.getByTestId("atelier-mcd").innerText();
    const mld = await page.getByTestId("atelier-mld").innerText();
    expect(mcd.trim().length).toBeGreaterThan(0);
    expect(mld.trim().length).toBeGreaterThan(0);
    expect(mcd, "MCD et MLD ne sont pas la même projection du même modèle").not.toBe(mld);

    // ── 3. Le sous-ensemble « crm » ne se génère PAS — et le refus est **nommé**.
    //    Les clefs étrangères composites (tenant_id + id) ne sont pas exprimables
    //    par le modèle d'atelier : le DDL est bloqué et les fautes listées.
    const refus = page.getByTestId("atelier-ddl-refus");
    await expect(refus).toBeVisible();
    expect(await refus.innerText()).toContain("Génération bloquée");
    expect(await page.getByTestId("atelier-ddl-violations").innerText()).toContain("FK_TARGET_NOT_IDENTITY");

    // ── 4. Le sous-ensemble simple que l'écran sait exprimer, lui, se génère — et se diff.
    await page.getByTestId("atelier-schema-tables").fill("artifacts, kernel_tenants, projects, missions");
    await page.getByTestId("atelier-action-reverse").click();
    const ddl = page.getByTestId("atelier-ddl");
    await expect(ddl).toBeVisible({ timeout: 60_000 });
    const texteDdl = await ddl.innerText();
    expect(texteDdl).toContain("CREATE TABLE");
    expect(texteDdl).toContain("artifacts");

    // Le diff contre un texte faux d'une ligne : la différence doit se **lire**, pas se taire.
    // ROUGE JOUÉE (`log/v9-g7-e2e-atelier-schema.log`) : la première version collait un texte où
    // « CREATE TABLE artifacts » avait été renommé — une forme que le générateur n'émet pas (il
    // écrit `CREATE TABLE IF NOT EXISTS artifacts`), donc le texte collé était en réalité **identique**
    // au DDL, le diff ne signalait rien, et l'assertion « - » passait malgré tout en lisant le premier
    // caractère d'un commentaire SQL. Un test qui juge une marque de diff par une sous-chaîne ne juge
    // pas le diff : les lignes sont désormais désignées par leur marque **et** par les deux noms.
    const texteFaux = texteDdl.replace(/CREATE TABLE IF NOT EXISTS artifacts\b/, "CREATE TABLE IF NOT EXISTS artefacts");
    expect(texteFaux, "le texte collé doit différer du DDL généré").not.toBe(texteDdl);
    await page.getByTestId("atelier-diff-base").fill(texteFaux);
    const lignes = page.getByTestId("atelier-diff-ligne");
    await expect(lignes.first()).toBeVisible({ timeout: 10_000 });
    await expect(lignes.filter({ hasText: /^-\s*CREATE TABLE IF NOT EXISTS artefacts/ })).not.toHaveCount(0);
    await expect(lignes.filter({ hasText: /^\+\s*CREATE TABLE IF NOT EXISTS artifacts/ })).not.toHaveCount(0);

    // ── 5. AUCUNE ÉCRITURE : ni bouton, ni mot d'action, ni ligne écrite.
    await expect(page.getByTestId("atelier-diff")).toBeVisible();
    expect(await page.getByTestId("atelier-diff").locator("button").count(), "le diff n'offre aucun bouton d'application").toBe(0);
    for (const mot of ["Appliquer", "Exécuter", "Migrer", "Pousser"]) {
      await expect(page.getByRole("button", { name: new RegExp(mot, "i") })).toHaveCount(0);
    }

    // ── 6. Les deux limites sont dites à l'écran.
    const limite = page.getByTestId("atelier-limite-reverse");
    await expect(limite).toBeVisible();
    expect(await limite.innerText()).toContain("photographie datée");
    expect(await limite.innerText()).toContain("schéma partagé");
    await expect(page.getByTestId("atelier-limite-ddl")).toContainText("042");

    // ── 7. AUCUNE ÉCRITURE : le compte du tenant est inchangé, la voie n'a été appelée qu'en GET.
    expect(await compterArtefacts(who.tenantId), "la relecture du schéma n'écrit aucun artefact").toBe(avant);

    const relecture = await who.api.get("/api/atelier/reverse-schema?tables=artifacts,kernel_tenants");
    expect(relecture.ok(), `relecture ciblée → ${relecture.status()}`).toBeTruthy();
    const corps = (await relecture.json()) as { data: { lectureSeule: boolean; tables: number; source: string; nomsTables: string[] } };
    expect(corps.data.lectureSeule, "la voie se déclare en lecture seule").toBe(true);
    expect(corps.data.tables).toBe(2);
    expect(corps.data.source).toContain("erDiagram");
    expect(corps.data.nomsTables).toEqual(["artifacts", "kernel_tenants"]);
    expect(await compterArtefacts(who.tenantId), "l'appel HTTP non plus n'a rien écrit").toBe(avant);
  });

  test("un nom de table hors format est refusé avant la base, et l'anti-énumération ne nomme pas l'absent", async () => {
    const horsFormat = await who.api.get("/api/atelier/reverse-schema?tables=artifacts%3B%20DROP%20TABLE");
    expect(horsFormat.status(), "400 sur un nom hors format").toBe(400);

    const absent = await who.api.get("/api/atelier/reverse-schema?tables=artifacts,table_inexistante_030");
    expect(absent.ok(), `relecture avec un nom absent → ${absent.status()}`).toBeTruthy();
    const corps = (await absent.json()) as { data: { nomsTables: string[]; tables: number } };
    expect(corps.data.nomsTables, "l'intersection rendue, jamais le nom absent").toEqual(["artifacts"]);
    expect(JSON.stringify(corps).includes("table_inexistante_030"), "le nom absent n'est jamais cité").toBeFalsy();
  });
});

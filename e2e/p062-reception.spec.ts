/**
 * Feature 027 (P062 / C-106, T022) — E2E-4 : réception navegador GOUVERNÉE (écran Réception).
 *
 * Ce que prouve ce fichier, que la preuve live ne prouve pas : l'OPÉRATEUR peut recevoir une
 * facture depuis le dock — l'écran n'envoie QUE les octets du fichier, c'est le SERVEUR qui lit
 * et enregistre (FR-011), et le refus est affiché TEL QUEL, jamais reformulé. Les octets reçus
 * sont ceux RÉELLEMENT ÉMIS par le serveur (aller-retour émission→réception), pas une fixture.
 *
 * CIBLE RÉELLE : dev server + base réelle, sans interception réseau (même discipline que
 * E2E-1/E2/E3). Le juge est double : le DOM (ligne reçue, libellé du refus) ET le SQL relu
 * (`erp_inbound_documents` : une ligne, statut `received`, empreinte = sha256 du fichier).
 *
 * ⚠️ Exigence d'exécution : `E2E_BASE_URL` (dev server sur 127.0.0.1:3777) + `DATABASE_URL`,
 * comme les autres specs p062. Lancé en live le 01/11 (tranche 0, C-106).
 */
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { and, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { erpInboundDocuments, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p062-reception-2026";

const FULL_SCOPES = [
  "identity:read",
  "mission:read",
  "crm:read",
  "crm:write",
  "erp:read",
  "erp:write",
  "company:read",
  "company:write",
];

const SIREN = "552100554";
const VAT = "FR96552100554";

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
    label: "Opérateur E2E P062 réception",
    scopes: FULL_SCOPES,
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

/** Alerte MÉTIER du panneau (le route-announcer de Next.js porte aussi `role="alert"` — vide). */
function businessAlert(page: Page) {
  return page.locator('[role="alert"]:not([id="__next-route-announcer__"])');
}

/** Ouvre le cockpit, entre dans l'ERP, sélectionne l'onglet Réception. */
async function openReception(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([
    { name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" },
  ]);
  await page.goto(BASE);
  // specs/074 — le boot (POST d'intégrité + 15 s de lecture mini) peut
  // dépasser 30 s sous charge parallèle : budget aligné sur les autres specs.
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 60_000 });
  await page.locator("[data-dock-item='erp']").click();
  await page.getByTestId("erp-module-reception").click();
  await expect(page.getByTestId("reception-file")).toBeVisible({ timeout: 20_000 });
}

test.describe("P062 E2E-4 — Réception : aller-retour émission→réception depuis l'écran (FR-011)", () => {
  test.describe.configure({ mode: "serial" });

  let issuer: Actor;
  let realFile = "";
  let brokenFile = "";

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    issuer = await actor(`p062-reception-${stamp}@e2e.test`, `p062-reception-${stamp}`);

    // Émettre une VRAIE Factur-X pour récupérer des octets réels : c'est le CII émis par le
    // serveur qui sert de fichier « reçu » — aucune fixture fabriquée à la main.
    await issuer.api.patch("/api/company", {
      data: {
        legalName: "KELYOS E2E P062 Reception",
        legalForm: "SAS",
        addressLine1: "2 rue du Grand Pont",
        postalCode: "78140",
        city: "Vélizy-Villacoublay",
        countryCode: "fr",
        siren: SIREN,
        vatNumber: VAT,
        iban: "FR7630004000031234567890143",
        bic: "BNPAFRPP",
      },
      headers: { origin: BASE },
    });
    const contact = await issuer.api.post("/api/crm/contacts", {
      data: { name: "Émetteur Testé" },
      headers: { origin: BASE },
    });
    expect(contact.ok(), `contact → ${contact.status()} ${await contact.text()}`).toBeTruthy();
    const contactId = (await contact.json()).data.contact.id as string;

    // Identité acheteuse COMPLÈTE via la vraie route gouvernée — sans elle, la garde d'émission
    // refuse le `draft → sent` (buyer_address_missing) et la préparation XML n'existerait pas.
    const identity = await issuer.api.patch(`/api/crm/contacts/identity?id=${contactId}`, {
      data: {
        partyType: "company",
        legalForm: "SARL",
        billingAddress: { line1: "8 rue des Réceptions", postalCode: "69001", city: "Lyon", countryCode: "FR" },
        taxIds: [{ scheme: "EU_VAT", value: VAT }],
        electronicAddress: { scheme: "EM", value: "reception@acheteur.test" },
      },
      headers: { origin: BASE },
    });
    expect(identity.ok(), `identité acheteur → ${identity.status()} ${await identity.text()}`).toBeTruthy();

    const invoice = await issuer.api.post("/api/erp/documents", {
      data: {
        kind: "invoice",
        contactId,
        currency: "EUR",
        issuedOn: "2026-10-31",
        operationNature: "services",
        lines: [
          { description: "Prestation réception", quantityHundredths: 100, unitPriceCents: 2500, taxBps: 2000 },
        ],
      },
      headers: { origin: BASE },
    });
    expect(invoice.ok(), `facture → ${invoice.status()} ${await invoice.text()}`).toBeTruthy();
    const docId = (await invoice.json()).data.document.id as string;

    const sent = await issuer.api.patch(`/api/erp/documents?id=${docId}`, {
      data: { status: "sent" },
      headers: { origin: BASE },
    });
    expect(sent.ok(), `transition sent → ${sent.status()} ${await sent.text()}`).toBeTruthy();

    const xml = await issuer.api.get(`/api/erp/documents/${docId}/factur-x?format=xml`);
    expect(xml.status(), `préparation XML → ${xml.status()} ${await xml.text()}`).toBe(200);
    const cii = await xml.text();
    if (!cii.includes("CrossIndustryInvoice")) throw new Error("le CII émis n'est pas un CrossIndustryInvoice");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p062-reception-"));
    realFile = path.join(dir, "facture-recue.xml");
    fs.writeFileSync(realFile, cii, "utf-8");
    // Variante illisible : le total (BT-112) retiré — le refus doit le NOMMER côté écran.
    brokenFile = path.join(dir, "facture-sans-total.xml");
    fs.writeFileSync(
      brokenFile,
      cii.replace(/<ram:GrandTotalAmount>[\d.]+<\/ram:GrandTotalAmount>/, ""),
      "utf-8",
    );
  });

  test.afterAll(async () => {
    await issuer?.api?.dispose();
    if (issuer?.tenantId) {
      await getDb().delete(kernelTenants).where(eq(kernelTenants.id, issuer.tenantId));
    }
    for (const f of [realFile, brokenFile]) {
      if (f) fs.rmSync(path.dirname(f), { recursive: true, force: true });
    }
  });

  test("R1 : importer le CII réellement émis → ligne 'received' à l'écran, persistance relue en base", async ({ page, context }) => {
    // specs/074 — deux passages de bureau complet (boot initial + reload) :
    // le timeout global de 30 s tuait le test pendant le second boot.
    test.setTimeout(120_000);
    await openReception(page, context, issuer);
    await expect(page.getByText("Rien de reçu pour l'instant.")).toBeVisible({ timeout: 20_000 });

    await page.getByTestId("reception-file").setInputFiles(realFile);
    await expect(page.getByTestId("reception-row")).toHaveCount(1, { timeout: 30_000 });
    // Le bandeau de succès cite le numéro et l'émetteur Lus dans le fichier par le SERVEUR.
    await expect(page.getByText("Reçu :", { exact: false })).toBeVisible();

    // Persistance réelle : recharger l'écran doit rendre toujours la ligne (journal GET, pas un état local).
    // specs/074 — le reload relance TOUT le boot (POST d'intégrité + 15 s
    // de lecture mini) : 30 s ne couvraient pas ce délai sous charge.
    await page.reload();
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 60_000 });
    await page.locator("[data-dock-item='erp']").click();
    await page.getByTestId("erp-module-reception").click();
    await expect(page.getByTestId("reception-row")).toHaveCount(1, { timeout: 20_000 });

    // Relure SQL : UNE ligne, statut `received`, empreinte = sha256 calculé sur le fichier lui-même.
    const fileBytes = fs.readFileSync(realFile);
    const sha = crypto.createHash("sha256").update(fileBytes).digest("hex");
    const rows = await getDb()
      .select()
      .from(erpInboundDocuments)
      .where(eq(erpInboundDocuments.tenantId, issuer.tenantId));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("received");
    expect(rows[0].fileSha256).toBe(sha);
    expect(rows[0].format).toBe("cii");
    expect(rows[0].issuerName).toBe("KELYOS E2E P062 Reception");
    expect(rows[0].totalCents).toBeGreaterThan(0);
  });

  test("R2 : fichier illisible → refus affiché TEL QUEL nommant « total (BT-112) », zéro écriture", async ({ page, context }) => {
    await openReception(page, context, issuer);
    // La ligne de R1 existe déjà : le refus ne doit PAS en ajouter une seconde.
    await expect(page.getByTestId("reception-row")).toHaveCount(1, { timeout: 20_000 });

    await page.getByTestId("reception-file").setInputFiles(brokenFile);
    const alert = businessAlert(page);
    await expect(alert).toBeVisible({ timeout: 30_000 });
    // Libellé serveur non reformulé : il NOMME le manque réparable (FR-011 + refus nommé).
    await expect(alert).toContainText("total (BT-112)");

    const rows = await getDb()
      .select({ id: erpInboundDocuments.id })
      .from(erpInboundDocuments)
      .where(eq(erpInboundDocuments.tenantId, issuer.tenantId));
    expect(rows, "le refus n'a rien écrit").toHaveLength(1);
  });

  test("R3 : mêmes octets importés deux fois → 409 DIT à l'écran, toujours une seule ligne", async ({ page, context }) => {
    // specs/074 — boot + import + verdict 409 serveur : budget test porté
    // (même raison que R1 : le reload/le boot mangent le timeout global).
    test.setTimeout(120_000);
    await openReception(page, context, issuer);
    await expect(page.getByTestId("reception-row")).toHaveCount(1, { timeout: 20_000 });

    await page.getByTestId("reception-file").setInputFiles(realFile);
    const alert = businessAlert(page);
    await expect(alert).toBeVisible({ timeout: 45_000 });
    await expect(alert).toContainText("déjà été reçu");

    const rows = await getDb()
      .select({ id: erpInboundDocuments.id })
      .from(erpInboundDocuments)
      .where(and(eq(erpInboundDocuments.tenantId, issuer.tenantId)));
    expect(rows, "le doublon n'a pas écrit de seconde ligne").toHaveLength(1);
  });
});

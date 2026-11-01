/**
 * Feature 027 (P062 / C-106) — E2E-2 : émission Factur‑X GOUVERNÉE d'une facture enrichie.
 *
 * C'est la preuve de SC-007 telle que la pose le plan : une MÊME facture est REFUSÉE tant que sa
 * partie acheteuse est incomplète, puis ACCEPTÉE dès que l'identité est posée — le refus est un
 * objet typé qui NOMME le manque (`missing`), jamais un `500` muet. Le parcours couvre l'additif
 * EN 16931 : multi-taux (breakdown persisté à l'émission), références document, date de livraison,
 * conditions de paiement, et l'IBAN du vendeur gelé au rôle `payee`.
 *
 * CIBLE RÉELLE : dev server + base réelle, sans interception réseau (même discipline que E2E-1/E3).
 * Le juge est double : la RÉPONSE HTTP (200 + `application/pdf`, ou 422 + `missing`) et le SQL relu
 * (`erp_document_references`, `erp_document_tax_breakdown`, `erp_document_parties`).
 *
 * ✅ EXÉCUTÉ EN LIVE le 31/10 (C-106 / phase 8). Contre le serveur de dev réel (127.0.0.1:3777) +
 * `DATABASE_URL` réel, sans interception réseau : V1/V2/V3 VERTS. SC-007 est donc prouvée des deux
 * bords — refus nommé tant que l'acheteur est incomplet, acceptation dès l'identité posée, et le
 * taux hors pack refusé AU DÉPÔT. Le juge est double : réponse HTTP (200 `application/pdf` / 422
 * `missing`) et SQL relu (`erp_document_references`, `erp_document_tax_breakdown`, parties).
 *
 * ⚠️ RÉGULARISÉ le 01/11 (tranche 0 C-106) : la garde d'émission T015 (achevée dans cette passe)
 * juge DÈS LA TRANSITION `draft → sent` — un acheteur sans adresse est refusé là, en nommant le
 * manque (409), au lieu d'attendre la préparation XML. V1 est adaptée à CE comportement, plus
 * strict que celui du 31/10 : le refus nommé est vérifié au point réel où le produit le pose.
 */
import path from "node:path";
import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { and, desc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import {
  erpDocumentParties,
  erpDocumentReferences,
  erpDocumentTaxBreakdown,
  kernelTenants,
} from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p062-invoice-2026";

// Émetteur complet : CRM (identité acheteur) + ERP (document/émission) + Entreprise (profil vendeur).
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

/** SIREN réel (PEUGEOT SA) : passe Luhn, clé de TVA française `96` — la garde l'accepte. */
const SIREN = "552100554";
const VAT = "FR96552100554";

interface Actor {
  tenantId: string;
  api: APIRequestContext;
}

async function actor(email: string, slug: string, scopes: string[]): Promise<Actor> {
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: slug, label: "Opérateur E2E P062 facture", scopes });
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
  return { tenantId: user.tenantId, api };
}

async function createContact(api: APIRequestContext, name: string): Promise<string> {
  const res = await api.post("/api/crm/contacts", { data: { name }, headers: { origin: BASE } });
  expect(res.ok(), `création contact → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()).data.contact.id as string;
}

/** Écrire l'identité acheteuse COMPLÈTE (adresse de facturation + SIREN + électronique + livraison). */
async function completeBuyerIdentity(api: APIRequestContext, contactId: string): Promise<void> {
  const res = await api.patch(`/api/crm/contacts/identity?id=${contactId}`, {
    data: {
      partyType: "company",
      legalForm: "SA",
      billingAddress: { line1: "5 avenue Client", postalCode: "69001", city: "Lyon", countryCode: "FR" },
      deliveryAddress: { line1: "20 quai Livraison", postalCode: "44000", city: "Nantes", countryCode: "FR" },
      electronicAddress: { scheme: "EM", value: "euid:acheteur@societe.fr" },
      contactName: "M. Le Client",
      taxIds: [{ scheme: "FR_SIREN", value: SIREN }],
    },
    headers: { origin: BASE },
  });
  expect(res.ok(), `identité acheteur → ${res.status()} ${await res.text()}`).toBeTruthy();
}

/** Corps de facture multi-taux + références + livraison + conditions (contrat `erp-input`). */
const invoiceBody = (contactId: string) => ({
  kind: "invoice",
  contactId,
  currency: "EUR",
  issuedOn: "2026-10-30",
  paymentTermDays: 30,
  // Nature déclarée par le vendeur — exigée par la garde d'émission (T015) au `draft → sent`.
  operationNature: "services",
  deliveryDate: "2026-10-20",
  paymentTerms: "Paiement à 30 jours.",
  latePaymentInterestBps: 300,
  references: [{ kind: "order", value: "CMD-2026-555" }],
  lines: [
    { description: "Développement", quantityHundredths: 100, unitPriceCents: 4000, taxBps: 2000, unitCode: "DAY", itemName: "Prestation dev" },
    { description: "Hébergement", quantityHundredths: 12, unitPriceCents: 990, taxBps: 550 },
  ],
});

async function createInvoice(api: APIRequestContext, contactId: string): Promise<string> {
  const res = await api.post("/api/erp/documents", { data: invoiceBody(contactId), headers: { origin: BASE } });
  expect(res.ok(), `création facture → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()).data.document.id as string;
}

async function transitionSent(api: APIRequestContext, id: string): Promise<void> {
  const res = await api.patch(`/api/erp/documents?id=${id}`, { data: { status: "sent" }, headers: { origin: BASE } });
  expect(res.ok(), `transition draft→sent → ${res.status()} ${await res.text()}`).toBeTruthy();
}

test.describe("P062 E2E-2 — ERP · émission Factur-X multi-taux, refusée puis acceptée (SC-007)", () => {
  test.describe.configure({ mode: "serial" });

  let issuer: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    issuer = await actor(`p062-invoice-${stamp}@e2e.test`, `p062-invoice-${stamp}`, FULL_SCOPES);

    // Le vendeur doit être COMPLET, sinon le premier manque nommé serait le vendeur, pas l'acheteur.
    const company = await issuer.api.patch("/api/company", {
      data: {
        legalName: "KELYOS E2E P062",
        legalForm: "SAS",
        addressLine1: "2 rue du Grand Pont",
        postalCode: "78140",
        city: "Vélizy-Villacoublay",
        countryCode: "fr",
        siren: SIREN,
        vatNumber: VAT,
        vatOnDebits: true,
        iban: "FR7630004000031234567890143",
        bic: "BNPAFRPP",
      },
      headers: { origin: BASE },
    });
    expect(company.ok(), `profil vendeur → ${company.status()} ${await company.text()}`).toBeTruthy();
  });

  test.afterAll(async () => {
    await issuer?.api?.dispose();
    if (issuer?.tenantId) {
      await getDb().delete(kernelTenants).where(eq(kernelTenants.id, issuer.tenantId));
    }
  });

  test("V1 : acheteur incomplet → transition draft→sent REFUSÉE (garde T015), manque NOMMÉ, PDF jamais produit", async () => {
    const contactId = await createContact(issuer.api, "Acheteur Incomplet");
    const id = await createInvoice(issuer.api, contactId);

    // La garde d'émission T015 juge À LA TRANSITION : le refus est un objet typé qui NOMME le
    // manque (`buyer_address_missing`), jamais un 500 muet — et le document reste `draft`.
    const sent = await issuer.api.patch(`/api/erp/documents?id=${id}`, {
      data: { status: "sent" },
      headers: { origin: BASE },
    });
    expect(sent.status(), "un acheteur sans adresse bloque l'envoi").toBe(409);
    const body = await sent.json();
    expect(body.ok).toBe(false);
    expect(JSON.stringify(body)).toContain("buyer_address_missing");

    // Le refus au point de non-retour protège aussi l'émission : aucun PDF n'est jamais produit.
    const res = await issuer.api.get(`/api/erp/documents/${id}/factur-x`);
    expect(res.status(), "un document resté draft ne s'émet pas").not.toBe(200);
    if (res.status() === 422) {
      const xml = await res.json();
      expect(JSON.stringify(xml.missing ?? xml)).toContain("buyer");
    }
  });

  test("V2 : acheteur complet → émission ACCEPTÉE (Factur-X PDF), mentions additives relues en base", async () => {
    const contactId = await createContact(issuer.api, "Acheteur Complet");
    await completeBuyerIdentity(issuer.api, contactId);
    const id = await createInvoice(issuer.api, contactId);
    await transitionSent(issuer.api, id);

    // Défaut = le conteneur hybride Factur-X (PDF lisible). Le serveur, pas l'écran, tranche.
    const pdf = await issuer.api.get(`/api/erp/documents/${id}/factur-x`);
    expect(pdf.status(), "un document complet s'émet").toBe(200);
    expect(pdf.headers()["content-type"] ?? "").toContain("application/pdf");

    // Le XML CII seul est aussi disponible (`?format=xml`) — aller-retour relu par le parsing du serveur.
    const xml = await issuer.api.get(`/api/erp/documents/${id}/factur-x?format=xml`);
    expect(xml.status()).toBe(200);
    expect(xml.headers()["content-type"] ?? "").toContain("application/xml");

    // Relure SQL du breakdown persisté À L'ÉMISSION : DEUX groupes de taux (2000 + 550).
    const db = getDb();
    const breakdown = await db
      .select({ taxBps: erpDocumentTaxBreakdown.taxBps })
      .from(erpDocumentTaxBreakdown)
      .where(and(eq(erpDocumentTaxBreakdown.tenantId, issuer.tenantId), eq(erpDocumentTaxBreakdown.documentId, id)));
    const rates = new Set(breakdown.map((b) => b.taxBps));
    expect(rates.has(2000), "taux 20 % persisté").toBeTruthy();
    expect(rates.has(550), "taux 5,5 % persisté (multi-taux)").toBeTruthy();

    // Références document posées (commande BT-17) + acheteur gelé avec son adresse électronique (BT-49).
    const refs = await db
      .select({ kind: erpDocumentReferences.kind, value: erpDocumentReferences.value })
      .from(erpDocumentReferences)
      .where(and(eq(erpDocumentReferences.tenantId, issuer.tenantId), eq(erpDocumentReferences.documentId, id)));
    expect(refs.some((r) => r.kind === "order" && r.value === "CMD-2026-555")).toBeTruthy();

    const buyerParty = await db
      .select({ electronicValue: erpDocumentParties.electronicValue, name: erpDocumentParties.name })
      .from(erpDocumentParties)
      .where(and(eq(erpDocumentParties.tenantId, issuer.tenantId), eq(erpDocumentParties.documentId, id), eq(erpDocumentParties.role, "buyer")))
      .orderBy(desc(erpDocumentParties.frozenAt))
      .limit(1);
    expect(buyerParty[0]?.electronicValue).toBe("euid:acheteur@societe.fr");

    // Le compte du vendeur (IBAN) est gelé au rôle `payee` (BG-17), lu depuis le profil entreprise.
    const payee = await db
      .select({ iban: erpDocumentParties.iban })
      .from(erpDocumentParties)
      .where(and(eq(erpDocumentParties.tenantId, issuer.tenantId), eq(erpDocumentParties.documentId, id), eq(erpDocumentParties.role, "payee")))
      .limit(1);
    expect(payee[0]?.iban).toBe("FR7630004000031234567890143");
  });

  test("V3 : un taux hors pack du vendeur est refusé AU DÉPÔT (fail-closed), avant toute écriture", async () => {
    const contactId = await createContact(issuer.api, "Acheteur Taux");
    await completeBuyerIdentity(issuer.api, contactId);
    // 8,60 % (860) n'existe pas dans le pack FR (`ref_tax_rates`) : la route doit refuser avant création.
    const res = await issuer.api.post("/api/erp/documents", {
      data: {
        ...invoiceBody(contactId),
        lines: [{ description: "Ligne taux farfelu", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 860 }],
      },
      headers: { origin: BASE },
    });
    expect(res.status(), "un taux hors pack est refusé au dépôt").toBe(400);
  });
});

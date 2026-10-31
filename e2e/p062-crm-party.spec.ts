/**
 * Feature 027 (P062 / C-106) — E2E-1 : l'identité ACHETEUSE complète d'un contact CRM.
 *
 * Additif EN 16931 (migration 0025) : le panneau « Identité » d'un contact porte désormais une
 * adresse de LIVRAISON (BG-14), une adresse ÉLECTRONIQUE (BT-34/49) et un CONTACT de partie
 * (BG-5 : BT-41/42/43). Ce parcours prouve que la route gouvernée `/api/crm/contacts/identity`
 * ÉCRIT ces faits et que la base les REÇOIT exactement — le juge est le SQL relu, jamais l'affichage.
 *
 * CIBLE RÉELLE : serveur de développement (Next dev) + base réelle, comme E2E-3
 * (`p062-company-settings.spec.ts`). Aucune interception réseau : une preuve interceptée ne prouve
 * que le mock. Les opérateurs sont provisionnés RÉELS (`provisionRealUser`) avec les portées voulues.
 *
 * ✅ EXÉCUTÉ EN LIVE le 31/10 (C-106 / phase 8). Contre le serveur de dev réel (127.0.0.1:3777) +
 * `DATABASE_URL` réel, sans interception réseau : `playwright test e2e/p062-crm-party.spec.ts` →
 * I1/I2/I3 VERTS. Le juge est le SQL relu (adresse de livraison, paire électronique, contact), pas
 * l'affichage. Complété par une démonstration navigateur humaine (compte réel `test@kelyos.io`) du
 * panneau « Identité acheteuse » — capture à l'appui.
 */
import path from "node:path";
import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { and, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { crmContacts, crmPartyAddresses, kernelTenants } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "p062-party-2026";

const CRM_SCOPES = ["identity:read", "mission:read", "crm:read", "crm:write"];

interface Actor {
  tenantId: string;
  token: string;
  api: APIRequestContext;
}

/** Ouvre une session RÉELLE et garde un context HTTP authentifié pour la durée du test. */
async function actor(email: string, slug: string, scopes: string[]): Promise<Actor> {
  const user = await provisionRealUser({
    email,
    password: PASSWORD,
    tenantSlug: slug,
    label: "Opérateur E2E P062 identité",
    scopes,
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

/** Crée un contact (POST `crm:write`) et rend son identifiant — le contact nu, avant identité. */
async function createContact(api: APIRequestContext, name: string): Promise<string> {
  const res = await api.post("/api/crm/contacts", { data: { name }, headers: { origin: BASE } });
  expect(res.ok(), `création contact → ${res.status()} ${await res.text()}`).toBeTruthy();
  const body = await res.json();
  return body.data.contact.id as string;
}

/** Relit les faits d'identité EN SQL — la base, pas l'affichage, est le juge. */
async function readIdentityFacts(tenantId: string, contactId: string) {
  const db = getDb();
  const [contact] = await db
    .select({
      contactName: crmContacts.contactName,
      contactPhone: crmContacts.contactPhone,
      contactEmail: crmContacts.contactEmail,
      electronicScheme: crmContacts.electronicAddressScheme,
      electronicValue: crmContacts.electronicAddressValue,
    })
    .from(crmContacts)
    .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, contactId)))
    .limit(1);
  const delivery = await db
    .select({ line1: crmPartyAddresses.line1, city: crmPartyAddresses.city, countryCode: crmPartyAddresses.countryCode })
    .from(crmPartyAddresses)
    .where(and(eq(crmPartyAddresses.tenantId, tenantId), eq(crmPartyAddresses.contactId, contactId), eq(crmPartyAddresses.role, "delivery")))
    .orderBy(crmPartyAddresses.createdAt)
    .limit(1);
  return { contact: contact ?? null, delivery: delivery[0] ?? null };
}

test.describe("P062 E2E-1 — CRM · identité acheteuse additive (livraison, électronique, contact)", () => {
  test.describe.configure({ mode: "serial" });

  let seller: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    seller = await actor(`p062-party-${stamp}@e2e.test`, `p062-party-${stamp}`, CRM_SCOPES);
  });

  test.afterAll(async () => {
    await seller?.api?.dispose();
    const db = getDb();
    if (seller?.tenantId) {
      await db.delete(kernelTenants).where(eq(kernelTenants.id, seller.tenantId));
    }
  });

  test("I1 : écrire l'identité additive la pose en base (livraison + paire électronique + contact)", async () => {
    const contactId = await createContact(seller.api, "Acheteur Additif");
    const patch = {
      partyType: "company",
      legalForm: "SARL",
      deliveryAddress: { line1: "20 quai Livraison", postalCode: "44000", city: "Nantes", countryCode: "fr" },
      electronicAddress: { scheme: "EM", value: "euid:acheteur@societe.fr" },
      contactName: "Mme Dupont",
      contactPhone: "0102030405",
      contactEmail: "contact@societe.fr",
    };
    const res = await seller.api.patch(`/api/crm/contacts/identity?id=${contactId}`, {
      data: patch,
      headers: { origin: BASE },
    });
    expect(res.ok(), `PATCH identité → ${res.status()} ${await res.text()}`).toBeTruthy();
    const body = await res.json();
    // La vue relue porte déjà les faits (le serveur est seul juge de la projection).
    expect(body.data.identity.deliveryAddress?.countryCode).toBe("FR");
    expect(body.data.identity.electronicAddress?.scheme).toBe("EM");

    // Et la base porte EXACTEMENT cela, capitales incluses (normalisation serveur).
    const facts = await readIdentityFacts(seller.tenantId, contactId);
    expect(facts.contact?.contactName).toBe("Mme Dupont");
    expect(facts.contact?.contactEmail).toBe("contact@societe.fr");
    expect(facts.contact?.electronicScheme).toBe("EM");
    expect(facts.contact?.electronicValue).toBe("euid:acheteur@societe.fr");
    expect(facts.delivery?.line1).toBe("20 quai Livraison");
    expect(facts.delivery?.countryCode).toBe("FR");
  });

  test("I2 : une paire électronique à moitié vide est refusée à l'entrée, rien n'est écrit", async () => {
    const contactId = await createContact(seller.api, "Acheteur Paire");
    const before = await readIdentityFacts(seller.tenantId, contactId);
    const res = await seller.api.patch(`/api/crm/contacts/identity?id=${contactId}`, {
      data: { electronicAddress: { scheme: "EM", value: "   " } },
      headers: { origin: BASE },
    });
    expect(res.status(), "la paire doit être refusée à la forme").toBe(400);
    const after = await readIdentityFacts(seller.tenantId, contactId);
    expect(after.contact?.electronicScheme).toBe(before.contact?.electronicScheme ?? null);
  });

  test("I3 : sans crm:write, l'écriture d'identité est REFUSÉE — la lecture reste possible", async () => {
    const stamp = Date.now().toString(36);
    const reader = await actor(`p062-party-ro-${stamp}@e2e.test`, `p062-party-ro-${stamp}`, ["identity:read", "mission:read", "crm:read"]);
    try {
      // Le contact testé vit dans le PROPRE tenant du lecteur : on isole ainsi la seule variable en
      // jeu — la PORTÉE. Un contact d'un autre tenant répondrait 404 (isolation) et masquerait le
      // verdict de portée. Le lecteur n'ayant pas `crm:write`, on le pose en base directement.
      const db = getDb();
      const [seeded] = await db
        .insert(crmContacts)
        .values({ tenantId: reader.tenantId, name: "Contact Lecture Seule" })
        .returning({ id: crmContacts.id });
      const contactId = seeded.id;

      // Écrire : `crm:write` manque → la garde de portée refuse AVANT toute écriture.
      const res = await reader.api.patch(`/api/crm/contacts/identity?id=${contactId}`, {
        data: { legalForm: "EURL" },
        headers: { origin: BASE },
      });
      expect(res.status(), "crm:write est exigé à l'écriture").toBeGreaterThanOrEqual(401);

      // Lire : `crm:read` suffit, et le contact est dans le tenant → projection rendue.
      const get = await reader.api.get(`/api/crm/contacts/identity?id=${contactId}`);
      expect(get.ok(), "la lecture crm:read reste accordée").toBeTruthy();
    } finally {
      await reader.api.dispose();
      const db = getDb();
      await db.delete(kernelTenants).where(eq(kernelTenants.id, reader.tenantId));
    }
  });
});

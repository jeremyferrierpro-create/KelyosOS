/**
 * Feature 016 — client navigateur du CRM.
 *
 * Deux propriétés sont figées ici :
 *   1. un refus du serveur LÈVE un code typé (jamais un `null` qui ferait croire à un
 *      CRM vide), et une ligne illisible fait échouer TOUT le lot ;
 *   2. les totaux du pipeline ne sont pas crus sur parole : ils sont recalculés par
 *      `buildPipelineView`, la même fonction pure que côté serveur.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  CrmClientError,
  createCrmContact,
  deleteCrmContact,
  getCrmPipeline,
  listCrmContacts,
  listCrmDeals,
} from "./crmClient";

const CONTACT_ID = "11111111-1111-4111-8111-111111111111";
const DEAL_ID = "22222222-2222-4222-8222-222222222222";

const CONTACT = {
  id: CONTACT_ID,
  projectId: null,
  name: "Jean Martin",
  company: "Acme",
  email: "jean@acme.fr",
  phone: null,
  status: "prospect",
  notes: null,
  createdAt: "2026-10-29T08:00:00.000Z",
  updatedAt: "2026-10-29T08:00:00.000Z",
};

const DEAL = {
  id: DEAL_ID,
  projectId: null,
  contactId: CONTACT_ID,
  contactName: "Jean Martin",
  title: "Refonte",
  amountCents: 100000,
  currency: "EUR",
  stage: "new",
  expectedCloseDate: null,
  notes: null,
  wonAt: null,
  lostAt: null,
  createdAt: "2026-10-29T08:00:00.000Z",
  updatedAt: "2026-10-29T08:00:00.000Z",
};

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "corr" });

function stubFetch(init: { status?: number; body?: unknown; throws?: boolean; rawText?: string }) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (init.throws) throw new TypeError("fetch failed");
    const body = init.rawText ?? JSON.stringify(init.body ?? null);
    return new Response(body, { status: init.status ?? 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lecture des contacts", () => {
  it("décode la liste et construit l'URL avec le filtre d'état", async () => {
    const fetchMock = stubFetch({ body: envelope({ count: 1, limit: 100, truncated: false, contacts: [CONTACT] }) });
    const page = await listCrmContacts(100, "prospect");

    expect(page.items).toHaveLength(1);
    expect(page.truncated).toBe(false);
    expect(page.items[0].email).toBe("jean@acme.fr");
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/crm/contacts?limit=100&status=prospect");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    // Same-origin + cookie HttpOnly : aucun bearer côté client.
    expect(init.credentials).toBe("same-origin");
    expect(init.headers).toBeUndefined();
  });

  it("une ligne sans identifiant fait échouer TOUT le lot", async () => {
    stubFetch({ body: envelope({ count: 2, contacts: [CONTACT, { name: "orphelin" }] }) });
    await expect(listCrmContacts()).rejects.toBeInstanceOf(CrmClientError);
  });

  it("le serveur qui dit le tronçonnage est cru ; server absent = critère le plus sûr", async () => {
    stubFetch({ body: envelope({ count: 100, limit: 100, truncated: true, contacts: [CONTACT] }) });
    expect((await listCrmContacts(100)).truncated).toBe(true);

    stubFetch({ body: envelope({ count: 2, contacts: [CONTACT, { ...CONTACT, id: DEAL_ID }] }) });
    expect((await listCrmContacts(2)).truncated).toBe(true);

    stubFetch({ body: envelope({ count: 1, contacts: [CONTACT] }) });
    expect((await listCrmContacts(50)).truncated).toBe(false);
  });

  it("401 → code unauthorized, corrélation conservée", async () => {
    stubFetch({
      status: 401,
      body: { ok: false, error: { code: "unauthorized", message: "Authentification requise." }, correlationId: "c-1" },
    });
    const err = await listCrmContacts().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CrmClientError);
    const e = err as CrmClientError;
    expect(e.code).toBe("unauthorized");
    expect(e.status).toBe(401);
    expect(e.correlationId).toBe("c-1");
  });

  it("corps non-JSON → invalid_response (on ne devine pas « aucun contact »)", async () => {
    stubFetch({ status: 200, rawText: "<html>proxy</html>" });
    const err = await listCrmContacts().catch((e: unknown) => e);
    expect((err as CrmClientError).code).toBe("invalid_response");
  });

  it("réseau injoignable → network", async () => {
    stubFetch({ throws: true });
    const err = await listCrmContacts().catch((e: unknown) => e);
    expect((err as CrmClientError).code).toBe("network");
    expect((err as CrmClientError).status).toBe(0);
  });
});

describe("écriture", () => {
  it("crée un contact et rend la ligne décodée", async () => {
    stubFetch({ body: envelope({ contact: CONTACT }) });
    const contact = await createCrmContact({ name: "Jean Martin", email: "jean@acme.fr" });
    expect(contact.id).toBe(CONTACT_ID);
  });

  it("suppression refusée (409) → lève avec le compte d'affaires en détail", async () => {
    stubFetch({
      status: 409,
      body: {
        ok: false,
        error: {
          code: "conflict",
          message: "Ce contact porte 2 affaires : archivez-le, ou supprimez d'abord ses affaires.",
          details: { reason: "has_deals", dealCount: 2 },
        },
      },
    });
    const err = await deleteCrmContact(CONTACT_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CrmClientError);
    const e = err as CrmClientError;
    expect(e.status).toBe(409);
    expect(e.message).toContain("2 affaires");
    expect((e.details as { dealCount: number }).dealCount).toBe(2);
  });
});

describe("affaires", () => {
  it("décode les affaires avec le nom du contact joint", async () => {
    stubFetch({ body: envelope({ count: 1, deals: [DEAL] }) });
    const deals = await listCrmDeals(100, "new");
    expect(deals.items[0].contactName).toBe("Jean Martin");
    expect(deals.items[0].amountCents).toBe(100000);
  });

  it("une étape inconnue est ramenée à « new » plutôt que rejetée", async () => {
    stubFetch({ body: envelope({ count: 1, deals: [{ ...DEAL, stage: "etape-fantome" }] }) });
    const deals = await listCrmDeals();
    expect(deals.items[0].stage).toBe("new");
  });
});

describe("pipeline", () => {
  const serverPayload = {
    ok: true,
    data: {
      pipeline: {
        columns: [
          {
            stage: "new",
            label: "Nouveau",
            probability: 10,
            deals: [DEAL],
            // Totaux volontairement FAUX côté serveur : ils ne doivent pas être affichés.
            totalCents: 999999,
            weightedCents: 999999,
          },
          { stage: "qualified", label: "Qualifié", probability: 25, deals: [], totalCents: 0, weightedCents: 0 },
          { stage: "proposal", label: "Proposition", probability: 50, deals: [], totalCents: 0, weightedCents: 0 },
          { stage: "negotiation", label: "Négociation", probability: 75, deals: [], totalCents: 0, weightedCents: 0 },
        ],
        outcomes: [
          {
            stage: "won",
            label: "Gagnée",
            deals: [{ ...DEAL, id: "33333333-3333-4333-8333-333333333333", stage: "won", amountCents: 200000 }],
            totalCents: 1,
          },
          { stage: "lost", label: "Perdue", deals: [], totalCents: 0 },
        ],
      },
    },
  };

  it("recalcule les totaux au lieu de croire ceux du serveur", async () => {
    stubFetch({ body: serverPayload });
    const view = await getCrmPipeline();
    expect(view.openCount).toBe(1);
    expect(view.openTotalCents).toBe(100000);
    expect(view.weightedTotalCents).toBe(10000);
    expect(view.wonCount).toBe(1);
    expect(view.wonTotalCents).toBe(200000);
  });

  it("colonnes absentes → invalid_response", async () => {
    stubFetch({ body: envelope({ pipeline: { columns: "pas-un-tableau" } }) });
    const err = await getCrmPipeline().catch((e: unknown) => e);
    expect((err as CrmClientError).code).toBe("invalid_response");
  });
});

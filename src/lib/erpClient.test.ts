/**
 * Feature 018 — GARDE de pagination du client ERP (FR-015), dans la continuité exacte du
 * garde CRM (`crmClient.pagination.test.ts`).
 *
 * Le défaut mesuré sur le CRM — un client demandant `200` à une route bornée à `100`,
 * répondant `400`, et l'écran ne chargeant plus — est un défaut de CHAÎNE, pas de fichier :
 * ni les tests de route ni la preuve live ne pouvaient le voir. Ce fichier rougit donc AVANT
 * qu'un `ERP_FETCH_LIMIT` relevé au-dessus de la borne des routes ne casse l'écran Facturation.
 *
 * DEUXIÈME GARDE, propre à l'ERP : `mustParse` ne laisse passer AUCUNE clé monétaire venue du
 * client. Ce n'est pas une promesse du serveur seul — c'est la FORME de la charge utile émise
 * par le client qui est testée ici : `number`, `totalCents`, `status` et `tenantId` n'y entrent
 * pas, parce que le type du client ne les accepte pas et que l'appel ne les fabrique pas.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { PAGINATION_MAX_LIMIT, PaginationSchema } from "@/lib/kernel/contracts";
import {
  ERP_FETCH_LIMIT,
  getFinance,
  listDocuments,
  listPayments,
  createDocument,
  addPayment,
  ErpClientError,
} from "./erpClient";

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "corr-1" });

function stubFetch(payload: unknown = envelope({ documents: [], payments: [], count: 0 })) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

function urlOf(fn: ReturnType<typeof stubFetch>, index = 0): URL {
  return new URL(String(fn.mock.calls[index][0]), "http://localhost");
}

function limitOf(fn: ReturnType<typeof stubFetch>, index = 0): number {
  const raw = urlOf(fn, index).searchParams.get("limit");
  expect(raw, "toute lecture envoie une limite").not.toBeNull();
  return Number(raw);
}

function bodyOf(fn: ReturnType<typeof stubFetch>, index = 0): Record<string, unknown> {
  const init = fn.mock.calls[index][1] as RequestInit | undefined;
  expect(init?.body, "une écriture envoie un corps").toBeTruthy();
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe("bornes client et route", () => {
  it("la borne demandée par erpClient ne dépasse jamais la borne des routes", () => {
    expect(ERP_FETCH_LIMIT).toBeLessThanOrEqual(PAGINATION_MAX_LIMIT);
  });

  it("la borne du client passe le schéma de la route, et la valeur au-dessus est refusée", () => {
    expect(PaginationSchema.safeParse({ limit: ERP_FETCH_LIMIT }).success).toBe(true);
    expect(PaginationSchema.safeParse({ limit: PAGINATION_MAX_LIMIT + 1 }).success).toBe(false);
  });
});

describe("aucune lecture d'erpClient ne peut sortir de la borne", () => {
  it("une demande déraisonnable est ramenée dans la borne, pas envoyée telle quelle", async () => {
    for (const asked of [5000, -1, 0, Number.NaN, 1.9, Number.POSITIVE_INFINITY]) {
      const a = stubFetch();
      await listDocuments(asked);
      expect(
        PaginationSchema.safeParse({ limit: limitOf(a) }).success,
        `documents : demandé ${asked} → envoyé ${limitOf(a)}`,
      ).toBe(true);

      const b = stubFetch();
      await listPayments(asked);
      expect(PaginationSchema.safeParse({ limit: limitOf(b) }).success).toBe(true);

      const c = stubFetch(envelope({ asOf: "2026-01-01", currencies: [], coveredDocuments: 0, truncated: false, period: {}, filteredOut: 0 }));
      await getFinance(asked);
      expect(PaginationSchema.safeParse({ limit: limitOf(c) }).success).toBe(true);
    }
  });

  it("la limite par défaut est la borne du client (pas un nombre magique par fonction)", async () => {
    const a = stubFetch();
    await listDocuments();
    expect(limitOf(a)).toBe(ERP_FETCH_LIMIT);

    const b = stubFetch();
    await listPayments();
    expect(limitOf(b)).toBe(ERP_FETCH_LIMIT);
  });

  it("les filtres voyagent dans l'URL, jamais dans le tenant", async () => {
    const fn = stubFetch();
    await listDocuments(20, { kind: "invoice", status: "sent", contactId: "c1" });
    const url = urlOf(fn);
    expect(limitOf(fn)).toBe(20);
    expect(url.searchParams.get("kind")).toBe("invoice");
    expect(url.searchParams.get("status")).toBe("sent");
    expect(url.searchParams.get("contactId")).toBe("c1");
    expect(url.searchParams.get("tenantId")).toBeNull();
  });

  // Feature 023 (P058) — les documents d'un espace se demandent au serveur (D3). Un filtre
  // local sur une liste tronquée afficherait un total faux comme s'il était exhaustif.
  it("projectId voyage dans l'URL et ne remplace aucun autre filtre", async () => {
    const fn = stubFetch();
    await listDocuments(20, { projectId: "33333333-3333-4333-8333-333333333333", status: "draft" });
    const url = urlOf(fn);
    expect(url.searchParams.get("projectId")).toBe("33333333-3333-4333-8333-333333333333");
    expect(url.searchParams.get("status")).toBe("draft");
    expect(url.searchParams.get("tenantId")).toBeNull();
  });
});

describe("le client n'émet jamais ce qui appartient au serveur", () => {
  it("création : ni numéro, ni totaux, ni statut, ni tenant dans la charge utile", async () => {
    const fn = stubFetch(envelope({ document: { id: "d1", kind: "quote", number: "DE-2026-0001", status: "draft", currency: "EUR", contactId: "c1", contactName: "X", paymentTermDays: 30, subtotalCents: 1800, taxCents: 99, totalCents: 1899, lineCount: 1, paidCents: 0, issuedOn: "2026-01-31", dueOn: "2026-03-02", createdAt: "", updatedAt: "" } }));

    await createDocument({
      kind: "quote",
      contactId: "c1",
      lines: [{ description: "Prestation", quantityHundredths: 150, unitPriceCents: 1200, taxBps: 550 }],
    });

    const body = bodyOf(fn);
    for (const forbidden of ["tenantId", "number", "subtotalCents", "taxCents", "totalCents", "status"]) {
      expect(body).not.toHaveProperty(forbidden);
    }
    expect(body.kind).toBe("quote");
  });

  it("règlement : le client envoie un MONTANT, jamais un solde", async () => {
    const fn = stubFetch(envelope({ payment: { id: "p1", documentId: "d1", amountCents: 5000, method: "transfer", paidOn: "2026-02-01", createdAt: "" } }));
    await addPayment({ documentId: "d1", amountCents: 5000, method: "transfer" });
    const body = bodyOf(fn);
    expect(body.amountCents).toBe(5000);
    expect(body).not.toHaveProperty("paidCents");
    expect(body).not.toHaveProperty("remainingCents");
    expect(body).not.toHaveProperty("totalCents");
  });
});

describe("un refus reste un refus", () => {
  it("le message et le code du serveur sont conservés tels quels, avec le correlationId", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: false, error: { code: "conflict", message: "Ce numéro est déjà pris dans cet espace.", details: { reason: "over_capacity", allowedCents: 13000 } }, correlationId: "corr-9" }), { status: 409, headers: { "content-type": "application/json" } }),
      ),
    );

    const err = await listDocuments().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErpClientError);
    const client = err as ErpClientError;
    expect(client.code).toBe("conflict");
    expect(client.status).toBe(409);
    expect(client.message).toBe("Ce numéro est déjà pris dans cet espace.");
    expect(client.correlationId).toBe("corr-9");
    expect((client.details as { allowedCents: number }).allowedCents).toBe(13000);
  });

  it("un corps non JSON n'est jamais lu comme « facturation vide »", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>proxy</html>", { status: 200 })));
    const err = await listDocuments().catch((e: unknown) => e);
    expect((err as ErpClientError).code).toBe("invalid_response");
  });

  it("une monnaie qui n'est pas un entier sûr fait refuser la lecture, pas arrondir", async () => {
    stubFetch(
      envelope({
        documents: [{ id: "d1", kind: "quote", number: "DE-2026-0001", status: "draft", currency: "EUR", contactId: "c1", contactName: "X", paymentTermDays: 30, subtotalCents: 1800.5, taxCents: 99, totalCents: 1899, lineCount: 1, paidCents: 0, issuedOn: "2026-01-31", dueOn: null, createdAt: "", updatedAt: "" }],
        count: 1,
        limit: 100,
        truncated: false,
      }),
    );
    const err = await listDocuments().catch((e: unknown) => e);
    expect((err as ErpClientError).message).toMatch(/subtotalCents/);
  });
});

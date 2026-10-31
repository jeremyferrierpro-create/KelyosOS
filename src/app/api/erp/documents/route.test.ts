/**
 * Feature 018 — contrat HTTP de la route RÉELLE `/api/erp/documents`.
 *
 * Ce que ces tests figent, dans l'ordre où la route l'applique :
 *   - sans session → 401 ; entorse d'origine sur une écriture → 403 **avant** résolution ;
 *   - portée `erp:read`/`erp:write` manquante → 403, dépôt jamais appelé ;
 *   - le TENANT et l'AUTEUR viennent de la session : un `tenantId` client n'atteint pas le dépôt ;
 *   - FR-004 : un client qui enverrait `number`, `totalCents` ou `status` ne voit **aucune** de
 *     ces clés arriver dans l'écriture (elles n'existent pas dans le contrat) ;
 *   - un refus du dépôt (transition, document non modifiable, garde qui n'a rien écrit) est
 *     rendu **409 avec le motif du dépôt tel quel**, et jamais comme un succès.
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` et `deriveDocumentState`
 * restent RÉELS — l'état dérivé est une fonction pure du domaine, pas une dépendance.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  createDocument,
  deleteDocument,
  getDocument,
  listDocumentLines,
  listDocuments,
  sellerTaxRatesBps,
  updateDocument,
} from "@/lib/erp/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";
import type { DocumentRow } from "@/lib/erp/repository";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
// `deriveDocumentState` reste RÉELLE : c'est la fonction pure qui dérive règlement et retard.
vi.mock("@/lib/erp/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    getDocument: vi.fn(),
    listDocuments: vi.fn(),
    listDocumentLines: vi.fn(),
    createDocument: vi.fn(),
    updateDocument: vi.fn(),
    deleteDocument: vi.fn(),
    sellerTaxRatesBps: vi.fn(),
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const getMock = vi.mocked(getDocument);
const listMock = vi.mocked(listDocuments);
const linesMock = vi.mocked(listDocumentLines);
const createMock = vi.mocked(createDocument);
const updateMock = vi.mocked(updateDocument);
const deleteMock = vi.mocked(deleteDocument);
const ratesMock = vi.mocked(sellerTaxRatesBps);

const TENANT = "tA";
const DOC_ID = "11111111-1111-4111-8111-111111111111";
const CONTACT_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Document tel que le dépôt le rend : totaux RECALCULÉS, aucun état de règlement stocké. */
function documentRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: DOC_ID,
    kind: "quote",
    number: "DE-2026-0001",
    status: "draft",
    currency: "EUR",
    contactId: CONTACT_ID,
    contactName: "Jean Martin",
    projectId: null,
    sourceQuoteId: null,
    issuedOn: "2026-01-31",
    dueOn: "2026-03-02",
    paymentTermDays: 30,
    subtotalCents: 1800,
    taxCents: 99,
    totalCents: 1899,
    lineCount: 1,
    paidCents: 0,
    notes: null,
    createdAt: "2026-01-31T10:00:00.000Z",
    updatedAt: "2026-01-31T10:00:00.000Z",
    ...overrides,
  };
}

const VALID_BODY = {
  kind: "quote",
  contactId: CONTACT_ID,
  lines: [{ description: "Prestation", quantityHundredths: 150, unitPriceCents: 1200, taxBps: 550 }],
};

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/erp/documents${search}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  getMock.mockReset();
  listMock.mockReset();
  linesMock.mockReset();
  createMock.mockReset();
  updateMock.mockReset();
  deleteMock.mockReset();
  ratesMock.mockReset();
  // Pack hexagonal par défaut : le contrat juge la forme, la ROUTE juge l'appartenance. Les taux
  // français historiquement utilisés (0/5,5/10/20 %) passent ; 8,6 % ne figure dans aucun pack.
  ratesMock.mockResolvedValue([0, 550, 1000, 2000]);
});

describe("GET /api/erp/documents", () => {
  it("sans session → 401, dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("erp:write seul ne donne pas le droit de lire → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de la session, pagination dite, état DÉRIVÉ sur chaque ligne", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([documentRow({ kind: "invoice", status: "sent", dueOn: "2000-01-01" })]);

    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.count).toBe(1);
    expect(json.data.limit).toBe(50);
    expect(json.data.truncated).toBe(false);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);

    // FR-007 : ni `settlement` ni `overdue` ne sortent d'une colonne — ils sont calculés ici.
    // Une facture émise, rien d'encaissé, échéance passée : impayée ET en retard, sans cron.
    const state = json.data.documents[0].state;
    expect(state.settlement).toBe("unpaid");
    expect(state.overdue).toBe(true);
    expect(state.outstandingCents).toBe(1899);
    expect(state.editable).toBe(false);
    expect(state.overdueDays).toBeGreaterThan(0);
    expect(typeof state.asOf).toBe("string");
  });

  it("filtres kind/status/contactId transmis ; tenantId client ignoré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET", `?kind=invoice&status=sent&contactId=${CONTACT_ID}&tenantId=t-etranger`));
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][2]).toEqual({ kind: "invoice", status: "sent", contactId: CONTACT_ID });
  });

  it("kind inconnu → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await GET(req("GET", "?kind=order"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  // Feature 023 (P058) — le filtre d'espace est ADDITIF : il s'ajoute aux filtres existants
  // et ne remplace jamais le bornage tenant (premier argument du dépôt).
  it("projectId est transmis au dépôt, combiné aux autres filtres", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET", `?kind=quote&projectId=${PROJECT_ID}`));
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][2]).toEqual({ kind: "quote", projectId: PROJECT_ID });
  });

  it("projectId qui n'est pas un UUID → 400, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await GET(req("GET", "?projectId=mon-espace"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("statut inconnu → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await GET(req("GET", "?status=paid"));
    expect(res.status).toBe(400);
  });

  it("limit hors borne → 400 (la borne est celle de PaginationSchema)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await GET(req("GET", "?limit=999"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("?id non UUID → 400, aucune lecture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await GET(req("GET", "?id=pas-un-uuid"));
    expect(res.status).toBe(400);
    expect(getMock).not.toHaveBeenCalled();
  });

  it("document absent OU d'un autre tenant → 404, même réponse", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    getMock.mockResolvedValue(null);
    const res = await GET(req("GET", `?id=${DOC_ID}`));
    expect(res.status).toBe(404);
    expect(getMock.mock.calls[0][0]).toBe(TENANT);
    expect(linesMock).not.toHaveBeenCalled();
  });

  it("détail nominal : document, lignes, et état dérivé à la date du jour", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    getMock.mockResolvedValue(documentRow());
    linesMock.mockResolvedValue([
      { id: "l1", position: 1, description: "Prestation", quantityHundredths: 150, unitPriceCents: 1200, taxBps: 550, lineTotalCents: 1800, unitCode: null, itemName: null, sellerItemId: null, buyerItemId: null, gtin: null, originCountryCode: null },
    ]);

    const res = await GET(req("GET", `?id=${DOC_ID}`));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.lines[0].lineTotalCents).toBe(1800);
    expect(json.data.state.editable).toBe(true);
    expect(json.data.state.settlement).toBe("none");
  });
});

describe("POST /api/erp/documents", () => {
  it("cross-site → 403 AVANT toute résolution d'identité", async () => {
    const res = await POST(req("POST", "", VALID_BODY, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("sans erp:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await POST(req("POST", "", VALID_BODY));
    expect(res.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("nominal : le client ne peut transmettre NI numéro, NI totaux, NI tenant, NI statut", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead, SCOPE.erpWrite]));
    createMock.mockResolvedValue({ ok: true, document: documentRow() });

    const res = await POST(
      req("POST", "", {
        ...VALID_BODY,
        tenantId: "t-etranger",
        number: "DE-2026-9999",
        subtotalCents: 1,
        taxCents: 1,
        totalCents: 1,
        status: "accepted",
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.document.number).toBe("DE-2026-0001");

    const [tenantArg, draft, authorArg] = createMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(authorArg).toBe("pA");
    for (const forbidden of ["tenantId", "number", "subtotalCents", "taxCents", "totalCents", "status"]) {
      expect(draft).not.toHaveProperty(forbidden);
    }
    // Les défauts pris par le serveur, pas par le client.
    expect(draft.currency).toBe("EUR");
    expect(draft.paymentTermDays).toBe(30);
    expect(draft.sourceQuoteId).toBeNull();
  });

  it("corps non JSON → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(
      new NextRequest("http://localhost/api/erp/documents", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: "{" }),
    );
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("TVA hors liste autorisée → 400 (on n'invente pas un taux)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(req("POST", "", { ...VALID_BODY, lines: [{ ...VALID_BODY.lines[0], taxBps: 860 }] }));
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("quantité flottante → 400 (elle n'entre qu'en centièmes entiers)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(req("POST", "", { ...VALID_BODY, lines: [{ ...VALID_BODY.lines[0], quantityHundredths: 1.5 }] }));
    expect(res.status).toBe(400);
  });

  it("contact manquant → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(req("POST", "", { kind: "quote", lines: VALID_BODY.lines }));
    expect(res.status).toBe(400);
  });

  it("refus du dépôt (numéro pris) → 409 avec SON message", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    createMock.mockResolvedValue({ ok: false, error: KernelError.conflict("Ce numéro est déjà pris dans cet espace.") });

    const res = await POST(req("POST", "", VALID_BODY));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("conflict");
    expect(json.error.message).toBe("Ce numéro est déjà pris dans cet espace.");
  });

  it("cible hors tenant (contact introuvable) → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    createMock.mockResolvedValue({ ok: false, error: KernelError.notFound("Contact introuvable.") });
    const res = await POST(req("POST", "", VALID_BODY));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/erp/documents", () => {
  it("sans id → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await PATCH(req("PATCH", "", { notes: "x" }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("corps vide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await PATCH(req("PATCH", `?id=${DOC_ID}`, {}));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("nominal : transition rendue avec son état dérivé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    updateMock.mockResolvedValue({ ok: true, document: documentRow({ status: "sent" }) });

    const res = await PATCH(req("PATCH", `?id=${DOC_ID}`, { status: "sent" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.document.status).toBe("sent");
    expect(updateMock.mock.calls[0][0]).toBe(TENANT);
    expect(updateMock.mock.calls[0][1]).toBe(DOC_ID);
  });

  it("transition interdite → 409, motif du dépôt tel quel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    updateMock.mockResolvedValue({ ok: false, reason: "illegal_transition", message: "Transition interdite : « Brouillon » → « Accepté » pour un devis." });

    const res = await PATCH(req("PATCH", `?id=${DOC_ID}`, { status: "accepted" }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toContain("Transition interdite");
    expect(json.error.details.reason).toBe("illegal_transition");
  });

  it("document envoyé qui se réécrit → 409 (`not_editable`)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    updateMock.mockResolvedValue({ ok: false, reason: "not_editable", message: "Un document « sent » ne se réécrit plus : ses lignes ont été envoyées." });

    const res = await PATCH(req("PATCH", `?id=${DOC_ID}`, { lines: VALID_BODY.lines }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.reason).toBe("not_editable");
  });

  it("document absent → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    updateMock.mockResolvedValue({ ok: false, reason: "not_found" });
    const res = await PATCH(req("PATCH", `?id=${DOC_ID}`, { notes: "x" }));
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/erp/documents", () => {
  it("nominal → {deleted}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue({ deleted: true });
    const res = await DELETE(req("DELETE", `?id=${DOC_ID}`));
    expect(res.status).toBe(200);
    expect((await res.json()).data.deleted).toBe(DOC_ID);
  });

  it("pièce déjà encaissée → 409 avec le compte réel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "has_payments", paymentCount: 3 });

    const res = await DELETE(req("DELETE", `?id=${DOC_ID}`));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toContain("3 règlements");
    expect(json.error.details.paymentCount).toBe(3);
  });

  it("document absent → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "not_found" });
    const res = await DELETE(req("DELETE", `?id=${DOC_ID}`));
    expect(res.status).toBe(404);
  });
});

/**
 * Feature 018 — contrat HTTP de `/api/erp/payments` : un règlement est une ÉCRITURE, et le
 * plafond se juge en base, jamais ici.
 *
 * Le test qui compte : `over_capacity` rend **409 avec la place réellement restante**. Si la
 * route recalculait elle-même cette place, elle afficherait un chiffre que la base n'a pas
 * vu — et c'est précisément le défaut (lire, puis écrire) que la garde d'instruction ferme.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { addPayment, deletePayment, listPayments } from "@/lib/erp/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";
import type { PaymentRow } from "@/lib/erp/repository";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/erp/repository", () => ({
  addPayment: vi.fn(),
  deletePayment: vi.fn(),
  listPayments: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const addMock = vi.mocked(addPayment);
const deleteMock = vi.mocked(deletePayment);
const listMock = vi.mocked(listPayments);

const TENANT = "tA";
const INVOICE_ID = "55555555-5555-4555-8555-555555555555";
const PAYMENT_ID = "66666666-6666-4666-8666-666666666666";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

const payment: PaymentRow = {
  id: PAYMENT_ID,
  documentId: INVOICE_ID,
  amountCents: 13000,
  method: "transfer",
  reference: "VIR-001",
  paidOn: "2026-02-10",
  createdAt: "2026-02-10T09:00:00.000Z",
};

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/erp/payments${search}`, {
    method,
    headers: { host: "localhost", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  addMock.mockReset();
  deleteMock.mockReset();
  listMock.mockReset();
});

describe("GET /api/erp/payments", () => {
  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("erp:write seul ne suffit pas à lire → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await GET(req("GET"))).status).toBe(403);
  });

  it("nominal : tenant de la session, liste bornée et DITE", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([payment]);
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.count).toBe(1);
    expect(json.data.limit).toBe(50);
    expect(json.data.truncated).toBe(false);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][2]).toBeUndefined();
  });

  it("filtre ?documentId transmis ; non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([]);
    expect((await GET(req("GET", `?documentId=${INVOICE_ID}`))).status).toBe(200);
    expect(listMock.mock.calls[0][2]).toBe(INVOICE_ID);

    expect((await GET(req("GET", "?documentId=pas-un-uuid"))).status).toBe(400);
  });

  it("limit hors borne → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await GET(req("GET", "?limit=0"))).status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/erp/payments", () => {
  it("cross-site → 403 avant résolution d'identité", async () => {
    const res = await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 100 }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("sans erp:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 100 }))).status).toBe(403);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant et auteur de la session, aucun total client dans l'écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead, SCOPE.erpWrite]));
    addMock.mockResolvedValue({ ok: true, payment });

    const res = await POST(
      req("POST", "", { documentId: INVOICE_ID, amountCents: 13000, method: "transfer", reference: "VIR-001", paidOn: "2026-02-10", tenantId: "t-etranger" }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.payment.amountCents).toBe(13000);

    const [tenantArg, inputArg, authorArg] = addMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(authorArg).toBe("pA");
    expect(inputArg).not.toHaveProperty("tenantId");
    // Le contrat n'accepte aucun champ de solde : `paidCents`, `remainingCents` n'existent pas.
    expect(inputArg).not.toHaveProperty("paidCents");
    expect(inputArg).not.toHaveProperty("remainingCents");
  });

  it("montant nul ou négatif → 400 (« payé 0 » n'est pas une écriture)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 0 }))).status).toBe(400);
    expect((await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: -500 }))).status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("mode de règlement hors liste fermée → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 100, method: "bitcoin" }));
    expect(res.status).toBe(400);
  });

  it("documentId absent → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await POST(req("POST", "", { amountCents: 100 }))).status).toBe(400);
  });

  it("dépassement du total → 409 avec la place RÉELLEMENT restante", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    addMock.mockResolvedValue({
      ok: false,
      reason: "over_capacity",
      message: "Ce règlement dépasserait le total de la facture. Il reste 13000 centimes à encaisser.",
      allowedCents: 13000,
    });

    const res = await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 999999 }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.allowedCents).toBe(13000);
    expect(json.error.message).toContain("13000");
  });

  it("facture non encaissable (brouillon, devis) → 409, motif du dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    addMock.mockResolvedValue({ ok: false, reason: "not_encaissable", message: "Un règlement ne se pose que sur une facture émise." });

    const res = await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 100 }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.reason).toBe("not_encaissable");
  });

  it("facture hors tenant → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    addMock.mockResolvedValue({ ok: false, reason: "not_found" });
    expect((await POST(req("POST", "", { documentId: INVOICE_ID, amountCents: 100 }))).status).toBe(404);
  });
});

describe("DELETE /api/erp/payments", () => {
  it("sans id → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await DELETE(req("DELETE"))).status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("nominal → {deleted}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue(true);
    const res = await DELETE(req("DELETE", `?id=${PAYMENT_ID}`));
    expect(res.status).toBe(200);
    expect((await res.json()).data.deleted).toBe(PAYMENT_ID);
    expect(deleteMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("règlement absent → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue(false);
    expect((await DELETE(req("DELETE", `?id=${PAYMENT_ID}`))).status).toBe(404);
  });
});

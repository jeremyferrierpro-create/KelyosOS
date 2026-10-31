/**
 * Feature 018 — contrat HTTP de `/api/erp/documents/convert` : POST SEUL, et conversion
 * qui ne re-saisit rien.
 *
 * Ce que le contrat interdit : convertir autre chose qu'un devis (pas de `kind` dans le
 * corps), fixer le numéro ou les totaux de la facture (ils viennent de la séquence et du
 * recalcul), et surtout laisser croire qu'un devis déjà converti produit une seconde
 * facture — le 409 rend l'identifiant de la facture EXISTANTE.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import * as routeModule from "./route";
import { POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { convertQuote } from "@/lib/erp/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";
import type { DocumentRow } from "@/lib/erp/repository";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/erp/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, convertQuote: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const convertMock = vi.mocked(convertQuote);

const TENANT = "tA";
const QUOTE_ID = "33333333-3333-4333-8333-333333333333";
const INVOICE_ID = "44444444-4444-4444-8444-444444444444";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

const invoice: DocumentRow = {
  id: INVOICE_ID,
  kind: "invoice",
  number: "FA-2026-0001",
  status: "draft",
  currency: "EUR",
  contactId: "22222222-2222-4222-8222-222222222222",
  contactName: "Jean Martin",
  projectId: null,
  sourceQuoteId: QUOTE_ID,
  issuedOn: "2026-02-01",
  dueOn: "2026-03-03",
  paymentTermDays: 30,
  subtotalCents: 1800,
  taxCents: 99,
  totalCents: 1899,
  lineCount: 1,
  paidCents: 0,
  notes: null,
  createdAt: "2026-02-01T09:00:00.000Z",
  updatedAt: "2026-02-01T09:00:00.000Z",
};

function req(body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/erp/documents/convert", {
    method: "POST",
    headers: { host: "localhost", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  convertMock.mockReset();
});

it("la conversion n'expose QUE POST (ni lecture, ni modification, ni annulation par cette voie)", () => {
  const exported = Object.keys(routeModule);
  expect(exported).toContain("POST");
  for (const verb of ["GET", "PUT", "PATCH", "DELETE"]) expect(exported).not.toContain(verb);
});

describe("POST /api/erp/documents/convert", () => {
  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await POST(req({ quoteId: QUOTE_ID }));
    expect(res.status).toBe(401);
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("cross-site → 403 AVANT résolution d'identité", async () => {
    const res = await POST(req({ quoteId: QUOTE_ID }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("sans erp:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await POST(req({ quoteId: QUOTE_ID }));
    expect(res.status).toBe(403);
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("nominal : le tenant et l'auteur viennent de la session, le devis se nomme seul", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    convertMock.mockResolvedValue({ ok: true, document: invoice });

    const res = await POST(req({ quoteId: QUOTE_ID, tenantId: "t-etranger", number: "FA-2026-9999" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.document.kind).toBe("invoice");
    expect(json.data.document.sourceQuoteId).toBe(QUOTE_ID);

    const [tenantArg, quoteArg, inputArg, authorArg] = convertMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(quoteArg).toBe(QUOTE_ID);
    expect(authorArg).toBe("pA");
    expect(inputArg).not.toHaveProperty("tenantId");
    expect(inputArg).not.toHaveProperty("number");
    // Aucune re-saisie : la conversion ne propose que la date et le délai.
    expect(Object.keys(inputArg)).toEqual(["issuedOn", "paymentTermDays"]);
  });

  it("quoteId absent ou non UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await POST(req({}))).status).toBe(400);
    expect((await POST(req({ quoteId: "pas-un-uuid" }))).status).toBe(400);
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("devis non accepté → 409 avec le motif du dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    convertMock.mockResolvedValue({ ok: false, reason: "illegal", message: "Un devis doit être « Accepté » pour être converti (statut actuel : « Brouillon »)." });

    const res = await POST(req({ quoteId: QUOTE_ID }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toContain("Accepté");
    expect(json.error.details.reason).toBe("illegal_conversion");
  });

  it("devis déjà converti → 409 portant l'identifiant de la facture existante", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    convertMock.mockResolvedValue({ ok: false, reason: "already_converted", invoiceId: INVOICE_ID });

    const res = await POST(req({ quoteId: QUOTE_ID }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.invoiceId).toBe(INVOICE_ID);
  });

  it("devis hors tenant → 404, jamais une conversion qui crée chez le voisin", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    convertMock.mockResolvedValue({ ok: false, reason: "not_found" });
    const res = await POST(req({ quoteId: QUOTE_ID }));
    expect(res.status).toBe(404);
  });
});

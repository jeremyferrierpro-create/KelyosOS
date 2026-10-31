/**
 * Feature 018 — contrat HTTP de `/api/erp/finance` : GET SEUL, et agrégat calculé par la
 * fonction PURE du domaine (FR-009), pas par la route.
 *
 * Les deux assertions qui comptent :
 *   - il n'existe AUCUN total général : les montants sont groupés par devise et jamais sommés
 *     à travers elles (additionner EUR et USD produirait un nombre faux qui a l'air juste) ;
 *   - la borne de lecture est DITE (`limit`, `truncated`) et le jour du jugement du retard
 *     aussi (`asOf`) — sans lui, un chiffre d'encours se relirait faux le lendemain.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import * as routeModule from "./route";
import { GET } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { financeDocuments } from "@/lib/erp/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";
import type { FinanceDocument } from "@/lib/erp/finance-view";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
// `buildFinanceView` et `filterByPeriod` restent RÉELLES : c'est elles que la route doit appliquer.
vi.mock("@/lib/erp/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, financeDocuments: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const matterMock = vi.mocked(financeDocuments);

const TENANT = "tA";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Échéance en 2000 : passée quel que soit le jour réel du test. 2099 : à venir. */
const MATTER: { documents: FinanceDocument[]; asOf: string; truncated: boolean } = {
  documents: [
    { kind: "invoice", status: "sent", currency: "EUR", issuedOn: "2026-01-10", dueOn: "2000-01-01", totalCents: 200000, paidCents: 50000 },
    { kind: "invoice", status: "sent", currency: "USD", issuedOn: "2026-01-11", dueOn: "2099-01-01", totalCents: 100000, paidCents: 0 },
    { kind: "quote", status: "accepted", currency: "EUR", issuedOn: "2026-02-01", dueOn: null, totalCents: 30000, paidCents: 0 },
  ],
  asOf: "2026-01-31",
  truncated: false,
};

function req(search = ""): NextRequest {
  return new NextRequest(`http://localhost/api/erp/finance${search}`, { method: "GET", headers: { host: "localhost" } });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  matterMock.mockReset();
});

it("le tableau de bord n'expose QUE GET (une écriture comptable passe par un document ou un règlement)", () => {
  const exported = Object.keys(routeModule);
  expect(exported).toContain("GET");
  for (const verb of ["POST", "PUT", "PATCH", "DELETE"]) expect(exported).not.toContain(verb);
});

describe("GET /api/erp/finance", () => {
  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    expect((await GET(req())).status).toBe(401);
    expect(matterMock).not.toHaveBeenCalled();
  });

  it("erp:write seul ne donne pas la lecture financière → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await GET(req())).status).toBe(403);
    expect(matterMock).not.toHaveBeenCalled();
  });

  it("nominal : agrégat PAR DEVISE, aucun total général, encours et retard dérivés", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    matterMock.mockResolvedValue(MATTER);

    const res = await GET(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    const view = json.data;

    // PAS DE TOTAL À TRAVERS LES DEVISES : aucune clé monétaire globale n'existe.
    expect(view).not.toHaveProperty("totalCents");
    expect(view).not.toHaveProperty("outstandingCents");
    expect(view.currencies.map((b: { currency: string }) => b.currency)).toEqual(["EUR", "USD"]);

    const eur = view.currencies[0];
    expect(eur.invoicedCents).toBe(200000);
    expect(eur.collectedCents).toBe(50000);
    expect(eur.outstandingCents).toBe(150000);
    expect(eur.overdueCents).toBe(150000); // échéance 2000 : en retard, quel que soit le jour du test
    expect(eur.overdueCount).toBe(1);
    expect(eur.quotesCents).toBe(30000); // le devis accepté reste du prospecté, pas de l'engagé
    expect(eur.quotesCount).toBe(1);

    const usd = view.currencies[1];
    expect(usd.outstandingCents).toBe(100000);
    expect(usd.overdueCents).toBe(0);

    expect(view.coveredDocuments).toBe(3);
    expect(view.truncated).toBe(false);
    expect(view.limit).toBe(50);
    // Le jour du jugement est rendu : un chiffre d'encours sans date se relirait faux.
    expect(view.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(matterMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("période : les documents hors bornes sont dits exclus, pas silencieusement perdus", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    matterMock.mockResolvedValue(MATTER);

    const res = await GET(req("?from=2026-01-11"));
    const json = await res.json();
    expect(json.data.coveredDocuments).toBe(2);
    expect(json.data.filteredOut).toBe(1);
    expect(json.data.period).toEqual({ from: "2026-01-11", to: null });
    // La facture EUR (2026-01-10) sort de l'engagé : il ne reste que le prospecté.
    expect(json.data.currencies[0].invoicedCents).toBe(0);
    expect(json.data.currencies[0].overdueCents).toBe(0);
  });

  it("date invalide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await GET(req("?from=10/01/2026"))).status).toBe(400);
    expect((await GET(req("?to=2026-13-45"))).status).toBe(400);
    expect(matterMock).not.toHaveBeenCalled();
  });

  it("fin de période avant son début → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await GET(req("?from=2026-02-01&to=2026-01-01"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/^La fin de p/);
    expect(matterMock).not.toHaveBeenCalled();
  });

  it("limit hors borne → 400 (la borne unique de PaginationSchema)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await GET(req("?limit=200"))).status).toBe(400);
    expect(matterMock).not.toHaveBeenCalled();
  });

  it("liste tronquée : l'agrégat est annoncé comme ne couvrant que la portion servie", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    matterMock.mockResolvedValue({ ...MATTER, truncated: true });

    const json = await (await GET(req())).json();
    expect(json.data.truncated).toBe(true);
    expect(json.data.limit).toBe(50);
  });
});

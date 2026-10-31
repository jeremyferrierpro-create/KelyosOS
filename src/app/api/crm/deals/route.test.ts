/**
 * Feature 016 — contrat HTTP de la route RÉELLE `/api/crm/deals`.
 *
 * Le point central : un changement d'étape refusé par `canTransition` doit sortir en
 * **409** (l'état s'oppose à une requête bien formée), pas en 400 ni en 200 silencieux.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { createDeal, deleteDeal, listDeals, updateDeal } from "@/lib/crm/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/crm/repository", () => ({
  listDeals: vi.fn(),
  createDeal: vi.fn(),
  updateDeal: vi.fn(),
  deleteDeal: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listDeals);
const createMock = vi.mocked(createDeal);
const updateMock = vi.mocked(updateDeal);
const deleteMock = vi.mocked(deleteDeal);

const TENANT = "tA";
const CONTACT_ID = "11111111-1111-4111-8111-111111111111";
const DEAL_ID = "22222222-2222-4222-8222-222222222222";
const DEAL = {
  id: DEAL_ID,
  projectId: null,
  contactId: CONTACT_ID,
  contactName: "Jean Martin",
  title: "Refonte du site",
  amountCents: 1250000,
  currency: "EUR",
  stage: "qualified",
  expectedCloseDate: null,
  notes: null,
  wonAt: null,
  lostAt: null,
  createdAt: "2026-10-29T08:00:00.000Z",
  updatedAt: "2026-10-29T08:00:00.000Z",
};

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: {
      id: "s1",
      principalId: "pA",
      tenantId: TENANT,
      tokenHash: "h",
      createdAt: now,
      expiresAt: null,
      revokedAt: null,
    },
  };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/crm/deals${search}`, {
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
  listMock.mockReset();
  createMock.mockReset();
  updateMock.mockReset();
  deleteMock.mockReset();
});

describe("GET /api/crm/deals", () => {
  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("sans portée crm:read → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : affaires du tenant, nom du contact joint", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    listMock.mockResolvedValue([DEAL]);
    const res = await GET(req("GET", "?stage=qualified&tenantId=t-etranger"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.count).toBe(1);
    expect(json.data.deals[0].contactName).toBe("Jean Martin");
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][2]).toBe("qualified");
  });

  it("étape inconnue → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    const res = await GET(req("GET", "?stage=gagnee"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/crm/deals", () => {
  it("cross-site → 403 avant résolution", async () => {
    const res = await POST(
      req("POST", "", { contactId: CONTACT_ID, title: "T" }, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("montant flottant → 400 (l'argent est un entier de centimes)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await POST(req("POST", "", { contactId: CONTACT_ID, title: "T", amountCents: 12.5 }));
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("contact d'un autre tenant (dépôt) → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    createMock.mockRejectedValue(KernelError.notFound("Contact introuvable."));
    const res = await POST(req("POST", "", { contactId: CONTACT_ID, title: "T" }));
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error.message).toBe("Contact introuvable.");
  });

  it("nominal : tenant de la session, auteur de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    createMock.mockResolvedValue(DEAL);
    const res = await POST(req("POST", "", { contactId: CONTACT_ID, title: "Refonte du site" }));
    expect(res.status).toBe(200);
    const [tenantArg, , authorArg] = createMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(authorArg).toBe("pA");
  });
});

describe("PATCH /api/crm/deals", () => {
  it("recul d'étape refusé par canTransition → 409 avec motif", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    updateMock.mockResolvedValue({
      ok: false,
      reason: "illegal_transition",
      message: "Recul d'étape refusé : « Négociation » ne revient pas à « Nouveau ».",
    });
    const res = await PATCH(req("PATCH", `?id=${DEAL_ID}`, { stage: "new" }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("conflict");
    expect(json.error.message).toContain("Recul d'étape refusé");
    expect(updateMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("affaire absente ou d'un autre tenant → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    updateMock.mockResolvedValue({ ok: false, reason: "not_found" });
    const res = await PATCH(req("PATCH", `?id=${DEAL_ID}`, { stage: "won" }));
    expect(res.status).toBe(404);
  });

  it("nominal : l'affaire mise à jour est rendue", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    updateMock.mockResolvedValue({ ok: true, deal: { ...DEAL, stage: "won" } });
    const res = await PATCH(req("PATCH", `?id=${DEAL_ID}`, { stage: "won" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.deal.stage).toBe("won");
  });

  it("identifiant non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await PATCH(req("PATCH", "?id=nope", { stage: "won" }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/crm/deals", () => {
  it("absente → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue(false);
    const res = await DELETE(req("DELETE", `?id=${DEAL_ID}`));
    expect(res.status).toBe(404);
    expect(deleteMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("nominal → {deleted}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue(true);
    const res = await DELETE(req("DELETE", `?id=${DEAL_ID}`));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.deleted).toBe(DEAL_ID);
  });
});

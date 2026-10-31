/**
 * Feature 016 — contrat HTTP de la route RÉELLE `/api/crm/contacts`.
 *
 * Ce que ces tests figent, dans l'ordre où la route l'applique :
 *   - sans session → 401 ;
 *   - entorse d'origine (cross-site) sur une écriture → 403, AVANT toute résolution ;
 *   - portée manquante (`crm:read`/`crm:write`) → 403, et le dépôt n'est jamais appelé ;
 *   - le TENANT vient de la session : un `tenantId` client n'est jamais transmis ;
 *   - un contact porteur d'affaires → 409 avec le compte, pas une suppression muette ;
 *   - un contact absent OU d'un autre tenant → 404, indistinguable.
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` reste RÉEL.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  createContact,
  deleteContact,
  listContacts,
  updateContact,
} from "@/lib/crm/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/crm/repository", () => ({
  listContacts: vi.fn(),
  createContact: vi.fn(),
  updateContact: vi.fn(),
  deleteContact: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listContacts);
const createMock = vi.mocked(createContact);
const updateMock = vi.mocked(updateContact);
const deleteMock = vi.mocked(deleteContact);

const TENANT = "tA";
const CONTACT_ID = "11111111-1111-4111-8111-111111111111";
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
  return new NextRequest(`http://localhost/api/crm/contacts${search}`, {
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

describe("GET /api/crm/contacts", () => {
  it("sans session → 401, dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("sans portée crm:read → 403 (crm:write ne suffit pas)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de la session, enveloppe {count, contacts}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    listMock.mockResolvedValue([CONTACT]);
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.count).toBe(1);
    expect(json.data.contacts[0].name).toBe("Jean Martin");
    expect(typeof json.correlationId).toBe("string");
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][1]).toBe(50);
    expect(listMock.mock.calls[0][2]).toBeUndefined();
  });

  it("filtre d'état transmis ; tenantId client ignoré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET", "?status=client&tenantId=t-etranger"));
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][2]).toBe("client");
  });

  it("état inconnu → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    const res = await GET(req("GET", "?status=client-final"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("limit hors bornes → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    const res = await GET(req("GET", "?limit=999"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/crm/contacts", () => {
  it("cross-site → 403 AVANT résolution d'identité", async () => {
    const res = await POST(
      req("POST", "", { name: "A" }, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("sans portée crm:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    const res = await POST(req("POST", "", { name: "A" }));
    expect(res.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("nominal : le tenant ET l'auteur viennent de la session, tenantId client supprimé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead, SCOPE.crmWrite]));
    createMock.mockResolvedValue(CONTACT);
    const res = await POST(
      req("POST", "", { name: "Jean Martin", email: "jean@acme.fr", tenantId: "t-etranger" }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.contact.id).toBe(CONTACT_ID);

    const [tenantArg, inputArg, authorArg] = createMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(authorArg).toBe("pA");
    expect("tenantId" in (inputArg as Record<string, unknown>)).toBe(false);
  });

  it("nom manquant → 400, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await POST(req("POST", "", { name: "   " }));
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("e-mail déjà pris (conflit du dépôt) → 409 remonté tel quel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    createMock.mockRejectedValue(KernelError.conflict("Un contact avec cet e-mail existe déjà."));
    const res = await POST(req("POST", "", { name: "A", email: "a@b.fr" }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("conflict");
  });
});

describe("PATCH /api/crm/contacts", () => {
  it("identifiant non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await PATCH(req("PATCH", "?id=pas-un-uuid", { name: "A" }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("corps vide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await PATCH(req("PATCH", `?id=${CONTACT_ID}`, {}));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("contact absent ou d'un autre tenant → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    updateMock.mockResolvedValue(null);
    const res = await PATCH(req("PATCH", `?id=${CONTACT_ID}`, { status: "client" }));
    expect(res.status).toBe(404);
    expect(updateMock.mock.calls[0][0]).toBe(TENANT);
  });
});

describe("DELETE /api/crm/contacts", () => {
  it("nominal → {deleted}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue({ deleted: true });
    const res = await DELETE(req("DELETE", `?id=${CONTACT_ID}`));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.deleted).toBe(CONTACT_ID);
  });

  it("contact porteur d'affaires → 409 avec le compte réel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "has_deals", dealCount: 2 });
    const res = await DELETE(req("DELETE", `?id=${CONTACT_ID}`));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("conflict");
    expect(json.error.message).toContain("2 affaires");
    expect(json.error.details.dealCount).toBe(2);
  });

  it("contact absent → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "not_found" });
    const res = await DELETE(req("DELETE", `?id=${CONTACT_ID}`));
    expect(res.status).toBe(404);
  });
});

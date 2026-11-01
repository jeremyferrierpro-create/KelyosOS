/**
 * Feature 027 — T022 (C-106) : contrat HTTP de la route RÉELLE `/api/erp/inbound`.
 *
 * Ce que ces tests figent, dans l'ordre où la route l'applique :
 *   - sans session → 401 ; entorse d'origine sur l'écriture → 403 **avant** résolution ;
 *   - portée `erp:read`/`erp:write` manquante → 403, service jamais appelé ;
 *   - FR-013 : le TENANT vient de la session — un `tenantId` dans le corps n'atteint jamais
 *     le service (le service ne reçoit QUE les octets décodés) ;
 *   - le corps est `{ fileBase64 }` STRICT : forme non canonique, vide ou surdimensionné →
 *     400 nommé, service jamais appelé (`Buffer.from(_, "base64")`avalant silencieusement
 *     les caractères invalides, la route exige le ré-encodage identique) ;
 *   - un refus du parseur est rendu **400 avec les champs nommés** et un doublon **409 dit** —
 *     jamais un succès ; réponse dans l'enveloppe `{ok,data}` de toutes les routes gouvernées.
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` et `runGuarded`
 * restent RÉELS ; le service `erp/inbound` est mocké — ses propriétés propres (une écriture,
 * zéro écriture sur refus) sont figées dans `src/lib/erp/inbound.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { listInboundDocuments, receiveInboundBytes } from "@/lib/erp/inbound";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/erp/inbound", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, receiveInboundBytes: vi.fn(), listInboundDocuments: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const receiveMock = vi.mocked(receiveInboundBytes);
const listMock = vi.mocked(listInboundDocuments);

const TENANT = "aaaaaaaa-0000-4000-8000-000000000001";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Base64 strict canonique : `Buffer.toString("base64")` du contenu, ré-encodage identique. */
const B64 = Buffer.from("<xml>facture</xml>", "utf-8").toString("base64");

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/erp/inbound${search}`, {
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
  receiveMock.mockReset();
  listMock.mockReset();
});

describe("GET /api/erp/inbound", () => {
  it("sans session → 401, service jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("erp:write seul ne donne pas le droit de lire le journal → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de la session, troncature DITE dans l'enveloppe {ok,data}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([
      { id: "i1", issuerName: "Kelyos SARL", issuerTaxId: null, number: "FA-1", issuedOn: "2026-10-30", currency: "EUR", totalCents: 4655, fileSha256: "0".repeat(64), format: "cii", status: "received" },
    ]);

    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.count).toBe(1);
    expect(json.data.truncated).toBe(false);
    expect(json.data.inbound[0].number).toBe("FA-1");
    // FR-013 : on lit le journal du tenant de la SESSION, jamais un tenant fourni par le corps.
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("limit dresse la troncature : `truncated` dit ce que la liste ne montre pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const one = { id: "i", issuerName: "x", issuerTaxId: null, number: "F", issuedOn: "2026-01-01", currency: "EUR", totalCents: 1, fileSha256: "0".repeat(64), format: "cii", status: "received" };
    listMock.mockResolvedValue(Array.from({ length: 2 }, (_, i) => ({ ...one, id: `i${i}` })));

    const res = await GET(req("GET", "?limit=2"));
    const json = await res.json();
    expect(json.data.truncated).toBe(true);
    expect(json.data.limit).toBe(2);
  });
});

describe("POST /api/erp/inbound", () => {
  it("cross-site → 403 AVANT toute résolution d'identité, service jamais appelé", async () => {
    const res = await POST(req("POST", "", { fileBase64: B64 }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(receiveMock).not.toHaveBeenCalled();
  });

  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await POST(req("POST", "", { fileBase64: B64 }));
    expect(res.status).toBe(401);
    expect(receiveMock).not.toHaveBeenCalled();
  });

  it("sans erp:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const res = await POST(req("POST", "", { fileBase64: B64 }));
    expect(res.status).toBe(403);
    expect(receiveMock).not.toHaveBeenCalled();
  });

  it("fileBase64 absent → 400 nommé, service jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(req("POST", "", {}));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.details.reason).toBe("inbound_payload_missing");
    expect(receiveMock).not.toHaveBeenCalled();
  });

  it("base64 NON canonique → 400 : la route ne décode pas ce qu'elle ne peut pas reproduire", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    // `!!!!` n'est pas de l'ASCII-base64 ; Buffer le jetterait silencieusement.
    const res = await POST(req("POST", "", { fileBase64: "!!!!" }));
    expect(res.status).toBe(400);
    expect(receiveMock).not.toHaveBeenCalled();
  });

  it("nominal : le service reçoit les OCTETS et LE SEUL tenant de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    receiveMock.mockResolvedValue({
      ok: true,
      inbound: { id: "i1", issuerName: "Kelyos SARL", issuerTaxId: "FR40123456782", number: "FA-1", issuedOn: "2026-10-30", currency: "EUR", totalCents: 4655, fileSha256: "0".repeat(64), format: "cii", status: "received" },
    });

    // Un `tenantId` client n'existe pas dans le contrat — et n'atteint pas le service.
    const res = await POST(req("POST", "", { fileBase64: B64, tenantId: "tenant-voisin" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.inbound.number).toBe("FA-1");

    expect(receiveMock).toHaveBeenCalledTimes(1);
    const [tenantArg, bytesArg] = receiveMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(Buffer.from(bytesArg).toString("base64")).toBe(B64);
  });

  it("refus du parseur → 400 avec les champs NOMMÉS, rendu tel quel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    receiveMock.mockResolvedValue({
      ok: false,
      refusal: { reason: "inbound_file_unreadable", missing: ["total (BT-112)"], invalid: [] },
    });

    const res = await POST(req("POST", "", { fileBase64: B64 }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.error.details.reason).toBe("inbound_file_unreadable");
    expect(json.error.details.missing).toContain("total (BT-112)");
    expect(json.error.message).toContain("total (BT-112)");
  });

  it("doublon (même empreinte, même tenant) → 409 DIT, jamais un succès", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    receiveMock.mockResolvedValue({ ok: false, duplicate: true });

    const res = await POST(req("POST", "", { fileBase64: B64 }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.reason).toBe("duplicate");
  });
});

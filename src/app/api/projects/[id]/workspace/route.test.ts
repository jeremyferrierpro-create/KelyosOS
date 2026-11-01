/**
 * Feature 039 (C-118) — T010/T011 : contrat HTTP des routes RÉELLES
 * `GET`/`POST /api/projects/[id]/workspace` (atelier d'un projet).
 *
 * Ce que ces tests figent :
 *   - GET sans session → 401 ; sans `project:read` → 403 (admin jamais appelé) ;
 *   - `id` non-UUID → 400 ; projet inconnu/AUTRE tenant → 404 INDISTINCT (FR-006) ;
 *   - les QUATRE états lus sont projetés tels quels, `unreadable` ne fuit AUCUNE racine ;
 *   - le TENANT passé à l'admin vient de la session, jamais de la requête ;
 *   - POST : entorse d'origine → 403 AVANT résolution ; `folderName` invalidé PAR la règle
 *     pure (422) SANS atteindre le dépôt ; succès → 201 + en-tête de corrélation ;
 *     déjà provisionné → 409 ; refus nommé → 422 ; introuvable → 404.
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` et
 * `parseProvisionBody` restent RÉELS : la garde d'accès et la validation d'entrée sont
 * bien celles du code, pas une réimplémentation de test. L'admin (base + disque) est mocké.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";
import {
  provisionWorkspaceRoot,
  readWorkspaceState,
  type ProvisionResult,
  type WorkspaceAdminState,
} from "@/lib/workspace/admin";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/workspace/admin", () => ({
  readWorkspaceState: vi.fn(),
  provisionWorkspaceRoot: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const readMock = vi.mocked(readWorkspaceState);
const provisionMock = vi.mocked(provisionWorkspaceRoot);

const TENANT = "tA";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(method: "GET" | "POST", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/workspace`, {
    method,
    headers: {
      host: "localhost",
      origin: "http://localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const params = { params: Promise.resolve({ id: PROJECT_ID }) };

beforeEach(() => {
  resolveAuthMock.mockReset();
  readMock.mockReset();
  provisionMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/* ─────────────────────────────── GET — lecture d'état ─────────────────────────────── */

describe("GET /api/projects/[id]/workspace — état de l'atelier (project:read)", () => {
  it("sans session lisible → 401 (fail-closed), admin jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Session requise."));
    const res = await GET(req("GET"), params);
    expect(res.status).toBe(401);
    expect(readMock).not.toHaveBeenCalled();
    expect((await res.json()).error.code).toBe("unauthorized");
  });

  it("portée project:read absente → 403, admin jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req("GET"), params);
    expect(res.status).toBe(403);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("id non-UUID → 400 (entrée malformée), admin jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await GET(req("GET"), { params: Promise.resolve({ id: "pas-un-uuid" }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_input");
    expect(readMock).not.toHaveBeenCalled();
  });

  it("projet inconnu OU autre tenant → 404 INDISTINCT (anti-énumération FR-006)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    readMock.mockResolvedValue({ found: false } satisfies WorkspaceAdminState);
    const res = await GET(req("GET"), params);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
    // Le tenant passé vient de la SESSION, jamais de la requête.
    expect(readMock).toHaveBeenCalledWith(TENANT, PROJECT_ID);
  });

  it("l'état `provisioned` est projeté avec son chemin, tel que lu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    readMock.mockResolvedValue({ found: true, state: "provisioned", root: "C:/atelier/mon-projet" });
    const body = await (await GET(req("GET"), params)).json();
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ state: "provisioned", root: "C:/atelier/mon-projet" });
  });

  it("l'état `missing` est projeté nu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    readMock.mockResolvedValue({ found: true, state: "missing" });
    const body = await (await GET(req("GET"), params)).json();
    expect(body.data).toEqual({ state: "missing" });
  });

  it("l'état `refused` porte son motif nommé (FR-016)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    readMock.mockResolvedValue({ found: true, state: "refused", refusal: "root_outside_workshop" });
    const body = await (await GET(req("GET"), params)).json();
    expect(body.data).toEqual({ state: "refused", refusal: "root_outside_workshop" });
  });

  it("l'état `unreadable` ne fuit AUCUNE racine ni motif interne (FR-014)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    readMock.mockResolvedValue({ found: true, state: "unreadable", reason: "workshop_root_missing" });
    const body = await (await GET(req("GET"), params)).json();
    expect(body.data).toEqual({ state: "unreadable" });
    expect(JSON.stringify(body.data)).not.toMatch(/workshop|root|reason/i);
  });
});

/* ─────────────────────────────── POST — provisionnement ─────────────────────────────── */

describe("POST /api/projects/[id]/workspace — provisionnement (project:write)", () => {
  it("origine cross-site → 403 AVANT toute résolution d'identité, dépôt jamais appelé", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await POST(req("POST", { folderName: "mon-projet" }, { "sec-fetch-site": "cross-site" }), params);
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("portée project:write absente → 403, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await POST(req("POST", { folderName: "mon-projet" }), params);
    expect(res.status).toBe(403);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("id non-UUID → 400, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    const res = await POST(req("POST", { folderName: "mon-projet" }), {
      params: Promise.resolve({ id: "pas-un-uuid" }),
    });
    expect(res.status).toBe(400);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("folderName absolu → 422 NOMMÉ, dépôt jamais appelé (la règle pure refuse d'abord)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    const res = await POST(req("POST", { folderName: "C:/Windows" }), params);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("unprocessable");
    expect(body.error.details.refusal).toBe("folder_name_absolute");
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("provisionnement réussi → 201 + en-tête de corrélation + état projeté", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    provisionMock.mockResolvedValue({ kind: "provisioned", root: "C:/atelier/mon-projet" });
    const res = await POST(req("POST", { folderName: "mon-projet" }), params);
    expect(res.status).toBe(201);
    expect(res.headers.get("x-kelyos-correlation-id")).toBeTruthy();
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ state: "provisioned", root: "C:/atelier/mon-projet" });
    expect(provisionMock).toHaveBeenCalledWith(TENANT, PROJECT_ID, "mon-projet");
  });

  it("déjà provisionné → 409 (conflict), aucune seconde écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    provisionMock.mockResolvedValue({ kind: "already_provisioned" } satisfies ProvisionResult);
    const res = await POST(req("POST", { folderName: "mon-projet" }), params);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.details.refusal).toBe("already_provisioned");
  });

  it("refus du dépôt (dossier non vide) → 422 porteur du motif nommé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    provisionMock.mockResolvedValue({ kind: "refusal", refusal: "folder_not_empty" } satisfies ProvisionResult);
    const res = await POST(req("POST", { folderName: "mon-projet" }), params);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("unprocessable");
    expect(body.error.details.refusal).toBe("folder_not_empty");
  });

  it("projet introuvable/autre tenant → 404 indistinct", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    provisionMock.mockResolvedValue({ kind: "not_found" } satisfies ProvisionResult);
    const res = await POST(req("POST", { folderName: "mon-projet" }), params);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
  });
});

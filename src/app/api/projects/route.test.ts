/**
 * Feature 014 — contrat HTTP de la route RÉELLE `/api/projects` (socle gouverné).
 *
 * Ce que ces tests figent, dans l'ordre où la route l'applique :
 *   - sans session → 401 ;
 *   - entorse d'origine (cross-site) sur une écriture → 403, AVANT toute résolution ;
 *   - portée manquante → 403, et le dépôt n'est jamais appelé ;
 *   - le TENANT vient de la session : un `tenantId` fourni par le client n'est jamais lu ;
 *   - le SLUG n'est jamais une entrée client ;
 *   - suppression inter-tenant et suppression inexistante sont INDISTINGUABLES (404).
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` reste RÉEL : la
 * garde d'accès est bien celle du code, pas une réimplémentation de test.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { deleteProject, ensureProject, listProjects, updateProject } from "@/lib/projects/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/projects/repository", () => ({
  listProjects: vi.fn(),
  ensureProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listProjects);
const ensureMock = vi.mocked(ensureProject);
const updateMock = vi.mocked(updateProject);
const deleteMock = vi.mocked(deleteProject);

const TENANT = "tA";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT = {
  id: PROJECT_ID,
  slug: "workspace-kelyos",
  name: "Workspace KelyOS",
  description: null,
  status: "active",
  createdAt: "2026-10-28T10:00:00.000Z",
  updatedAt: "2026-10-28T10:00:00.000Z",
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
  return new NextRequest(`http://localhost/api/projects${search}`, {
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
  ensureMock.mockReset();
  deleteMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/projects — lecture bornée au tenant de la session", () => {
  it("sans session lisible → 401 (fail-closed), dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Session requise."));
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
    expect((await res.json()).error.code).toBe("unauthorized");
  });

  it("portée project:read absente → 403, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("liste le tenant du SERVEUR (jamais un tenant fourni), limite par défaut 50", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    listMock.mockResolvedValue([PROJECT]);
    const res = await GET(req("GET", "?tenantId=t-étranger"));
    expect(res.status).toBe(200);
    expect(listMock).toHaveBeenCalledWith(TENANT, 50);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.count).toBe(1);
    expect(body.data.projects[0].id).toBe(PROJECT_ID);
    // Projection explicite : aucun identifiant de tenant ne ressort.
    expect(JSON.stringify(body.data)).not.toMatch(/"tenantId"/);
  });

  it("limite hors bornes (999) → invalid_input 400, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await GET(req("GET", "?limit=999"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_input");
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/projects — création idempotente, tenant serveur, slug dérivé", () => {
  it("origine cross-site → 403 AVANT toute résolution d'identité", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await POST(req("POST", "", { name: "X" }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(ensureMock).not.toHaveBeenCalled();
  });

  it("portée project:write absente → 403, rien créé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await POST(req("POST", "", { name: "X" }));
    expect(res.status).toBe(403);
    expect(ensureMock).not.toHaveBeenCalled();
  });

  it("`tenantId` et `slug` du client sont IGNORÉS : le tenant vient de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead, SCOPE.projectWrite]));
    ensureMock.mockResolvedValue({ project: PROJECT, created: true });
    const res = await POST(
      req("POST", "", { name: "Workspace KelyOS", tenantId: "t-étranger", slug: "slug-impose" }),
    );
    expect(res.status).toBe(200);
    expect(ensureMock).toHaveBeenCalledTimes(1);
    const [tenantArg, inputArg, createdByArg] = ensureMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(inputArg).toEqual({ name: "Workspace KelyOS" });
    expect(createdByArg).toBe("pA");
    const body = await res.json();
    expect(body.data.created).toBe(true);
    expect(body.data.project.id).toBe(PROJECT_ID);
  });

  it("nom vide → invalid_input 400, rien créé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    const res = await POST(req("POST", "", { name: "   " }));
    expect(res.status).toBe(400);
    expect(ensureMock).not.toHaveBeenCalled();
  });

  it("corps non-JSON → invalid_input 400 (jamais une création avec des valeurs devinées)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    const res = await POST(
      new NextRequest("http://localhost/api/projects", {
        method: "POST",
        headers: { host: "localhost", "content-type": "application/json" },
        body: "{pas du json",
      }),
    );
    expect(res.status).toBe(400);
    expect(ensureMock).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/projects — suppression bornée au tenant", () => {
  it("identifiant absent ou non-UUID → 400, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    expect((await DELETE(req("DELETE"))).status).toBe(400);
    expect((await DELETE(req("DELETE", "?id=pas-un-uuid"))).status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("projet d'un AUTRE tenant ou inexistant → 404 indistinct", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    deleteMock.mockResolvedValue(false);
    const res = await DELETE(req("DELETE", `?id=${PROJECT_ID}`));
    expect(res.status).toBe(404);
    expect(deleteMock).toHaveBeenCalledWith(TENANT, PROJECT_ID);
    expect((await res.json()).error.code).toBe("not_found");
  });

  it("suppression nominale → dépôt appelé avec le tenant de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    deleteMock.mockResolvedValue(true);
    const res = await DELETE(req("DELETE", `?id=${PROJECT_ID}`));
    expect(res.status).toBe(200);
    expect(deleteMock).toHaveBeenCalledWith(TENANT, PROJECT_ID);
    expect((await res.json()).data.deleted).toBe(PROJECT_ID);
  });

  it("sans portée d'écriture → 403, rien supprimé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await DELETE(req("DELETE", `?id=${PROJECT_ID}`));
    expect(res.status).toBe(403);
    expect(deleteMock).not.toHaveBeenCalled();
  });
});

describe("surface exposée", () => {
  it("expose PATCH (édition bornée) mais pas PUT (remplacement non prévu)", () => {
    expect((route as Record<string, unknown>).PATCH).toBeTypeOf("function");
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
  });
});

/* ─────────────── PATCH — rendre l'espace éditable sans ouvrir de trou ─────────────── */

describe("PATCH /api/projects", () => {
  beforeEach(() => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectWrite]));
    updateMock.mockReset();
  });

  it("sans session → 401, aucune écriture", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await PATCH(req("PATCH", `?id=${PROJECT_ID}`, { name: "Nouveau nom" }));
    expect(res.status).toBe(401);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("sans portée d'écriture → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await PATCH(req("PATCH", `?id=${PROJECT_ID}`, { name: "Nouveau nom" }));
    expect(res.status).toBe(403);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("entorse d'origine → 403 AVANT toute résolution d'identité", async () => {
    resolveAuthMock.mockClear();
    const res = await PATCH(
      req("PATCH", `?id=${PROJECT_ID}`, { name: "Nouveau nom" }, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("identifiant absent ou non-UUID → 400", async () => {
    expect((await PATCH(req("PATCH", "", { name: "X" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", "?id=pas-un-uuid", { name: "X" }))).status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("corps vide → 400 (aucune mise à jour vide)", async () => {
    const res = await PATCH(req("PATCH", `?id=${PROJECT_ID}`, {}));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("nom blanc → 400", async () => {
    const res = await PATCH(req("PATCH", `?id=${PROJECT_ID}`, { name: "   " }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("le tenant vient de la session et le slug n'est pas modifiable", async () => {
    updateMock.mockResolvedValue({ ...PROJECT, name: "Renommé" });
    const res = await PATCH(
      req("PATCH", `?id=${PROJECT_ID}`, {
        name: "Renommé",
        tenantId: "t-etranger",
        slug: "slug-force",
      }),
    );
    expect(res.status).toBe(200);
    expect(updateMock.mock.calls[0][0]).toBe(TENANT);
    expect(updateMock.mock.calls[0][1]).toBe(PROJECT_ID);
    const patch = updateMock.mock.calls[0][2] as Record<string, unknown>;
    expect(patch).toEqual({ name: "Renommé" });
    expect(patch.tenantId).toBeUndefined();
    expect(patch.slug).toBeUndefined();
  });

  it("projet d'un autre tenant ou inexistant → 404 indistinct", async () => {
    updateMock.mockResolvedValue(null);
    const res = await PATCH(req("PATCH", `?id=${PROJECT_ID}`, { name: "X" }));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
  });
});

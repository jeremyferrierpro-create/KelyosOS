/**
 * Feature 015 — contrat HTTP de la route RÉELLE `/api/missions`.
 *
 * Ce que ces tests figent, dans l'ordre où la route l'applique :
 *   - sans session → 401 ;
 *   - entorse d'origine (cross-site) sur une écriture → 403, AVANT toute résolution ;
 *   - portée manquante → 403, et le dépôt n'est jamais appelé ;
 *   - le TENANT vient de la session : un `tenantId` client n'est jamais lu ;
 *   - le lien de workspace est vérifié DANS le tenant avant écriture (404 indistinct) ;
 *   - la colonne legacy `project_id` n'est jamais écrite (cf. dépôt réel).
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` reste RÉEL.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { createMission, listMissions, projectInTenant } from "@/lib/persistence/mission-repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/persistence/mission-repository", () => ({
  listMissions: vi.fn(),
  createMission: vi.fn(),
  projectInTenant: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listMissions);
const createMock = vi.mocked(createMission);
const projectMock = vi.mocked(projectInTenant);

const TENANT = "tA";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const MISSION_ID = "33333333-3333-4333-8333-333333333333";
const MISSION = {
  id: MISSION_ID,
  projectId: PROJECT_ID,
  title: "Audit des flux",
  goal: "Cartographier les flux",
  plan: null,
  status: "completed",
  currentAgent: null,
  startedAt: null,
  completedAt: null,
  createdAt: "2026-10-29T08:00:00.000Z",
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
  return new NextRequest(`http://localhost/api/missions${search}`, {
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
  projectMock.mockReset();
});

describe("GET /api/missions", () => {
  it("sans session → 401, dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("sans portée mission:read → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de la session, enveloppe {count, missions}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    listMock.mockResolvedValue([MISSION]);
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.count).toBe(1);
    expect(json.data.missions[0].id).toBe(MISSION_ID);
    expect(typeof json.correlationId).toBe("string");
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][1]).toBe(50);
    expect(listMock.mock.calls[0][2]).toBeUndefined();
  });

  it("projectId tiers : le filtre reste borné au tenant de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET", `?projectId=${PROJECT_ID}&tenantId=t-etranger`));
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][2]).toBe(PROJECT_ID);
  });

  it("projectId non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req("GET", "?projectId=pas-un-uuid"));
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("limit hors bornes → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req("GET", "?limit=999"));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/missions", () => {
  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await POST(req("POST", "", { title: "T", goal: "G" }));
    expect(res.status).toBe(401);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("sans portée mission:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(req("POST", "", { title: "T", goal: "G" }));
    expect(res.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("entorse d'origine → 403 AVANT toute résolution d'identité", async () => {
    const res = await POST(
      req("POST", "", { title: "T", goal: "G" }, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("corps non JSON → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    const request = new NextRequest("http://localhost/api/missions", {
      method: "POST",
      headers: { host: "localhost", "content-type": "application/json" },
      body: "{pas du json",
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("nominal sans espace : lien nul, tenant de session, aucun tenantId client lu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    createMock.mockResolvedValue(MISSION);
    const res = await POST(
      req("POST", "", { title: "Audit des flux", goal: "Cartographier", tenantId: "t-etranger" }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.mission.id).toBe(MISSION_ID);
    expect(createMock.mock.calls[0][0]).toBe(TENANT);
    expect(createMock.mock.calls[0][2]).toBeNull();
    const input = createMock.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(input.tenantId).toBeUndefined();
    expect(input.projectId).toBeUndefined();
  });

  it("espace du tenant → lien kernel_project_id transmis", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    projectMock.mockResolvedValue(true);
    createMock.mockResolvedValue(MISSION);
    const res = await POST(
      req("POST", "", { title: "T", goal: "G", projectId: PROJECT_ID }),
    );
    expect(res.status).toBe(200);
    expect(projectMock.mock.calls[0]).toEqual([TENANT, PROJECT_ID]);
    expect(createMock.mock.calls[0][2]).toBe(PROJECT_ID);
  });

  it("espace d'un autre tenant ou inexistant → 404, aucune mission créée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    projectMock.mockResolvedValue(false);
    const res = await POST(
      req("POST", "", { title: "T", goal: "G", projectId: PROJECT_ID }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("titre vide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    const res = await POST(req("POST", "", { title: "", goal: "G" }));
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });
});

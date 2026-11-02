/**
 * Feature 045 — contrat HTTP des TROIS routes gouvernées de l'approbation PAR PAS.
 *
 * Figent l'ordre des gardes, comme la route les applique :
 *   - sans session → 401 ; portées insuffisantes → 403 (avant toute I/O métier) ;
 *   - mission absente / autre tenant → 404 (anti-énumération : aucune existence révélée) ;
 *   - persistance indisponible → 503 ;
 *   - GET approvals : vue assainie, l'empreinte (`argsHash`) JAMAIS dans la réponse (C5) ;
 *   - POST decision : CAS `decide`, `approve` → `resumed:false` SANS exécution, `deny` →
 *     mission `failed` motif `denied` SANS rapport ; `already_decided`/`expired` → 409 (C2) ;
 *   - POST resume : délègue le CAS à `resumeOrchestratedMission` ; refus (non-en-attente /
 *     CAS perdu / aucune approbation) → 409 (C3).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { POST as decide } from "./[approvalId]/decision/route";
import { POST as resume } from "../resume/route";
import { resolveAuth } from "@/lib/kernel/auth";
import { getOrchestratedMission, updateMissionState, resumeOrchestratedMission } from "@/lib/kernel/orchestrated-store";
import { defaultOrchestratedApprovalStore } from "@/lib/kernel/orchestrated-approvalstore";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/kernel/cookies", () => ({
  sessionBearer: () => "tok",
  assertTrustedOrigin: () => {},
}));
vi.mock("@/lib/kernel/orchestrated-store", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    getOrchestratedMission: vi.fn(),
    updateMissionState: vi.fn(),
    resumeOrchestratedMission: vi.fn(),
  };
});
vi.mock("@/lib/kernel/orchestrated-approvalstore", () => ({
  defaultOrchestratedApprovalStore: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const getMissionMock = vi.mocked(getOrchestratedMission);
const updateStateMock = vi.mocked(updateMissionState);
const resumeMock = vi.mocked(resumeOrchestratedMission);
const defaultStoreMock = vi.mocked(defaultOrchestratedApprovalStore);

const TENANT = "11111111-1111-4111-8111-111111111111";
const MISSION = "22222222-2222-4222-8222-222222222222";
const APPROVAL = "33333333-3333-4333-8333-333333333333";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "t", name: "T", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes } as unknown as AuthContext["principal"],
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}
const READ = [SCOPE.missionRead];
const WRITE = [SCOPE.missionWrite, SCOPE.toolExecute];

function req(method: string, url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { host: "localhost", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function fakeStore() {
  return {
    listForMission: vi.fn().mockResolvedValue([]),
    getForTenant: vi.fn().mockResolvedValue(null),
    decide: vi.fn(),
  };
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  getMissionMock.mockReset();
  updateStateMock.mockReset();
  resumeMock.mockReset();
  defaultStoreMock.mockReset();
});

/* ═════════════ T011 — GET approvals ═════════════ */
describe("GET .../orchestrated/:id/approvals", () => {
  const url = `http://localhost/api/cockpit/missions/orchestrated/${MISSION}/approvals`;

  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET", url), { params: Promise.resolve({ id: MISSION }) });
    expect(res.status).toBe(401);
  });

  it("scopes insuffisants (écriture seule) → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    const res = await GET(req("GET", url), { params: Promise.resolve({ id: MISSION }) });
    expect(res.status).toBe(403);
  });

  it("mission d'un autre tenant → 404 (anti-énumération)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(READ));
    getMissionMock.mockRejectedValue(KernelError.notFound("Mission orchestrée introuvable."));
    const res = await GET(req("GET", url), { params: Promise.resolve({ id: MISSION }) });
    expect(res.status).toBe(404);
  });

  it("vue assainie : le `stepId` est rendu, l'empreinte `argsHash` JAMAIS (C5)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(READ));
    getMissionMock.mockResolvedValue({ id: MISSION, tenantId: TENANT } as never);
    const store = fakeStore();
    store.listForMission.mockResolvedValue([
      { id: APPROVAL, missionId: MISSION, stepId: "s1", tool: "file.write", risk: "high", status: "pending", requestedAt: "t", decidedAt: null, expiresAt: "t2", argsHash: "SECRET_HASH_DO_NOT_LEAK" },
    ]);
    defaultStoreMock.mockReturnValue(store as never);
    const res = await GET(req("GET", url), { params: Promise.resolve({ id: MISSION }) });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.approvals[0].stepId).toBe("s1");
    expect(JSON.stringify(json)).not.toContain("SECRET_HASH_DO_NOT_LEAK");
    expect(JSON.stringify(json)).not.toContain("argsHash");
  });

  it("persistance indisponible → 503", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(READ));
    getMissionMock.mockResolvedValue({ id: MISSION, tenantId: TENANT } as never);
    defaultStoreMock.mockReturnValue(null as never);
    const res = await GET(req("GET", url), { params: Promise.resolve({ id: MISSION }) });
    expect(res.status).toBe(503);
  });
});

/* ═════════════ T012 — POST decision ═════════════ */
describe("POST .../orchestrated/:id/approvals/:approvalId/decision", () => {
  const url = `http://localhost/api/cockpit/missions/orchestrated/${MISSION}/approvals/${APPROVAL}/decision`;
  const params = { params: Promise.resolve({ id: MISSION, approvalId: APPROVAL }) };

  it("approve → CAS posé, `resumed:false`, AUCUNE exécution (updateMissionState jamais appelé)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    getMissionMock.mockResolvedValue({ id: MISSION, tenantId: TENANT } as never);
    const store = fakeStore();
    store.getForTenant.mockResolvedValue({ id: APPROVAL, missionId: MISSION, tenantId: TENANT } as never);
    store.decide.mockResolvedValue({ id: APPROVAL, missionId: MISSION, stepId: "s1", tool: "file.write", risk: "high", status: "approved", requestedAt: "t", decidedAt: "t", expiresAt: "t2", argsHash: "X" });
    defaultStoreMock.mockReturnValue(store as never);

    const res = await decide(req("POST", url, { decision: "approve" }), params);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.resumed).toBe(false);
    expect(json.data.approval.status).toBe("approved");
    expect(JSON.stringify(json)).not.toContain("argsHash");
    expect(updateStateMock).not.toHaveBeenCalled();
  });

  it("deny → mission `failed` motif `denied`, AUCUN rapport écrit", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    getMissionMock.mockResolvedValue({ id: MISSION, tenantId: TENANT } as never);
    const store = fakeStore();
    store.getForTenant.mockResolvedValue({ id: APPROVAL, missionId: MISSION, tenantId: TENANT } as never);
    store.decide.mockResolvedValue({ id: APPROVAL, missionId: MISSION, stepId: "s1", tool: "file.write", risk: "high", status: "denied", requestedAt: "t", decidedAt: "t", expiresAt: "t2", argsHash: "X" });
    defaultStoreMock.mockReturnValue(store as never);
    updateStateMock.mockResolvedValue({ ok: true });

    const res = await decide(req("POST", url, { decision: "deny" }), params);
    expect(res.status).toBe(200);
    expect(updateStateMock).toHaveBeenCalledWith(MISSION, TENANT, "failed", expect.objectContaining({ error: expect.objectContaining({ code: "denied" }) }));
    // Aucun rapport : le patch ne porte pas de champ `report`.
    const patch = updateStateMock.mock.calls[0]![3] as Record<string, unknown>;
    expect(patch.report).toBeUndefined();
  });

  it("décision déjà prise → 409 `already_decided`/conflict", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    getMissionMock.mockResolvedValue({ id: MISSION, tenantId: TENANT } as never);
    const store = fakeStore();
    store.getForTenant.mockResolvedValue({ id: APPROVAL, missionId: MISSION, tenantId: TENANT } as never);
    store.decide.mockRejectedValue(KernelError.conflict("La décision est déjà prise."));
    defaultStoreMock.mockReturnValue(store as never);
    const res = await decide(req("POST", url, { decision: "approve" }), params);
    expect(res.status).toBe(409);
  });

  it("demande d'un autre tenant/mission → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    getMissionMock.mockResolvedValue({ id: MISSION, tenantId: TENANT } as never);
    const store = fakeStore();
    store.getForTenant.mockResolvedValue(null);
    defaultStoreMock.mockReturnValue(store as never);
    const res = await decide(req("POST", url, { decision: "approve" }), params);
    expect(res.status).toBe(404);
  });

  it("corps sans `decision` valide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    const res = await decide(req("POST", url, { decision: "maybe" }), params);
    expect(res.status).toBe(400);
  });
});

/* ═════════════ T013 — POST resume ═════════════ */
describe("POST .../orchestrated/:id/resume", () => {
  const url = `http://localhost/api/cockpit/missions/orchestrated/${MISSION}/resume`;
  const params = { params: Promise.resolve({ id: MISSION }) };

  it("portées insuffisantes → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(READ));
    const res = await resume(req("POST", url), params);
    expect(res.status).toBe(403);
  });

  it("reprise aboutie → renvoie l'état final", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    defaultStoreMock.mockReturnValue(fakeStore() as never);
    resumeMock.mockResolvedValue({ id: MISSION, state: "succeeded", report: { overallState: "SUCCEEDED" }, error: null } as never);
    const res = await resume(req("POST", url), params);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.mission.state).toBe("succeeded");
  });

  it("mission non en attente / CAS perdu → 409", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    defaultStoreMock.mockReturnValue(fakeStore() as never);
    resumeMock.mockRejectedValue(KernelError.conflict("La mission n'est pas en attente d'approbation."));
    const res = await resume(req("POST", url), params);
    expect(res.status).toBe(409);
  });

  it("mission inconnue / autre tenant → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(WRITE));
    defaultStoreMock.mockReturnValue(fakeStore() as never);
    resumeMock.mockRejectedValue(KernelError.notFound("Mission orchestrée introuvable."));
    const res = await resume(req("POST", url), params);
    expect(res.status).toBe(404);
  });
});

/**
 * specs/083 T010 — contrat HTTP de `/api/atelier/projects/[id]/devis-erp`.
 *
 * Session obligatoire, scope décidé en base, mutation POST gardée par
 * `assertTrustedOrigin`. `getDevisErpStatus`/`syncDevisToErp` mockés — la
 * logique est couverte par `devis-erp.test.ts` ; ici on vérifie les gardes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { SCOPE } from "@/lib/kernel/types";
import { getDevisErpStatus, syncDevisToErp } from "@/lib/atelier/devis-erp";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/atelier/devis-erp", () => ({
  getDevisErpStatus: vi.fn(),
  syncDevisToErp: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const statusMock = vi.mocked(getDevisErpStatus);
const syncMock = vi.mocked(syncDevisToErp);

const TENANT = "tA";
const PID = "11111111-1111-4111-8111-111111111111";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace", name: "Espace", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function params() {
  return { params: Promise.resolve({ id: PID }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /devis-erp", () => {
  it("401 sans session", async () => {
    resolveAuthMock.mockRejectedValue(new Error("unauthorized"));
    const res = await GET(new NextRequest(`http://localhost/api/atelier/projects/${PID}/devis-erp`), params());
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("403 sans scope atelier:read", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([]));
    const res = await GET(new NextRequest(`http://localhost/api/atelier/projects/${PID}/devis-erp`), params());
    expect(res.status).toBe(403);
  });

  it("200 avec scope → statut des artefacts", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierRead]));
    statusMock.mockResolvedValue({ quote: "present", liaison: null, lastError: null });
    const res = await GET(new NextRequest(`http://localhost/api/atelier/projects/${PID}/devis-erp`), params());
    expect(res.status).toBe(200);
    const env = await res.json();
    expect(env.data.quote).toBe("present");
    expect(statusMock).toHaveBeenCalledWith(PID, { tenantId: TENANT, principalId: "pA" });
  });
});

describe("POST /devis-erp", () => {
  it("scope atelier:write requis", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierRead]));
    const req = new NextRequest(`http://localhost/api/atelier/projects/${PID}/devis-erp`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: "{}",
    });
    const res = await POST(req, params());
    expect(res.status).toBe(403);
    expect(syncMock).not.toHaveBeenCalled();
  });

  it("200 → résultat de sync propagé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierWrite]));
    syncMock.mockResolvedValue({ status: "already_synced", document: { id: "d", number: "DEV-1", status: "draft" } });
    const req = new NextRequest(`http://localhost/api/atelier/projects/${PID}/devis-erp`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: "{}",
    });
    const res = await POST(req, params());
    expect(res.status).toBe(200);
    const env = await res.json();
    expect(env.data.status).toBe("already_synced");
    expect(syncMock).toHaveBeenCalledWith(PID, { tenantId: TENANT, principalId: "pA" });
  });
});

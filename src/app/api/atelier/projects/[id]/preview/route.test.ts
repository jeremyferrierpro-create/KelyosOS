/**
 * specs/082 T011 — contrat HTTP de `/api/atelier/projects/[id]/preview`.
 * Gardes : session, scopes, origine sur mutation. `previewManager` mocké.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { SCOPE } from "@/lib/kernel/types";
import { previewManager } from "@/lib/atelier/preview";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/atelier/preview", () => ({
  previewManager: {
    status: vi.fn(async () => ({ state: "stopped", port: null, detail: null, url: null, installMs: null })),
    start: vi.fn(async () => ({ state: "installing", port: null, detail: null, url: null, installMs: null })),
    stop: vi.fn(async () => ({ state: "stopped", port: null, detail: null, url: null, installMs: null })),
    restart: vi.fn(async () => ({ state: "installing", port: null, detail: null, url: null, installMs: null })),
  },
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const mgr = vi.mocked(previewManager, true);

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
const params = () => ({ params: Promise.resolve({ id: PID }) });
const postReq = (body: unknown) => new NextRequest(`http://localhost/api/atelier/projects/${PID}/preview`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: "http://localhost" },
  body: JSON.stringify(body),
});

beforeEach(() => vi.clearAllMocks());

describe("GET /preview", () => {
  it("401 sans session", async () => {
    resolveAuthMock.mockRejectedValue(new Error("unauthorized"));
    const res = await GET(new NextRequest(`http://localhost/api/atelier/projects/${PID}/preview`), params());
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
  it("200 → état réel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierRead]));
    const res = await GET(new NextRequest(`http://localhost/api/atelier/projects/${PID}/preview`), params());
    expect(res.status).toBe(200);
    const env = await res.json();
    expect(env.data.state).toBe("stopped");
  });
});

describe("POST /preview", () => {
  it("403 sans atelier:write", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierRead]));
    const res = await POST(postReq({ action: "start" }), params());
    expect(res.status).toBe(403);
  });
  it("start → installing immédiat", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierWrite]));
    const res = await POST(postReq({ action: "start" }), params());
    expect(res.status).toBe(200);
    const env = await res.json();
    expect(env.data.state).toBe("installing");
    expect(mgr.start).toHaveBeenCalledWith(`${TENANT}:pA:${PID}`, PID, TENANT, "pA");
  });
  it("action invalide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierWrite]));
    const res = await POST(postReq({ action: "hack" }), params());
    expect(res.status).toBe(400);
  });
  it("stop → stopped", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.atelierWrite]));
    const res = await POST(postReq({ action: "stop" }), params());
    expect(res.status).toBe(200);
    expect(mgr.stop).toHaveBeenCalled();
  });
});

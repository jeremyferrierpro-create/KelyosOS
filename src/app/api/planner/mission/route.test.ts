/**
 * Feature 012 (#06) — non-régression + opt-in de `POST /api/planner/mission` (T031).
 *
 * `resolveAuth`, `planMission` et `resolveContext` sont mockés pour observer la
 * **frontière** : par défaut (useContext absent/faux) la route est **inchangée**
 * (aucun appel contexte, `context` non transmis). L'opt-in transperce le bloc à
 * `planMission` ; un échec de résolution **dégrade** sans contexte (rien d'inventé).
 * Le jeu d'outils admissibles n'est jamais élargi par le contexte (P041).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { planMission } from "@/lib/planner/planner";
import { resolveContext } from "@/lib/context/context-service";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/planner/planner", () => ({ planMission: vi.fn() }));
vi.mock("@/lib/context/context-service", () => ({ resolveContext: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const planMissionMock = vi.mocked(planMission);
const resolveContextMock = vi.mocked(resolveContext);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

const fakePlan = {
  origin: "ollama",
  rationale: "r",
  steps: [{ id: "s1", tool: "write_file", args: {}, dependsOn: [], engineHint: undefined }],
  limits: {},
  rejectedTools: [],
};

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/planner/mission", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  planMissionMock.mockReset();
  resolveContextMock.mockReset();
  planMissionMock.mockResolvedValue(fakePlan as never);
});

describe("POST /api/planner/mission — opt-in contexte (#06) + non-régression", () => {
  it("gouvernance : exige mission:write + tool:execute → 403 si absent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(post({ goal: "site vitrine" }));
    expect(res.status).toBe(403);
    expect(planMissionMock).not.toHaveBeenCalled();
  });

  it("auth refusée → fail-closed (401)", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(post({ goal: "site vitrine" }));
    expect(res.status).toBe(401);
    expect(planMissionMock).not.toHaveBeenCalled();
  });

  it("défaut (useContext absent) → AUCUN resolveContext ; context non transmis ; contextApplied false", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    const res = await POST(post({ goal: "site vitrine" }));
    expect(res.status).toBe(200);
    expect(resolveContextMock).not.toHaveBeenCalled();
    const deps = planMissionMock.mock.calls[0][1] as { context?: string };
    expect(deps.context).toBeUndefined();
    const body = await res.json();
    expect(body.data.contextApplied).toBe(false);
  });

  it("useContext:false → comportement identique au défaut (inchangé)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    const res = await POST(post({ goal: "site vitrine", useContext: false }));
    expect(resolveContextMock).not.toHaveBeenCalled();
    expect((planMissionMock.mock.calls[0][1] as { context?: string }).context).toBeUndefined();
    expect((await res.json()).data.contextApplied).toBe(false);
  });

  it("useContext:true + contexte résolu → bloc transpercé à planMission ; contextApplied true", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    resolveContextMock.mockResolvedValue({
      empty: false, truncated: false, usedTokens: 50,
      fragments: [{ origin: "document", text: "t", score: 0.5, documentId: "d", chunkIndex: 0, sourceLabel: "a.txt" }],
      contextBlock: "CADRE\nfragment\nFIN",
    });
    const res = await POST(post({ goal: "site vitrine", useContext: true }));
    expect(res.status).toBe(200);
    expect(resolveContextMock).toHaveBeenCalledTimes(1);
    expect((resolveContextMock.mock.calls[0][0] as { tenantId: string }).tenantId).toBe("tA");
    expect((planMissionMock.mock.calls[0][1] as { context?: string }).context).toBe("CADRE\nfragment\nFIN");
    expect((await res.json()).data.contextApplied).toBe(true);
  });

  it("useContext:true + contexte vide → PAS de bloc (context undefined) ; contextApplied false", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    resolveContextMock.mockResolvedValue({ empty: true, truncated: false, usedTokens: 0, fragments: [], contextBlock: "" });
    const res = await POST(post({ goal: "site vitrine", useContext: true }));
    expect((planMissionMock.mock.calls[0][1] as { context?: string }).context).toBeUndefined();
    expect((await res.json()).data.contextApplied).toBe(false);
  });

  it("useContext:true + échec de résolution → DÉGRADATION sans contexte (rien d'inventé)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    resolveContextMock.mockRejectedValue(KernelError.unavailable("indisponible"));
    const res = await POST(post({ goal: "site vitrine", useContext: true }));
    expect(res.status).toBe(200);
    expect((planMissionMock.mock.calls[0][1] as { context?: string }).context).toBeUndefined();
    expect((await res.json()).data.contextApplied).toBe(false);
  });

  it("le contexte n'élargit JAMAIS les outils : planMission reçoit le MESME inventaire admissible (P041)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    resolveContextMock.mockResolvedValue({ empty: false, truncated: false, usedTokens: 5, fragments: [], contextBlock: "X" });
    await POST(post({ goal: "site vitrine", useContext: true }));
    const toolsWithCtx = (planMissionMock.mock.calls[0][1] as { tools: unknown[] }).tools;
    planMissionMock.mockClear();
    await POST(post({ goal: "site vitrine", useContext: false }));
    const toolsNoCtx = (planMissionMock.mock.calls[0][1] as { tools: unknown[] }).tools;
    expect(toolsWithCtx).toEqual(toolsNoCtx);
  });
});

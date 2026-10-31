/**
 * Feature 010 (#02) — contrat HTTP de la route RÉELLE `/api/runtime/decision/explain` (T022).
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` reste RÉEL : on
 * fige donc la garderie d'accès. La route est **STRICTEMENT en lecture** : aucune exécution,
 * aucune mutation. `environment node`, aucune base (approbations `null` → high-risk n/a).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/runtime/decision/explain", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer x" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
});

describe("POST /api/runtime/decision/explain (route réelle)", () => {
  it("exige runtime:read → 403 si absent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.toolExecute]));
    const res = await POST(post({ tool: "system.info" }));
    expect(res.status).toBe(403);
  });

  it("auth refusée en amont → fail-closed (401/503), aucune décision rendue", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(post({ tool: "system.info" }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.data).toBeUndefined();
  });

  it("corps absent → invalid_input 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead, SCOPE.toolExecute]));
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_input");
  });

  it("system.info → 200, enveloppe ok + decision, ordre canonique des facteurs", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead, SCOPE.toolExecute]));
    const res = await POST(post({ tool: "system.info" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.decision.outcome).toBe("allowed");
    expect(body.data.decision.factors.map((f: { code: string }) => f.code)).toEqual([
      "engine_resolution", "scope", "risk_tier", "approval",
    ]);
    expect(body.data.decision.traceHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("outil hors enum inconnu → denied (aucun crash, trace produite)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead, SCOPE.toolExecute]));
    const res = await POST(post({ tool: "outil.fantome" }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.decision.outcome).toBe("denied");
  });

  it("sortie ASSAINIE : ni args, ni empreinte, ni identifiants internes ne transitent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead, SCOPE.toolExecute, SCOPE.missionWrite]));
    const secret = "CONTENU-PRIVE-NE-JAMAIS-RENDU";
    const res = await POST(post({ tool: "file.write", missionId: "m1", args: { subpath: "out/a.txt", content: secret } }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(secret);
    expect(text).not.toMatch(/"argsHash"/);
    expect(text).not.toMatch(/"requestedBy"/);
    expect(text).not.toMatch(/"decidedBy"/);
    expect(text).not.toMatch(/"tokenHash"/);
    expect(text).not.toMatch(/"content"/);
  });

  it("la route n'expose QUE POST (aucune méthode de mutation)", () => {
    expect(typeof route.POST).toBe("function");
    for (const m of ["GET", "PUT", "PATCH", "DELETE"]) {
      expect((route as Record<string, unknown>)[m]).toBeUndefined();
    }
  });
});

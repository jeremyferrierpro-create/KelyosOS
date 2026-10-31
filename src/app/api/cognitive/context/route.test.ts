/**
 * Feature 012 (#06) — contrat HTTP de la route RÉELLE `POST /api/cognitive/context` (T021, lecture).
 *
 * `resolveAuth` mocké (AuthContext injecté) mais `requireScope` RÉEL ; `resolveContext`
 * mocké. Vérifie le scope de LECTURE, l'assainissement, les bornes et l'enveloppe —
 * pas la délégation #22/#05 (prouvée dans context-service.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { resolveContext } from "@/lib/context/context-service";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/context/context-service", () => ({ resolveContext: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const resolveContextMock = vi.mocked(resolveContext);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/cognitive/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  resolveContextMock.mockReset();
});

describe("POST /api/cognitive/context (route réelle, lecture)", () => {
  it("exige mission:read → 403 si absent, aucun resolveContext", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead]));
    const res = await POST(post({ query: "matcha" }));
    expect(res.status).toBe(403);
    expect(resolveContextMock).not.toHaveBeenCalled();
  });

  it("auth refusée → fail-closed (401), aucun resolveContext", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(post({ query: "matcha" }));
    expect(res.status).toBe(401);
    expect(resolveContextMock).not.toHaveBeenCalled();
  });

  it("corps invalide (query > 2000) → invalid_input 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(post({ query: "x".repeat(2001) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_input");
  });

  it("bornes : budgetTokens hors 100..8000 → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(post({ query: "q", budgetTokens: 50 }));
    expect(res.status).toBe(400);
    expect(resolveContextMock).not.toHaveBeenCalled();
  });

  it("bornes : include non-membre de {document,memory} → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(post({ query: "q", include: ["graphe"] }));
    expect(res.status).toBe(400);
    expect(resolveContextMock).not.toHaveBeenCalled();
  });

  it("contexte résolu → 200 ; tenantId du SERVEUR ; fragments tracés ; score/texte bornés", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    resolveContextMock.mockResolvedValue({
      empty: false,
      truncated: false,
      usedTokens: 120,
      fragments: [
        { origin: "memory", kind: "preference", tags: ["boisson"], text: "thé matcha".repeat(80), score: 0.91234567, documentId: "m1", chunkIndex: 0, sourceLabel: "memory:preference" },
      ],
      contextBlock: "CADRE\n--- [origin=memory ...]\nthé matcha\nFIN",
    });
    const res = await POST(post({ query: "matcha", maxItems: 5, tenantId: "SPOOFED" }));
    expect(res.status).toBe(200);
    expect((resolveContextMock.mock.calls[0][0] as { tenantId: string }).tenantId).toBe("tA");
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.empty).toBe(false);
    expect(body.data.fragments[0]).toMatchObject({ origin: "memory", kind: "preference", tags: ["boisson"], score: 0.9123 });
    expect(body.data.fragments[0].text.length).toBeLessThanOrEqual(400);
  });

  it("aucun contexte → empty honnête, fragments vides", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    resolveContextMock.mockResolvedValue({ empty: true, truncated: false, usedTokens: 0, fragments: [], contextBlock: "" });
    const res = await POST(post({ query: "rien" }));
    const body = await res.json();
    expect(body.data.empty).toBe(true);
    expect(body.data.fragments).toEqual([]);
  });

  it("sortie ASSAINIE : ni tenantId, ni embedding ne transitent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    resolveContextMock.mockResolvedValue({
      empty: false, truncated: false, usedTokens: 10,
      fragments: [{ origin: "document", text: "t", score: 0.5, documentId: "d", chunkIndex: 0, sourceLabel: "a.txt" }],
      contextBlock: "x",
    });
    const text = await (await POST(post({ query: "q" }))).text();
    expect(text).not.toMatch(/"tenantId"/);
    expect(text).not.toMatch(/"embedding"/);
  });

  it("la route n'expose QUE POST", () => {
    expect(typeof route.POST).toBe("function");
    for (const m of ["GET", "PUT", "PATCH", "DELETE"]) {
      expect((route as Record<string, unknown>)[m]).toBeUndefined();
    }
  });
});

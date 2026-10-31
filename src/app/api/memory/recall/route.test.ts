/**
 * Feature 011 (#05) — contrat HTTP de la route RÉELLE `POST /api/memory/recall` (T022, lecture).
 *
 * `resolveAuth` mocké (AuthContext injecté) mais `requireScope` RÉEL ; service mémoire mocké.
 * Vérifie le scope de LECTURE, l'assainissement, l'enveloppe — pas #22 (prouvé ailleurs).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { recallMemories } from "@/lib/memory/memory-service";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/memory/memory-service", () => ({ rememberMemory: vi.fn(), recallMemories: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const recallMock = vi.mocked(recallMemories);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/memory/recall", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  recallMock.mockReset();
});

describe("POST /api/memory/recall (route réelle, lecture)", () => {
  it("exige mission:read → 403 si absent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead]));
    const res = await POST(post({ query: "café" }));
    expect(res.status).toBe(403);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("auth refusée → fail-closed (401), aucun rappel", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(post({ query: "café" }));
    expect(res.status).toBe(401);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("corps invalide (query > 2000) → invalid_input 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(post({ query: "x".repeat(2001) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_input");
  });

  it("rappel → 200 + entrées typées + empty ; tenantId du serveur ; score/texte bornés", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    recallMock.mockResolvedValue({
      empty: false,
      entries: [
        { ref: "abc123", kind: "preference", tags: ["cafe"], text: "sans sucre", score: 0.91234567, documentId: "d1", chunkIndex: 0 },
      ],
    });
    const res = await POST(post({ query: "café", k: 3, tenantId: "SPOOFED" }));
    expect(res.status).toBe(200);
    expect((recallMock.mock.calls[0][0] as { tenantId: string }).tenantId).toBe("tA");
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.empty).toBe(false);
    expect(body.data.entries[0]).toMatchObject({ kind: "preference", tags: ["cafe"], score: 0.9123 });
  });

  it("rappel sans résultat → empty honnête, entries vides", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    recallMock.mockResolvedValue({ empty: true, entries: [] });
    const res = await POST(post({ query: "rien" }));
    const body = await res.json();
    expect(body.data.empty).toBe(true);
    expect(body.data.entries).toEqual([]);
  });

  it("sortie ASSAINIE : ni tenantId, ni embedding ne transitent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    recallMock.mockResolvedValue({ empty: false, entries: [{ ref: "r", kind: "note", tags: [], text: "t", score: 0.5, documentId: "d", chunkIndex: 0 }] });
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

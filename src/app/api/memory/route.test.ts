/**
 * Feature 011 (#05) — contrat HTTP de la route RÉELLE `POST /api/memory` (T022, écriture).
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` reste RÉEL :
 * on fige la garderie d'accès. Le service mémoire est mocké (aucune base/cerveau requis) :
 * on vérifie le contrat d'admission + l'assainissement, pas #22 (prouvé ailleurs).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { rememberMemory } from "@/lib/memory/memory-service";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/memory/memory-service", () => ({ rememberMemory: vi.fn(), recallMemories: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const rememberMock = vi.mocked(rememberMemory);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/memory", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  rememberMock.mockReset();
});

describe("POST /api/memory (route réelle, écriture)", () => {
  it("exige missionWrite+toolExecute → 403 si scopes d'écriture absents", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(post({ content: "souvenir" }));
    expect(res.status).toBe(403);
    expect(rememberMock).not.toHaveBeenCalled();
  });

  it("auth refusée en amont → fail-closed (401), rien mémorisé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(post({ content: "souvenir" }));
    expect(res.status).toBe(401);
    expect((await res.json()).ok).toBe(false);
    expect(rememberMock).not.toHaveBeenCalled();
  });

  it("corps invalide (content vide) → invalid_input 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    const res = await POST(post({ content: "" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_input");
  });

  it("tenantId vient du SERVEUR (jamais du client) + 200 + enveloppe ok", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    rememberMock.mockResolvedValue({ memoryId: "m-1", ref: "abc", kind: "fact", tags: ["x"], chunksPersisted: 2, embeddingModel: "nomic-embed-text", embeddingDimension: 768 });
    const res = await POST(post({ content: "le ciel est bleu", kind: "fact", tags: ["x"], tenantId: "SPOOFED" }));
    expect(res.status).toBe(200);
    expect(rememberMock).toHaveBeenCalledTimes(1);
    const arg = rememberMock.mock.calls[0][0] as { tenantId: string };
    expect(arg.tenantId).toBe("tA"); // écrasé par le contexte serveur, jamais "SPOOFED"
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.memoryId).toBe("m-1");
    expect(body.data.kind).toBe("fact");
  });

  it("sortie ASSAINIE : ni tenantId, ni embedding ne transitent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite, SCOPE.toolExecute]));
    rememberMock.mockResolvedValue({ memoryId: "m-1", ref: "abc", kind: "note", tags: [], chunksPersisted: 1, embeddingModel: "nomic-embed-text", embeddingDimension: 768 });
    const res = await POST(post({ content: "confidentiel-ne-rendu-nulle-part" }));
    const text = await res.text();
    expect(text).not.toMatch(/"tenantId"/);
    expect(text).not.toMatch(/"embedding"/);
  });

  it("la route n'expose QUE POST (aucune méthode de mutation non gouvernée)", () => {
    expect(typeof route.POST).toBe("function");
    for (const m of ["GET", "PUT", "PATCH", "DELETE"]) {
      expect((route as Record<string, unknown>)[m]).toBeUndefined();
    }
  });
});

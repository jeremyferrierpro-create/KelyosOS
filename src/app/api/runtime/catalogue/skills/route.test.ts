/**
 * LOT 23 + LOT 24 + feature 046 — contrat HTTP RÉEL de `/api/runtime/catalogue/skills`.
 *
 * Trois familles d'invariants, **toutes conservées** par la reprise 046 :
 *  1. LOT 23 (défaut découvert en E2E) : le chemin imbriqué vit, répond 200 et non 404, et
 *     la frontière réseau ne fait transiter AUCUN champ interne (`path`/`scripts`/
 *     `provenance`, ni `.agent/skills`, ni chemin absolu Windows ou POSIX) ; le `count`
 *     reste aligné sur l'inventaire réel (37), sans invention.
 *  2. LOT 24 : seule `GET` est exposée (aucune méthode non prévue ne sert un payload non
 *     assaini).
 *  3. 046 (D-FK-02) : session + `runtime:read` — un anonyme ne reçoit **aucun** inventaire,
 *     même assaini (401), et un authentifié sans portée non plus (403).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import * as route from "./route";
import { SKILLS } from "@/lib/catalogue/skills";
import { resolveAuth } from "@/lib/kernel/auth";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));

const resolveAuthMock = vi.mocked(resolveAuth);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "atelier", name: "Atelier", isDemo: false, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "operateur", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(): NextRequest {
  return new NextRequest("http://localhost:3777/api/runtime/catalogue/skills");
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead]));
});

describe("GET /api/runtime/catalogue/skills — garde 046 (T018)", () => {
  it("sans session → 401 et AUCUN inventaire, même assaini", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await GET(req());
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain("skills");
  });

  it("session sans runtime:read → 403 nommant la portée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead, SCOPE.toolExecute]));
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain(SCOPE.runtimeRead);
  });
});

describe("GET /api/runtime/catalogue/skills — invariants LOT 23/24 (porteur autorisé)", () => {
  it("résout et renvoie 200 avec l'inventaire (non-404 : le chemin imbriqué vit)", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.skills)).toBe(true);
    expect(body.skills.length).toBeGreaterThan(0);
    expect(body.count).toBe(body.skills.length);
    // Le nombre reflète la source de vérité (SKILLS), sans invention.
    expect(body.skills.length).toBe(SKILLS.length);
  });

  it("ne fait JAMAIS transiter path / scripts / provenance à la frontière réseau", async () => {
    const res = await GET(req());
    const text = await res.text();
    expect(text).not.toMatch(/"path"\s*:/);
    expect(text).not.toMatch(/"scripts"\s*:/);
    expect(text).not.toMatch(/"provenance"\s*:/);
    expect(text).not.toMatch(/\.agent\/skills/);
    // Pas de chemin absolu Windows/POSIX dans le payload.
    expect(text).not.toMatch(/[A-Za-z]:\\\\/);
    expect(text).not.toMatch(/\/home\/[a-z]/i);
  });

  it("count aligné sur l'inventaire réel (37 skills, sans modification de l'inventaire)", async () => {
    const res = await GET(req());
    const body = await res.json();
    expect(body.count).toBe(SKILLS.length);
    expect(body.count).toBe(37);
  });

  it("LOT 24 : seule GET est exposée (les méthodes non prises en charge ne contournent pas le contrat)", () => {
    expect(typeof route.GET).toBe("function");
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
    expect((route as Record<string, unknown>).PATCH).toBeUndefined();
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
  });
});

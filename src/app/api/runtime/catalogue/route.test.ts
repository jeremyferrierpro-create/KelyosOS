/**
 * LOT 24 + feature 046 — contrat HTTP RÉEL de la route parent `/api/runtime/catalogue`.
 *
 * Verrouille la correction LOT 24 : la branche morte `skills` du `switch(segment)`
 * (qui renvoyait un `SKILLS` BRUT, non assaini) a été supprimée. L'App Router ne
 * route de toute façon ce fichier QUE pour le chemin exact `/api/runtime/catalogue`
 * (→ rapport de couverture).
 *
 * Trois familles d'invariants, toutes conservées par la reprise 046 :
 *  1. LOT 24 : le chemin réellement servi rend le rapport de couverture (29/37, non
 *     surévalués), un pathname imbriqué ne retombe JAMAIS sur une liste brute de skills,
 *     et seule `GET` est exposée.
 *  2. 046 (D-FK-02) : session + portée `runtime:read` — un anonyme ne reçoit **aucun**
 *     rapport (401), un authentifié sans portée non plus (403 nommant la portée).
 *  3. 046 : le payload de succès reste **top-level** (la vue lit `body.totals`, pas
 *     `body.data.totals`) — les refus, eux, passent par l'enveloppe gouvernée.
 *
 * Tests purs (environment node) : aucune base, aucun réseau, `resolveAuth` injecté.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import * as route from "./route";
import { ENGINES } from "@/lib/catalogue/engines";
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

function req(path: string): NextRequest {
  return new NextRequest(`http://localhost:3777${path}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead]));
});

describe("GET /api/runtime/catalogue — garde 046 (session + runtime:read)", () => {
  it("sans session → 401 et AUCUN rapport de couverture", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await GET(req("/api/runtime/catalogue"));
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain('"totals"');
    expect(text).not.toContain('"generatedAt"');
  });

  it("session sans runtime:read → 403 nommant la portée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead, SCOPE.toolExecute]));
    const res = await GET(req("/api/runtime/catalogue"));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain(SCOPE.runtimeRead);
  });
});

describe("GET /api/runtime/catalogue — LOT 24 (porteur autorisé)", () => {
  it("chemin réellement servi → 200 rapport de couverture (29/37, non surévalués)", async () => {
    const res = await GET(req("/api/runtime/catalogue"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.generatedAt).toBeTruthy();
    expect(body.totals.engines).toBe(ENGINES.length);
    expect(body.totals.skills).toBe(SKILLS.length);
  });

  it("branche `skills` morte supprimée : un pathname .../catalogue/skills ne renvoie PLUS de liste de skills", async () => {
    const res = await GET(req("/api/runtime/catalogue/skills"));
    expect(res.status).toBe(200);
    const body = await res.json();
    // On retombe sur la branche `default` (couverture), JAMAIS sur l'ancienne
    // liste brute `{ skills: SKILLS }` qui fuitait les champs internes.
    expect(body.skills).toBeUndefined();
    expect(body.totals).toBeTruthy();
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/"path"\s*:/);
    expect(text).not.toMatch(/"scripts"\s*:/);
    expect(text).not.toMatch(/"provenance"\s*:/);
  });

  it("payload de succès TOP-LEVEL : la vue lit `totals`, pas `data.totals`", async () => {
    const res = await GET(req("/api/runtime/catalogue"));
    const body = await res.json();
    expect(body.data).toBeUndefined();
    expect(body.totals).toBeTruthy();
  });

  it("seule GET est exposée (aucune méthode additionnelle ne contourne le contrat)", () => {
    expect(typeof route.GET).toBe("function");
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
    expect((route as Record<string, unknown>).PATCH).toBeUndefined();
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
  });
});

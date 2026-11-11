/**
 * LOT 24 + feature 046 — contrat HTTP RÉEL de `/api/runtime/engines`.
 *
 * Ce fichier conserve **les invariants LOT 24** (schéma de réponse compatible avec les
 * consommateurs, statuts issus des enums du catalogue sansNone élevé artificiellement,
 * aucun champ interne sensible, seule `GET` exposée) et y ajoute **FR-009** : la mort du
 * fail-open. Avant la vague, la branche `catch` répondait **200 + `authenticated:false`**
 * à un appelant sans session — une absence d'identité devenue succès apparent, en
 * contradiction avec le commentaire de la route. Le test qui figeait ce comportement
 * (« sans session → 200 non authentifié ») est donc **remplacé** par l'exigence inverse :
 * **401**, et aucune liste de moteurs.
 *
 * Le compte des moteurs n'est plus épinglé à 29 depuis une réponse *anonyme* : il est comparé
 * à `getEngineSummaries(scopes)` appelé dans le test, et le pin « 29 moteurs, aucun candidat
 * 29–60 inventé » reste porté par `catalogue/route.test.ts` (rapport de couverture).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import * as route from "./route";
import { getEngineSummaries } from "@/lib/kernel/catalogue-bridge";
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

const VALIDATION = new Set([
  "UNVALIDATED", "UNIT-PASSED", "INTEGRATION-PASSED", "E2E-PASSED",
  "PROVEN-LIVE", "CONTRACT-PROVEN", "NOT_PROVEN", "MISSING",
]);
const IMPLEMENTATION = new Set([
  "PLANNED", "SCAFFOLDED", "IMPLEMENTED", "INTEGRATED",
  "TESTED", "PROVEN", "BLOCKED", "DEPRECATED",
]);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "atelier-secret-slug", name: "Atelier", isDemo: false, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "jeremie@exemple.fr", kind: "human", scopes },
    session: { id: "s1", principalId: "t1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(): NextRequest {
  return new NextRequest("http://localhost:3777/api/runtime/engines");
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.runtimeRead]));
});

describe("GET /api/runtime/engines — fin du fail-open (046, FR-009)", () => {
  it("sans session → 401 : plus jamais 200 avec `authenticated:false`", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await GET(req());
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain("engines");
    expect(text).not.toContain("authenticated");
  });

  it("session expirée → 401 nommé, pas un 500", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Session expirée."));
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toContain("expirée");
  });

  it("session sans runtime:read → 403 nommant la portée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain(SCOPE.runtimeRead);
  });

  it("la réponse d'un porteur ne porte NI le slug du tenant NI le label du principal", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("atelier-secret-slug");
    expect(text).not.toContain("jeremie@exemple.fr");
    const body = JSON.parse(text);
    expect(body.principal).toBeUndefined();
    expect(body.tenant).toBeUndefined();
  });
});

describe("GET /api/runtime/engines — invariants LOT 24 (porteur autorisé)", () => {
  it("schéma de réponse compatible avec les consommateurs (LOT 22), moteurs = source du catalogue", async () => {
    const res = await GET(req());
    const body = await res.json();
    const expected = getEngineSummaries([SCOPE.runtimeRead]);
    expect(Array.isArray(body.engines)).toBe(true);
    expect(body.engines).toHaveLength(expected.length);
    expect(body.authenticated).toBe(true);
    expect(body.total).toBe(expected.length);
    expect(body.available).toBe(expected.filter((e) => e.canExecuteNow).length);
    for (const e of body.engines) {
      for (const key of [
        "id", "name", "family", "implementationStatus", "validationStatus",
        "toolCount", "skillCount", "canExecuteNow", "description",
        "responsibilities", "dependencies", "limitations",
      ]) {
        expect(e).toHaveProperty(key);
      }
    }
  });

  it("les statuts ne sont PAS artificiellement élevés (valeurs d'enum réelles)", async () => {
    const res = await GET(req());
    const body = await res.json();
    for (const e of body.engines) {
      expect(VALIDATION.has(e.validationStatus)).toBe(true);
      expect(IMPLEMENTATION.has(e.implementationStatus)).toBe(true);
    }
  });

  it("aucun champ interne sensible ne transite (path/scripts/provenance/secret)", async () => {
    const res = await GET(req());
    const text = await res.text();
    expect(text).not.toMatch(/"path"\s*:/);
    expect(text).not.toMatch(/"scripts"\s*:/);
    expect(text).not.toMatch(/"provenance"\s*:/);
    expect(text).not.toMatch(/"secret"/i);
  });

  it("la route n'expose QUE GET (les méthodes non prises en charge ne contournent pas le contrat)", () => {
    expect(typeof route.GET).toBe("function");
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
    expect((route as Record<string, unknown>).PATCH).toBeUndefined();
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
  });

  it("le commentaire de la route et son code disent la même chose (FR-009)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/api/runtime/engines/route.ts", "utf8");
    // Forme d'OBJET LITTÉRAL : le fail-open écrivait `authenticated: false` dans le payload.
    // (La prose du commentaire a le droit de nommer ce qui est mort.)
    expect(src).not.toMatch(/authenticated:\s*false\s*[,}]/);
    expect(src).toContain("requireScope(auth.principal, SCOPE.runtimeRead)");
  });
});

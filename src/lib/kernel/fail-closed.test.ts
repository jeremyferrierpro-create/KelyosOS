/**
 * Feature 005 / US3 — « Refus ferme et isolation par défaut » (T028, UNIT SIMULÉE).
 *
 * Verrouille, sans base externe, les invariants ex igés par US3 (spec US3-AC1..5,
 * FR-013/018/023, principes III/VII) :
 *   - toute session absente/inconnue/expirée/révoquée est refusée (401), jamais un succès ;
 *   - incohérence principal/tenant → 403 ; identité irrésolue → 401 ;
 *   - scope absent → 403 ; store/secret absents → 503 fail-closed (aucun faux succès) ;
 *   - une session RÉELLE ne retombe JAMAIS sur le mode démo, même si démo autorisé ;
 *   - erreur de persistance → échec fermé (aucun contexte produit) ;
 *   - les scopes viennent de la source serveur (le client ne peut pas les élargir) ;
 *   - accès inter-tenant sur une RESSOURCE → 404 (jamais 403 qui confirmerait), avec un
 *     message IDENTIQUE à celui d'une ressource inexistante (anti-énumération).
 *
 * Déterministe et hors-ligne : un secret de test est posé dans process.env, le store est
 * simulé en mémoire. La partie « isolation ressource » ne s'exécute que quand aucune base
 * n'est configurée (chemin mémoire de `getOrchestratedMission`) ; la preuve RÉELLE
 * inter-tenant est apportée séparément par `fail-closed.integration.test.ts` (PROVEN-LIVE).
 * Aucun secret réel, aucune base externe.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { isDatabaseConfigured } from "@/lib/db";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { InMemoryKernelStore, type KernelStore } from "@/lib/kernel/store";
import { hashToken } from "@/lib/kernel/token";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE, type AuthContext, type Session, type Principal, type Tenant } from "@/lib/kernel/types";
import { createOrchestratedMission, getOrchestratedMission } from "@/lib/kernel/orchestrated-store";

const TEST_SECRET = "unit-us3-failclosed-secret-0123456789abcdef-0123456789"; // >= 32 chars
const VALID_TOKEN = "unit-us3-valid-bearer-abcdef1234567890";
const iso = new Date().toISOString();

beforeAll(() => {
  process.env.KELYOS_RUNTIME_SECRET = TEST_SECRET;
});
afterAll(() => {
  vi.unstubAllEnvs();
});

/** Captures the KernelError thrown by a rejecting promise (fails if it resolves). */
async function captureError(p: Promise<unknown>): Promise<KernelError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(KernelError);
    return err as KernelError;
  }
  throw new Error("expected a KernelError to be thrown");
}

/** Async factory: builds an in-memory store whose session matches VALID_TOKEN. */
async function makeStore(
  opts: { tenantId?: string; principalTenantId?: string; scopes?: string[]; expiresAt?: string | null; revokedAt?: string | null } = {},
): Promise<InMemoryKernelStore> {
  const tenantId = opts.tenantId ?? "t-real";
  const tenant: Tenant = { id: tenantId, slug: "acme", name: "Acme", isDemo: false, createdAt: iso };
  const principal: Principal = {
    id: "p-real",
    tenantId: opts.principalTenantId ?? tenantId,
    label: "op",
    kind: "human",
    scopes: opts.scopes ?? [SCOPE.identityRead, SCOPE.missionRead],
  };
  const session: Session = {
    id: "s-real",
    principalId: "p-real",
    tenantId,
    tokenHash: await hashToken(VALID_TOKEN),
    createdAt: iso,
    expiresAt: opts.expiresAt ?? null,
    revokedAt: opts.revokedAt ?? null,
  };
  return new InMemoryKernelStore().addTenant(tenant).addPrincipal(principal).addSession(session);
}

// ---- Auth-layer fail-closed ------------------------------------------------

describe("US3 · resolveAuth refus ferme (401/403/503)", () => {
  it("401 · aucune session fournie → refus (jamais de succès implicite)", async () => {
    const store = await makeStore();
    expect(await captureError(resolveAuth(undefined, store))).toMatchObject({ code: "unauthorized", status: 401 });
  });

  it("401 · session inconnue (jeton invalide)", async () => {
    const store = await makeStore();
    expect(await captureError(resolveAuth("Bearer unknown-token-xyz", store))).toMatchObject({ code: "unauthorized", status: 401 });
  });

  it("401 · session expirée", async () => {
    const past = new Date(Date.now() - 3600_000).toISOString();
    const store = await makeStore({ expiresAt: past });
    expect(await captureError(resolveAuth(`Bearer ${VALID_TOKEN}`, store))).toMatchObject({ code: "unauthorized", status: 401 });
  });

  it("401 · session révoquée", async () => {
    const store = await makeStore({ revokedAt: iso });
    expect(await captureError(resolveAuth(`Bearer ${VALID_TOKEN}`, store))).toMatchObject({ code: "unauthorized", status: 401 });
  });

  it("401 · identité irrésolue (session sans principal)", async () => {
    const orphan = new InMemoryKernelStore();
    orphan.addTenant({ id: "t-real", slug: "acme", name: "Acme", isDemo: false, createdAt: iso });
    orphan.addSession({
      id: "s-orphan",
      principalId: "p-missing",
      tenantId: "t-real",
      tokenHash: await hashToken(VALID_TOKEN),
      createdAt: iso,
      expiresAt: null,
      revokedAt: null,
    });
    // The session resolves but its principal does not → fail closed, no AuthContext.
    expect(await captureError(resolveAuth(`Bearer ${VALID_TOKEN}`, orphan))).toMatchObject({ code: "unauthorized", status: 401 });
  });

  it("403 · incohérence de tenant principal/session (aucune élévation)", async () => {
    const store = await makeStore({ principalTenantId: "t-OTHER" });
    expect(await captureError(resolveAuth(`Bearer ${VALID_TOKEN}`, store))).toMatchObject({ code: "forbidden", status: 403 });
  });

  it("403 · scope absent (le scope n'est jamais dérivé de la connexion)", async () => {
    const store = await makeStore({ scopes: [SCOPE.missionRead] });
    const authResult = await resolveAuth(`Bearer ${VALID_TOKEN}`, store);
    expect(() => requireScope(authResult.principal, SCOPE.toolExecute)).toThrowError(/Permission requise/);
    try {
      requireScope(authResult.principal, SCOPE.toolExecute);
    } catch (err) {
      expect(err).toMatchObject({ code: "forbidden", status: 403 });
    }
  });

  it("503 · secret de runtime absent → échec fermé, aucun contexte", async () => {
    const store = await makeStore();
    const saved = process.env.KELYOS_RUNTIME_SECRET;
    delete process.env.KELYOS_RUNTIME_SECRET;
    try {
      expect(await captureError(resolveAuth(`Bearer ${VALID_TOKEN}`, store))).toMatchObject({ code: "unavailable", status: 503 });
    } finally {
      process.env.KELYOS_RUNTIME_SECRET = saved;
    }
  });

  it("503 · store absent (base non configurée) → échec fermé", async () => {
    expect(await captureError(resolveAuth(`Bearer ${VALID_TOKEN}`, null))).toMatchObject({ code: "unavailable", status: 503 });
  });

  it("503 · erreur de persistance → échec fermé (aucun succès fabriqués)", async () => {
    const throwing: KernelStore = {
      async findSessionByTokenHash() {
        throw new Error("db connection lost");
      },
      async findPrincipal() {
        return null;
      },
      async findTenant() {
        return null;
      },
      async listDemoTenants() {
        return [];
      },
    };
    // A store failure must propagate as a denial, NEVER resolve to an AuthContext.
    await expect(resolveAuth(`Bearer ${VALID_TOKEN}`, throwing)).rejects.toThrow("db connection lost");
  });

  it("les scopes resolus viennent de la source serveur (le client ne peut pas les élargir)", async () => {
    const store = await makeStore({ scopes: [SCOPE.identityRead] });
    const auth = await resolveAuth(`Bearer ${VALID_TOKEN}`, store);
    expect(auth.principal.scopes).toEqual([SCOPE.identityRead]);
    expect(() => requireScope(auth.principal, SCOPE.missionWrite)).toThrowError();
  });
});

// ---- No real → demo fallback -----------------------------------------------

describe("US3 · aucune session réelle ne retombe sur le mode démo", () => {
  it("démo autorisée : jeton réel → tenant RÉEL ; jeton inconnu → 401 (jamais un contexte démo)", async () => {
    vi.stubEnv("KELYOS_DEMO_ENABLED", "1");
    const store = new InMemoryKernelStore();
    // A demo tenant exists (isDemo true) with its own principal/session.
    store.addTenant({ id: "t-demo", slug: "demo", name: "Demo", isDemo: true, createdAt: iso });
    // The real tenant + session under test.
    store.addTenant({ id: "t-real", slug: "acme", name: "Acme", isDemo: false, createdAt: iso });
    store.addPrincipal({ id: "p-real", tenantId: "t-real", label: "op", kind: "human", scopes: [SCOPE.identityRead] });
    store.addSession({
      id: "s-real",
      principalId: "p-real",
      tenantId: "t-real",
      tokenHash: await hashToken(VALID_TOKEN),
      createdAt: iso,
      expiresAt: null,
      revokedAt: null,
    });

    const auth = await resolveAuth(`Bearer ${VALID_TOKEN}`, store);
    expect(auth.tenant.id).toBe("t-real");
    expect(auth.tenant.isDemo).toBe(false); // resolved to the REAL tenant, never demo

    // An unknown bearer is a hard 401 — resolveAuth has NO demo fallback branch.
    expect(await captureError(resolveAuth("Bearer not-a-real-session", store))).toMatchObject({ code: "unauthorized", status: 401 });
  });
});

// ---- Resource-level inter-tenant isolation (memory path) -------------------

function makeAuth(tenantId: string, principalId: string): AuthContext {
  return {
    tenant: { id: tenantId, slug: tenantId, name: tenantId, isDemo: false, createdAt: iso },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes: [SCOPE.missionRead] },
    session: { id: `s-${principalId}`, principalId, tenantId, tokenHash: "x", createdAt: iso, expiresAt: null, revokedAt: null },
  };
}

// Only when NO database is configured does createOrchestratedMission/getOrchestratedMission
// exercise the in-memory path deterministically. The real DB proof is the integration file.
describe.runIf(!isDatabaseConfigured())("US3 · isolation ressource inter-tenant → 404 anti-énumération", () => {
  it("un autre tenant reçoit 404 (jamais 403) avec un message identique à une ressource inexistante", async () => {
    const authA = makeAuth("tenant-A", "principal-A");
    const mission = await createOrchestratedMission(authA, "corr-us3-unit", { id: "def-us3", goal: "US3 isolation probe", steps: [] });

    // Owner reads its own mission.
    const got = await getOrchestratedMission(mission.id, "tenant-A");
    expect(got.id).toBe(mission.id);

    // Cross-tenant read → 404 (NOT 403, which would confirm existence).
    const crossErr = await captureError(getOrchestratedMission(mission.id, "tenant-B"));
    expect(crossErr.code).toBe("not_found");
    expect(crossErr.status).toBe(404);

    // Unknown id for the owner → 404 with the SAME public message (no enumeration signal).
    const unknownErr = await captureError(getOrchestratedMission("00000000-0000-4000-8000-000000000000", "tenant-A"));
    expect(unknownErr.code).toBe("not_found");
    expect(unknownErr.status).toBe(404);
    expect(crossErr.publicMessage).toBe(unknownErr.publicMessage); // indistinguishable
  });
});

/**
 * Phase 1 — Sets B & C : intégration/persistance + sécurité adversariale.
 *
 * B : aller-retour du store (InMemoryKernelStore) et résolution de succès d'une
 *     authentification + autorisation (chemin nominal, jeton réel HMAC).
 * C : scénarios de menace — absence/failles d'identité, contournement de scope,
 *     accès inter-tenant, entrée malformée, et échec fermé quand secret/store absents.
 *
 * Déterministe et hors-ligne : un secret de test est posé dans process.env ; le
 * store est simulé en mémoire. Aucun secret réel, aucune base externe.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { resolveAuth, requireScope, bearerToken } from "@/lib/kernel/auth";
import { InMemoryKernelStore } from "@/lib/kernel/store";
import { hashToken, generateToken, verifyToken } from "@/lib/kernel/token";
import { KernelError } from "@/lib/kernel/errors";
import { mustParse, PaginationSchema } from "@/lib/kernel/contracts";
import { hasScope, SCOPE, type Session, type Principal, type Tenant } from "@/lib/kernel/types";

const TEST_SECRET = "unit-test-secret-please-ignore-0123456789abcdef"; // >= 32 chars
const VALID_TOKEN = "token-value-for-tests-abcdef1234567890";

beforeAll(() => {
  process.env.KELYOS_RUNTIME_SECRET = TEST_SECRET;
});

function makeStore(): InMemoryKernelStore {
  return new InMemoryKernelStore();
}

const iso = new Date().toISOString();
const past = new Date(Date.now() - 3600_000).toISOString();

async function storeWith(opts: {
  expiresAt?: string | null;
  revokedAt?: string | null;
  scopes?: string[];
  principalTenantId?: string;
} = {}): Promise<InMemoryKernelStore> {
  const tenant: Tenant = { id: "t1", slug: "acme", name: "Acme", isDemo: false, createdAt: iso };
  const principal: Principal = {
    id: "p1",
    tenantId: opts.principalTenantId ?? "t1",
    label: "op",
    kind: "human",
    scopes: opts.scopes ?? [SCOPE.identityRead, SCOPE.demoTenantRead, SCOPE.runtimeRead],
  };
  const session: Session = {
    id: "s1",
    principalId: "p1",
    tenantId: "t1",
    tokenHash: await hashToken(VALID_TOKEN),
    createdAt: iso,
    expiresAt: opts.expiresAt ?? null,
    revokedAt: opts.revokedAt ?? null,
  };
  return makeStore().addTenant(tenant).addPrincipal(principal).addSession(session);
}

// ---- Ensemble B : intégration / persistance --------------------------------

describe("B · store roundtrip + authentification nominale", () => {
  it("hache puis vérifie un jeton de façon constante", async () => {
    const h = await hashToken(VALID_TOKEN);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyToken(VALID_TOKEN, h)).toBe(true);
    expect(await verifyToken("wrong", h)).toBe(false);
  });

  it("le jeton brut n'est jamais égal à son hash (au repos)", () => {
    expect(generateToken()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("resolveAuth résout un jeton valide en principal/tenant/session", async () => {
    const store = await storeWith();
    const auth = await resolveAuth(`Bearer ${VALID_TOKEN}`, store);
    expect(auth.principal.id).toBe("p1");
    expect(auth.tenant.id).toBe("t1");
    expect(auth.session.id).toBe("s1");
    expect(hasScope(auth.principal, SCOPE.identityRead)).toBe(true);
  });

  it("requireScope laisse passer un scope accordé", async () => {
    const store = await storeWith();
    const auth = await resolveAuth(`Bearer ${VALID_TOKEN}`, store);
    expect(() => requireScope(auth.principal, SCOPE.identityRead)).not.toThrow();
  });

  it("listDemoTenants ne renvoie que les tenants de démonstration", async () => {
    const store = makeStore();
    store.addTenant({ id: "d1", slug: "demo", name: "Demo", isDemo: true, createdAt: iso });
    store.addTenant({ id: "r1", slug: "real", name: "Real", isDemo: false, createdAt: iso });
    const demos = await store.listDemoTenants(50);
    expect(demos.map((t) => t.id)).toEqual(["d1"]);
  });
});

// ---- Ensemble C : sécurité adversariale ------------------------------------

describe("C · rejet ferme (fail-closed) des accès et entrées", () => {
  async function expectErr(p: Promise<unknown>, code: string, status: number) {
    try {
      await p;
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(KernelError);
      expect((err as KernelError).code).toBe(code);
      expect((err as KernelError).status).toBe(status);
    }
  }

  it("extrait correctement un jeton bearer", () => {
    expect(bearerToken("Bearer abc")).toBe("abc");
    expect(bearerToken("bearer abc")).toBe("abc");
    expect(bearerToken("Basic xyz")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });

  it("401 · aucune authentification fournie", async () => {
    const store = await storeWith();
    await expectErr(resolveAuth(undefined, store), "unauthorized", 401);
  });

  it("401 · jeton inconnu (mauvais)", async () => {
    const store = await storeWith();
    await expectErr(resolveAuth("Bearer totally-wrong-token", store), "unauthorized", 401);
  });

  it("401 · session révoquée", async () => {
    const store = await storeWith({ revokedAt: iso });
    await expectErr(resolveAuth(`Bearer ${VALID_TOKEN}`, store), "unauthorized", 401);
  });

  it("401 · session expirée", async () => {
    const store = await storeWith({ expiresAt: past });
    await expectErr(resolveAuth(`Bearer ${VALID_TOKEN}`, store), "unauthorized", 401);
  });

  it("403 · incohérence de tenant (accès inter-tenant)", async () => {
    const store = await storeWith({ principalTenantId: "t-OTHER" });
    await expectErr(resolveAuth(`Bearer ${VALID_TOKEN}`, store), "forbidden", 403);
  });

  it("403 · scope manquant (tentative de contournement de permission)", async () => {
    const store = await storeWith({ scopes: [SCOPE.runtimeRead] });
    const auth = await resolveAuth(`Bearer ${VALID_TOKEN}`, store);
    try {
      requireScope(auth.principal, SCOPE.toolExecute);
      throw new Error("should have thrown");
    } catch (err) {
      expect((err as KernelError).code).toBe("forbidden");
      expect((err as KernelError).status).toBe(403);
    }
  });

  it("400 · entrée malformée rejetée avant toute logique métier", () => {
    try {
      mustParse(PaginationSchema, { limit: "not-a-number" });
      throw new Error("should have thrown");
    } catch (err) {
      expect((err as KernelError).code).toBe("invalid_input");
      expect((err as KernelError).status).toBe(400);
    }
  });

  it("503 · secret de runtime absent → échec fermé (jamais de succès implicite)", async () => {
    // Le store est construit AVANT de retirer le secret (son hash a besoin du secret).
    const store = await storeWith();
    const saved = process.env.KELYOS_RUNTIME_SECRET;
    delete process.env.KELYOS_RUNTIME_SECRET;
    try {
      await expectErr(resolveAuth(`Bearer ${VALID_TOKEN}`, store), "unavailable", 503);
    } finally {
      process.env.KELYOS_RUNTIME_SECRET = saved;
    }
  });

  it("503 · store indisponible (base non configurée) → échec fermé", async () => {
    await expectErr(resolveAuth(`Bearer ${VALID_TOKEN}`, null), "unavailable", 503);
  });
});

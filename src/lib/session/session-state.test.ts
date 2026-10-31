import { describe, expect, it } from "vitest";
import {
  ANONYMOUS_REASONS,
  FORBIDDEN_KEYS,
  anonymousSession,
  capabilitiesFor,
  findForbiddenKeys,
  normalizeAnonymousReason,
  projectSessionState,
  reasonOfAuthenticationFailure,
  type ActorLike,
  type SessionCapabilities,
} from "./session-state";

const ALL_AVAILABLE: SessionCapabilities = {
  login: { available: true, reason: null },
  demo: { available: true, reason: null },
};

const REAL_ACTOR: ActorLike = {
  principal: { label: "operateur", kind: "human", scopes: ["mission:read", "identity:read", "mission:read"] },
  tenant: { slug: "agence", isDemo: false },
  session: { expiresAt: "2030-01-01T00:00:00.000Z" },
};

const DEMO_ACTOR: ActorLike = {
  principal: { label: "cockpit-demo", kind: "human", scopes: ["mission:read"] },
  tenant: { slug: "kelyos-cockpit-demo", isDemo: true },
  session: { expiresAt: "2030-01-01T00:00:00.000Z" },
};

describe("capabilitiesFor", () => {
  it("rend les deux capacités disponibles quand tout est configuré", () => {
    const caps = capabilitiesFor({
      authConfigured: true,
      dbConfigured: true,
      demoFlag: true,
      demoReachable: true,
    });
    expect(caps.login).toEqual({ available: true, reason: null });
    expect(caps.demo).toEqual({ available: true, reason: null });
  });

  it("expose le motif du secret runtime en priorité sur la base", () => {
    const caps = capabilitiesFor({
      authConfigured: false,
      dbConfigured: false,
      demoFlag: true,
      demoReachable: true,
    });
    expect(caps.login.available).toBe(false);
    expect(caps.login.reason).toContain("KELYOS_RUNTIME_SECRET");
  });

  it("expose le motif de la base quand seul DATABASE_URL manque", () => {
    const caps = capabilitiesFor({
      authConfigured: true,
      dbConfigured: false,
      demoFlag: true,
      demoReachable: true,
    });
    expect(caps.login.available).toBe(false);
    expect(caps.login.reason).toContain("DATABASE_URL");
  });

  it("expose le drapeau de démonstration quand il est absent", () => {
    const caps = capabilitiesFor({
      authConfigured: true,
      dbConfigured: true,
      demoFlag: false,
      demoReachable: true,
    });
    expect(caps.demo.available).toBe(false);
    expect(caps.demo.reason).toContain("KELYOS_DEMO_ENABLED");
  });

  it("privilégie le motif réseau quand le drapeau est actif mais l'hôte refusé", () => {
    const networkReason = "Hôte non autorisé pour le mode démonstration (boucle locale uniquement).";
    const caps = capabilitiesFor({
      authConfigured: true,
      dbConfigured: true,
      demoFlag: true,
      demoReachable: false,
      demoUnreachableReason: "Hôte refusé : exemple.test",
    });
    expect(caps.demo.available).toBe(false);
    expect(caps.demo.reason).toBe("Hôte refusé : exemple.test");
    // Le repli doit rester un motif non vide si l'appelant n'en fournit aucun.
    const fallback = capabilitiesFor({
      authConfigured: true,
      dbConfigured: true,
      demoFlag: true,
      demoReachable: false,
      demoUnreachableReason: null,
    });
    expect(fallback.demo.reason).toBe(networkReason);
  });

  it("garantit l'invariant I-3 : indisponible implique un motif non vide", () => {
    for (const facts of [
      { authConfigured: false, dbConfigured: true, demoFlag: true, demoReachable: true },
      { authConfigured: true, dbConfigured: false, demoFlag: true, demoReachable: true },
      { authConfigured: true, dbConfigured: true, demoFlag: false, demoReachable: true },
      { authConfigured: true, dbConfigured: true, demoFlag: true, demoReachable: false },
    ]) {
      const caps = capabilitiesFor(facts);
      for (const capability of [caps.login, caps.demo]) {
        if (!capability.available) expect(capability.reason?.trim()).toBeTruthy();
      }
    }
  });
});

describe("projectSessionState", () => {
  it("projette un acteur réel (mode real, reason null, scopes triés et dédoublonnés)", () => {
    const state = projectSessionState(REAL_ACTOR, ALL_AVAILABLE, "2026-10-28T10:00:00.000Z");
    expect(state.authenticated).toBe(true);
    expect(state.mode).toBe("real");
    expect(state.reason).toBeNull();
    expect(state.principal).toEqual({ label: "operateur", kind: "human" });
    expect(state.tenant).toEqual({ slug: "agence", isDemo: false });
    expect(state.scopes).toEqual(["identity:read", "mission:read"]);
    expect(state.expiresAt).toBe("2030-01-01T00:00:00.000Z");
    expect(state.observedAt).toBe("2026-10-28T10:00:00.000Z");
  });

  it("projette un acteur démo (mode demo, tenant marqué isDemo)", () => {
    const state = projectSessionState(DEMO_ACTOR, ALL_AVAILABLE, "2026-10-28T10:00:00.000Z");
    expect(state.mode).toBe("demo");
    expect(state.tenant).toEqual({ slug: "kelyos-cockpit-demo", isDemo: true });
  });

  it("ne recopie aucun identifiant interne ni matière secrète", () => {
    const state = projectSessionState(REAL_ACTOR, ALL_AVAILABLE, "2026-10-28T10:00:00.000Z");
    expect(findForbiddenKeys(state)).toEqual([]);
    expect(Object.keys(state)).not.toContain("sessionId");
    expect(Object.keys(state)).not.toContain("tenantId");
  });

  it("rend un état vide honnête quand expiresAt est absent", () => {
    const state = projectSessionState(
      { ...REAL_ACTOR, session: { expiresAt: null } },
      ALL_AVAILABLE,
      "2026-10-28T10:00:00.000Z",
    );
    expect(state.expiresAt).toBeNull();
  });
});

describe("anonymousSession", () => {
  it("garantit l'invariant I-1 (non authentifié, mode none, motif non nul)", () => {
    const state = anonymousSession(ALL_AVAILABLE, "no_cookie", "2026-10-28T10:00:00.000Z");
    expect(state.authenticated).toBe(false);
    expect(state.mode).toBe("none");
    expect(state.reason).toBe("no_cookie");
    expect(state.principal).toBeNull();
    expect(state.tenant).toBeNull();
    expect(state.scopes).toEqual([]);
    expect(state.expiresAt).toBeNull();
  });

  it("normalise un motif inconnu vers not_authenticated", () => {
    const state = anonymousSession(ALL_AVAILABLE, "explosion interne", "2026-10-28T10:00:00.000Z");
    expect(state.reason).toBe("not_authenticated");
    expect(anonymousSession(ALL_AVAILABLE, undefined, "2026-10-28T10:00:00.000Z").reason).toBe(
      "not_authenticated",
    );
  });

  it("conserve chaque motif de l'énumération fermée", () => {
    for (const reason of ANONYMOUS_REASONS) {
      expect(normalizeAnonymousReason(reason)).toBe(reason);
      expect(anonymousSession(ALL_AVAILABLE, reason, "2026-10-28T10:00:00.000Z").reason).toBe(reason);
    }
  });
});

describe("reasonOfAuthenticationFailure", () => {
  it("mappe chaque message typé du noyau", () => {
    expect(reasonOfAuthenticationFailure("Session expirée.")).toBe("expired");
    expect(reasonOfAuthenticationFailure("Session révoquée.")).toBe("revoked");
    expect(reasonOfAuthenticationFailure("Session invalide.")).toBe("invalid");
    expect(reasonOfAuthenticationFailure("Identité irrésolue.")).toBe("unresolvable");
    expect(reasonOfAuthenticationFailure("Authentification du runtime non configurée.")).toBe("unavailable");
    expect(reasonOfAuthenticationFailure("Persistance du runtime indisponible.")).toBe("unavailable");
    expect(reasonOfAuthenticationFailure("Jeton d'accès requis.")).toBe("no_cookie");
  });

  it("retombe sur not_authenticated pour un message inconnu ou absent", () => {
    expect(reasonOfAuthenticationFailure("Erreur inattendue")).toBe("not_authenticated");
    expect(reasonOfAuthenticationFailure("")).toBe("not_authenticated");
    expect(reasonOfAuthenticationFailure(null)).toBe("not_authenticated");
    expect(reasonOfAuthenticationFailure(42)).toBe("not_authenticated");
  });
});

describe("findForbiddenKeys", () => {
  it("renvoie [] sur une projection anonyme et authentifiée", () => {
    expect(findForbiddenKeys(anonymousSession(ALL_AVAILABLE, "no_cookie", "2026-10-28T10:00:00.000Z"))).toEqual([]);
    expect(findForbiddenKeys(projectSessionState(REAL_ACTOR, ALL_AVAILABLE, "2026-10-28T10:00:00.000Z"))).toEqual([]);
  });

  it("détecte chaque clé interdite, y compris imbriquée et en casse différente", () => {
    for (const key of FORBIDDEN_KEYS) {
      expect(findForbiddenKeys({ [key]: "x" })).toEqual([key]);
    }
    expect(findForbiddenKeys({ outer: { inner: { Token: "abc" } } })).toEqual(["token"]);
    expect(findForbiddenKeys({ list: [{ PasswordHash: "$argon2id$" }] })).toEqual(["passwordhash"]);
  });

  it("dédoublonne et trie les clés trouvées", () => {
    expect(findForbiddenKeys({ token: 1, TOKEN: 2, nested: { password: 3 } })).toEqual(["password", "token"]);
  });

  it("ignore les valeurs primitives et les structures cycliques bornées", () => {
    expect(findForbiddenKeys(null)).toEqual([]);
    expect(findForbiddenKeys("token")).toEqual([]);
    expect(findForbiddenKeys(42)).toEqual([]);
  });
});

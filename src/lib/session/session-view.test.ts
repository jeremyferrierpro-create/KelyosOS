/**
 * Feature 013 (P048) — modèle de vue de la session.
 *
 * Ces tests remplacent un `SessionMenu.test.tsx` : le dépôt n'a ni jsdom ni
 * @testing-library, et `vitest.config.ts` ne collecte que `*.test.ts`. Toute décision
 * d'affichage est donc sortie du composant et vérifiée ici.
 */
import { describe, expect, it } from "vitest";
import type { SessionState } from "./session-state";
import {
  anonymousReasonLabel,
  demoRowView,
  identityRows,
  loginFormView,
  sessionIndicator,
  truncateLabel,
} from "./session-view";

const AVAILABLE = { available: true, reason: null };
const DEMO_OFF = {
  available: false,
  reason: "Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production).",
};

function realState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    authenticated: true,
    mode: "real",
    principal: { label: "operateur", kind: "human" },
    tenant: { slug: "agence", isDemo: false },
    scopes: ["identity:read", "mission:read"],
    expiresAt: "2030-01-01T00:00:00.000Z",
    reason: null,
    capabilities: { login: AVAILABLE, demo: DEMO_OFF },
    observedAt: "2026-10-28T10:00:00.000Z",
    ...overrides,
  };
}

function anonymousState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    authenticated: false,
    mode: "none",
    principal: null,
    tenant: null,
    scopes: [],
    expiresAt: null,
    reason: "no_cookie",
    capabilities: { login: AVAILABLE, demo: DEMO_OFF },
    observedAt: "2026-10-28T10:00:00.000Z",
    ...overrides,
  };
}

describe("sessionIndicator", () => {
  it("anonyme → « Non connecté »", () => {
    const view = sessionIndicator(anonymousState(), "ready");
    expect(view.label).toBe("Non connecté");
    expect(view.tone).toBe("anonymous");
    expect(view.modeLabel).toBe("");
  });

  it("réel → libellé du principal + « · réel »", () => {
    const view = sessionIndicator(realState(), "ready");
    expect(view.label).toBe("operateur");
    expect(view.modeLabel).toBe("· réel");
    expect(view.tone).toBe("real");
  });

  it("démo → « · démo »", () => {
    const view = sessionIndicator(
      realState({ mode: "demo", principal: { label: "cockpit-demo", kind: "system" }, tenant: { slug: "kelyos-cockpit-demo", isDemo: true } }),
      "ready",
    );
    expect(view.modeLabel).toBe("· démo");
    expect(view.tone).toBe("demo");
  });

  it("lecture impossible → « État inconnu », JAMAIS « Non connecté »", () => {
    const view = sessionIndicator(null, "unknown");
    expect(view.label).toBe("État inconnu");
    expect(view.label).not.toBe("Non connecté");
    expect(view.tone).toBe("unknown");
  });

  it("erreur sans état → « État inconnu »", () => {
    expect(sessionIndicator(null, "error").label).toBe("État inconnu");
  });

  it("premier chargement → « Vérification… »", () => {
    expect(sessionIndicator(null, "loading").label).toBe("Vérification…");
  });

  it("affiche le motif d'anonymat en indice, pas le message du noyau", () => {
    const view = sessionIndicator(anonymousState({ reason: "expired" }), "ready");
    expect(view.hint).toBe("Session expirée.");
  });

  it("tronque un libellé trop long", () => {
    const long = "operateur-de-tenant-tres-long";
    const view = sessionIndicator(realState({ principal: { label: long, kind: "human" } }), "ready");
    expect(view.label.length).toBeLessThanOrEqual(18);
    expect(view.label.endsWith("…")).toBe(true);
  });
});

describe("loginFormView", () => {
  it("soumissible quand le serveur déclare la connexion disponible", () => {
    const view = loginFormView(anonymousState(), "ready");
    expect(view.canSubmit).toBe(true);
    expect(view.disabledReason).toBeNull();
    expect(view.passwordHelp).toContain("12");
  });

  it("non soumissible avec le motif SERVEUR verbatim quand la connexion est indisponible", () => {
    const reason = "KELYOS_RUNTIME_SECRET absent ou invalide (32 caractères minimum requis).";
    const view = loginFormView(
      anonymousState({ capabilities: { login: { available: false, reason }, demo: DEMO_OFF } }),
      "ready",
    );
    expect(view.canSubmit).toBe(false);
    expect(view.disabledReason).toBe(reason);
  });

  it("non soumissible pendant une requête en cours", () => {
    expect(loginFormView(anonymousState(), "loading").canSubmit).toBe(false);
  });

  it("non soumissible quand l'état est inconnu (aucune capacité fiable)", () => {
    const view = loginFormView(null, "unknown");
    expect(view.canSubmit).toBe(false);
    expect(view.disabledReason).toContain("inconnu");
  });
});

describe("demoRowView", () => {
  it("propose l'activation quand la démo est ouverte", () => {
    const view = demoRowView(anonymousState({ capabilities: { login: AVAILABLE, demo: AVAILABLE } }));
    expect(view.available).toBe(true);
    expect(view.label).toBe("Activer la démonstration");
    expect(view.reason).toBeNull();
  });

  it("rend le motif serveur VERBATIM quand la démo est fermée", () => {
    const view = demoRowView(anonymousState());
    expect(view.available).toBe(false);
    expect(view.reason).toBe(DEMO_OFF.reason);
  });

  it("fail-closed quand l'état est inconnu", () => {
    const view = demoRowView(null);
    expect(view.available).toBe(false);
    expect(view.reason).not.toBeNull();
  });
});

describe("identityRows", () => {
  it("affiche identité, espace, portées et expiration", () => {
    const rows = identityRows(realState());
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(byKey.principal).toBe("operateur (human)");
    expect(byKey.tenant).toBe("agence");
    expect(byKey.scopes).toBe("identity:read, mission:read");
    expect(byKey.expiresAt).toBe("2030-01-01T00:00:00.000Z");
  });

  it("marque l'espace de démonstration", () => {
    const rows = identityRows(
      realState({ mode: "demo", tenant: { slug: "kelyos-cockpit-demo", isDemo: true } }),
    );
    expect(rows.find((r) => r.key === "tenant")?.value).toContain("démo");
  });

  it("n'expose aucune valeur interne", () => {
    const flat = JSON.stringify(identityRows(realState({ mode: "demo", tenant: { slug: "kelyos-cockpit-demo", isDemo: true } })));
    expect(flat).not.toMatch(/tenant-/);
    expect(flat).not.toMatch(/principal-/);
    expect(flat).not.toMatch(/session-/);
    expect(flat).not.toMatch(/hash/i);
  });

  it("donne le motif pour un état anonyme", () => {
    const rows = identityRows(anonymousState({ reason: "revoked" }));
    expect(rows).toEqual([{ key: "reason", label: "Motif", value: "Session révoquée." }]);
  });

  it("est vide quand l'état est inconnu", () => {
    expect(identityRows(null)).toEqual([]);
  });
});

describe("helpers", () => {
  it("traduit chaque motif d'anonymat", () => {
    for (const reason of ["no_cookie", "not_authenticated", "expired", "revoked", "invalid", "unresolvable", "unavailable"] as const) {
      expect(anonymousReasonLabel(reason).length).toBeGreaterThan(3);
    }
    expect(anonymousReasonLabel(null)).toBe("Session absente.");
  });

  it("truncateLabel laisse intact un libellé court", () => {
    expect(truncateLabel("operateur")).toBe("operateur");
    expect(truncateLabel("  operateur  ")).toBe("operateur");
  });
});

/**
 * Porte de session d'exécution — tests du module PUR `session-gate`.
 *
 * Verrouille le comportement mesuré en navigateur le 30/10/2026 : sans
 * `KELYOS_DEMO_ENABLED`, les six voies du cockpit échouaient `forbidden` ALORS MÊME
 * qu'une session réelle existait. Les cas ci-dessous sont exactement les quatre
 * situations observables, et chacun énonce la règle de gouvernance qu'il préserve.
 */
import { describe, it, expect } from "vitest";
import type { SessionState } from "./session-state";
import {
  decideSessionGate,
  missingScopesOf,
  sessionRequiredMessage,
  SESSION_REFUSAL_CODES,
  type SessionGateRequirement,
} from "./session-gate";

const REQ: SessionGateRequirement = {
  action: "exécuter une mission gouvernée",
  scopes: ["mission:read", "mission:write", "tool:execute"],
};

function state(over: Partial<SessionState> = {}): SessionState {
  return {
    authenticated: false,
    mode: "none",
    principal: null,
    tenant: null,
    scopes: [],
    expiresAt: null,
    reason: "no_cookie",
    capabilities: {
      login: { available: true, reason: null },
      demo: { available: false, reason: "Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production)." },
    },
    observedAt: "2026-10-30T00:00:00.000Z",
    ...over,
  };
}

describe("decideSessionGate — la session réelle passe AVANT la démonstration", () => {
  it("session réelle portant les portées : aucune émission de cookie, aucune démo", () => {
    const gate = decideSessionGate(
      state({
        authenticated: true,
        mode: "real",
        principal: { label: "Jérémie", kind: "human" },
        tenant: { slug: "kelyos-jeremy", isDemo: false },
        scopes: [...REQ.scopes],
        reason: null,
      }),
      REQ,
    );
    expect(gate).toEqual({ kind: "use-existing", mode: "real" });
  });

  it("session RÉELLE sans les portées → refus NOMMÉ, jamais un repli démo silencieux", () => {
    // C'est le cas réel mesuré : le compte provisionné par défaut ne porte que des
    // portées de lecture. Le refuser en disant QUELLE portée manque est la seule
    // issue honnête — élargir ici serait une escalade de privilège côté client.
    const gate = decideSessionGate(
      state({
        authenticated: true,
        mode: "real",
        principal: { label: "Jérémie", kind: "human" },
        tenant: { slug: "kelyos-jeremy", isDemo: false },
        scopes: ["identity:read", "mission:read"],
        reason: null,
      }),
      REQ,
    );
    expect(gate.kind).toBe("refused");
    if (gate.kind !== "refused") return;
    expect(gate.code).toBe("insufficient_scope");
    expect(gate.message).toContain("mission:write");
    expect(gate.message).toContain("tool:execute");
    expect(gate.message).not.toContain("mission:read"); // déjà accordée : pas rappelée
  });

  it("les portées déjà accordées ne sont jamais rappelées dans le refus (bruit)", () => {
    const gate = decideSessionGate(
      state({ authenticated: true, mode: "real", scopes: [...REQ.scopes, "extra:read"], reason: null }),
      REQ,
    );
    expect(gate.kind).toBe("use-existing");
  });
});

describe("decideSessionGate — la démonstration reste un repli DÉCLARÉ", () => {
  it("anonyme + démo déclarée disponible → activation de la démo", () => {
    const gate = decideSessionGate(
      state({
        capabilities: { login: { available: true, reason: null }, demo: { available: true, reason: null } },
      }),
      REQ,
    );
    expect(gate).toEqual({ kind: "activate-demo" });
  });

  it("anonyme + démo désactivée → refus qui DIT pourquoi et où entrer", () => {
    const gate = decideSessionGate(state(), REQ);
    expect(gate.kind).toBe("refused");
    if (gate.kind !== "refused") return;
    expect(gate.code).toBe("session_required");
    // Le motif serveur est conservé (pas de reformulation inventée) + la voie d'entrée.
    expect(gate.message).toContain("KELYOS_DEMO_ENABLED");
    expect(gate.message).toContain("barre de menus");
  });

  it("session expirée : le refus nomme l'expiration, pas un générique « déconnecté »", () => {
    const gate = decideSessionGate(state({ reason: "expired" }), REQ);
    expect(gate.kind === "refused" && gate.message).toContain("Session expirée");
  });

  it("session révoquée : idem, motif distinct", () => {
    const gate = decideSessionGate(state({ reason: "revoked" }), REQ);
    expect(gate.kind === "refused" && gate.message).toContain("Session révoquée");
  });
});

describe("decideSessionGate — état illisible n'est PAS une déconnexion", () => {
  it("null → refus typé state_unreadable, et JAMAIS une activation de démo", () => {
    // Émettre un cookie de démonstration sur une lecture qui a échoué reviendrait à
    // décider de l'identité depuis le client. Interdit.
    const gate = decideSessionGate(null, REQ);
    expect(gate).toMatchObject({ kind: "refused", code: "state_unreadable" });
  });
});

describe("helpers", () => {
  it("missingScopesOf préserve l'ordre demandé et exclut ce qui est accordé", () => {
    expect(missingScopesOf(["b", "a"], ["a", "b", "c"])).toEqual(["c"]);
    expect(missingScopesOf([], ["x"])).toEqual(["x"]);
    expect(missingScopesOf(["x", "x"], ["x"])).toEqual([]);
  });

  it("chaque motif d'anonymat fermé produit une consigne exploitable", () => {
    for (const reason of ["no_cookie", "not_authenticated", "expired", "revoked", "invalid", "unresolvable", "unavailable"]) {
      const message = sessionRequiredMessage(reason);
      expect(message.length).toBeGreaterThan(20);
      expect(message).not.toMatch(/undefined|null/);
    }
    expect(sessionRequiredMessage("motif-inconnu-du-serveur").length).toBeGreaterThan(20);
  });

  it("les codes de refus sont une énumération fermée (l'écran les traduit, ne les compare pas)", () => {
    expect(SESSION_REFUSAL_CODES).toEqual(["session_required", "insufficient_scope", "state_unreadable"]);
  });
});

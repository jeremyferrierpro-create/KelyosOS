/**
 * Feature 013 (P048) — validation fail-closed de la projection d'état de session.
 *
 * Ces tests tournent en environnement `node` : ils ne dépendent ni du navigateur ni
 * de React. Ils verrouillent la seule chose qui compte ici : une réponse serveur
 * douteuse ne doit JAMAIS devenir « non connecté » ni « connecté ».
 */
import { describe, expect, it } from "vitest";
import { parseSessionState } from "./sessionClient";
import type { SessionState } from "./session-state";

const CAPS = {
  login: { available: true, reason: null },
  demo: { available: false, reason: "Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production)." },
};

function realState(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    authenticated: true,
    mode: "real",
    principal: { label: "operateur", kind: "human" },
    tenant: { slug: "agence", isDemo: false },
    scopes: ["identity:read", "mission:read"],
    expiresAt: "2030-01-01T00:00:00.000Z",
    reason: null,
    capabilities: CAPS,
    observedAt: "2026-10-28T10:00:00.000Z",
    ...overrides,
  };
}

function anonymousState(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    authenticated: false,
    mode: "none",
    principal: null,
    tenant: null,
    scopes: [],
    expiresAt: null,
    reason: "no_cookie",
    capabilities: CAPS,
    observedAt: "2026-10-28T10:00:00.000Z",
    ...overrides,
  };
}

describe("parseSessionState — projections valides", () => {
  it("accepte une session réelle", () => {
    const parsed = parseSessionState(realState());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.mode).toBe("real");
      expect(parsed.state.principal).toEqual({ label: "operateur", kind: "human" });
      expect(parsed.state.tenant).toEqual({ slug: "agence", isDemo: false });
    }
  });

  it("accepte une session de démonstration", () => {
    const parsed = parseSessionState({
      ...realState(),
      mode: "demo",
      tenant: { slug: "kelyos-cockpit-demo", isDemo: true },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.mode).toBe("demo");
      expect(parsed.state.tenant?.isDemo).toBe(true);
    }
  });

  it("accepte un état anonyme motivé", () => {
    const parsed = parseSessionState(anonymousState());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.authenticated).toBe(false);
      expect(parsed.state.reason).toBe("no_cookie");
      expect(parsed.state.principal).toBeNull();
    }
  });

  it("accepte un état authentifié sans expiration connue", () => {
    expect(parseSessionState(realState({ expiresAt: null })).ok).toBe(true);
  });
});

describe("parseSessionState — refus fail-closed", () => {
  it.each([
    ["null", null],
    ["objet vide", {}],
    ["chaîne", "real"],
    ["tableau", []],
  ])("refuse %s", (_label, value) => {
    expect(parseSessionState(value)).toEqual({ ok: false });
  });

  it("refuse un mode hors énumération", () => {
    expect(parseSessionState(realState({ mode: "hacker" }))).toEqual({ ok: false });
  });

  it("refuse l'absence de capacités", () => {
    const { capabilities: _drop, ...rest } = realState();
    expect(parseSessionState(rest)).toEqual({ ok: false });
  });

  it("refuse une capacité indisponible sans motif (I-3)", () => {
    expect(
      parseSessionState(realState({ capabilities: { login: { available: false, reason: null }, demo: CAPS.demo } })),
    ).toEqual({ ok: false });
  });

  it("refuse authenticated:true avec mode:none (I-1)", () => {
    expect(parseSessionState(realState({ mode: "none" }))).toEqual({ ok: false });
  });

  it("refuse authenticated:true portant une raison", () => {
    expect(parseSessionState(realState({ reason: "expired" }))).toEqual({ ok: false });
  });

  it("refuse authenticated:false sans raison (I-2)", () => {
    expect(parseSessionState(anonymousState({ reason: null }))).toEqual({ ok: false });
  });

  it("refuse authenticated:false avec une raison hors énumération", () => {
    expect(parseSessionState(anonymousState({ reason: "peut-être" }))).toEqual({ ok: false });
  });

  it("refuse authenticated:false portant encore une identité", () => {
    expect(
      parseSessionState(anonymousState({ principal: { label: "operateur", kind: "human" } })),
    ).toEqual({ ok: false });
  });

  it("refuse une incohérence mode/drapeau démo", () => {
    expect(parseSessionState(realState({ mode: "demo" }))).toEqual({ ok: false });
  });

  it("refuse un `observedAt` vide", () => {
    expect(parseSessionState(realState({ observedAt: "  " }))).toEqual({ ok: false });
  });

  it("refuse des portées non textuelles", () => {
    expect(parseSessionState(realState({ scopes: ["mission:read", 42] }))).toEqual({ ok: false });
  });

  it("refuse une projection qui laisserait fuiter un identifiant interne", () => {
    expect(parseSessionState(realState({ sessionId: "session-internal" }))).toEqual({ ok: false });
    expect(parseSessionState(realState({ tenantId: "tenant-internal" }))).toEqual({ ok: false });
    expect(parseSessionState(realState({ tokenHash: "abc" }))).toEqual({ ok: false });
  });
});

describe("parseSessionState — le type restitué reste un SessionState", () => {
  it("ne perd aucun champ de la projection", () => {
    const parsed = parseSessionState(realState());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const state: SessionState = parsed.state;
    expect(state.observedAt).toBe("2026-10-28T10:00:00.000Z");
    expect(state.scopes).toEqual(["identity:read", "mission:read"]);
  });
});

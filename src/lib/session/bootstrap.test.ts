import { describe, expect, it } from "vitest";
import {
  REGISTER_CLOSED_REASON,
  REGISTER_DB_REASON,
  REGISTER_MIN_PASSWORD_LENGTH,
  REGISTER_NETWORK_REASON,
  bootstrapAvailability,
  deriveLabel,
  deriveTenantSlug,
} from "./bootstrap";

/** Faits d'une instance neuve, en boucle locale, persistance prête. */
function fresh(overrides: Partial<Parameters<typeof bootstrapAvailability>[0]> = {}) {
  return { credentialCount: 0, loopback: true, flagEnabled: false, dbConfigured: true, ...overrides };
}

describe("bootstrapAvailability — la porte ne s'ouvre qu'une fois", () => {
  it("ouvre l'inscription sur une instance neuve en boucle locale", () => {
    const res = bootstrapAvailability(fresh());
    expect(res.available).toBe(true);
    expect(res.reason).toBeNull();
  });

  it("ferme DÉFINITIVEMENT dès qu'un compte existe, même en boucle locale", () => {
    const res = bootstrapAvailability(fresh({ credentialCount: 1 }));
    expect(res.available).toBe(false);
    expect(res.reason).toBe(REGISTER_CLOSED_REASON);
  });

  it("la fermeture prime sur le drapeau d'exploitation", () => {
    const res = bootstrapAvailability(fresh({ credentialCount: 7, flagEnabled: true }));
    expect(res.available).toBe(false);
    expect(res.reason).toBe(REGISTER_CLOSED_REASON);
  });

  it("refuse hors boucle locale sans drapeau explicite (aucune revendication à distance)", () => {
    const res = bootstrapAvailability(fresh({ loopback: false }));
    expect(res.available).toBe(false);
    expect(res.reason).toBe(REGISTER_NETWORK_REASON);
  });

  it("accepte hors boucle locale WITH le drapeau d'exploitation", () => {
    const res = bootstrapAvailability(fresh({ loopback: false, flagEnabled: true }));
    expect(res.available).toBe(true);
  });

  it("refuse quand la persistance n'est pas configurée", () => {
    const res = bootstrapAvailability(fresh({ dbConfigured: false }));
    expect(res.available).toBe(false);
    expect(res.reason).toBe(REGISTER_DB_REASON);
  });

  it("un décompte incohérent (négatif, NaN) FERME la porte au lieu de l'ouvrir", () => {
    for (const count of [-1, Number.NaN]) {
      const res = bootstrapAvailability(fresh({ credentialCount: count }));
      expect(res.available).toBe(false);
      expect(res.reason).toBe(REGISTER_CLOSED_REASON);
    }
  });

  it("le motif n'est jamais vide quand l'accès est refusé", () => {
    for (const count of [1, 2, 99]) {
      const res = bootstrapAvailability(fresh({ credentialCount: count }));
      expect(res.available).toBe(false);
      expect((res.reason ?? "").length).toBeGreaterThan(0);
    }
  });

  it("exige au moins 12 caractères (aligné sur le noyau)", () => {
    expect(REGISTER_MIN_PASSWORD_LENGTH).toBe(12);
  });
});

describe("deriveTenantSlug", () => {
  it("assainit l'adresse en slug", () => {
    expect(deriveTenantSlug("jean.dupont+aria@example.com")).toBe("jean-dupont-aria");
  });

  it("ne produit jamais un slug de moins de 2 caractères", () => {
    expect(deriveTenantSlug("a@example.com")).toBe("operateur");
    expect(deriveTenantSlug("@example.com")).toBe("operateur");
  });

  it("ne rejoint JAMAIS le tenant de démonstration (idempotence sur le slug)", () => {
    const slug = deriveTenantSlug("demo@example.com");
    expect(slug.startsWith("demo")).toBe(false);
    expect(deriveTenantSlug("cockpit-demo@example.com").startsWith("demo")).toBe(false);
  });

  it("borne le slug à 63 caractères", () => {
    const long = `${"a".repeat(120)}@example.com`;
    expect(deriveTenantSlug(long).length).toBeLessThanOrEqual(63);
  });
});

describe("deriveLabel", () => {
  it("garde la partie locale, jamais le domaine", () => {
    expect(deriveLabel("jeremy@example.com")).toBe("jeremy");
    expect(deriveLabel("jeremy@example.com")).not.toContain("example.com");
  });

  it("retombe sur un libellé sûr quand l'adresse est vide", () => {
    expect(deriveLabel("")).toBe("Opérateur");
    expect(deriveLabel("@example.com")).toBe("Opérateur");
  });
});

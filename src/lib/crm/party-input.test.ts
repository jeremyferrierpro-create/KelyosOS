import { describe, expect, it } from "vitest";
import { PartyIdentityInputSchema } from "./party-input";

// Le contrat juge la FORME (via `party.ts`), jamais la complétude : une identité partielle est
// un succès légitime. Ces tests verrouillent les deux volets — ce qui passe, et ce qui est refusé.
describe("PartyIdentityInputSchema (validation de forme, feature 027)", () => {
  it("accepte une entreprise complète : pays normalisé en capitales", () => {
    const r = PartyIdentityInputSchema.safeParse({
      partyType: "company",
      legalForm: "SAS",
      billingAddress: { line1: "1 rue de la Paix", postalCode: "75002", city: "Paris", countryCode: "fr" },
      taxIds: [{ scheme: "FR_SIREN", value: "552100554" }],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.billingAddress?.countryCode).toBe("FR");
    }
  });

  it("refuse un SIREN présent mais hors Luhn (on n'écrit pas une valeur qu'on sait fausse)", () => {
    const r = PartyIdentityInputSchema.safeParse({
      taxIds: [{ scheme: "FR_SIREN", value: "123456789" }],
    });
    expect(r.success).toBe(false);
  });

  it("refuse un corps vide : écrire une mise à jour qui ne change rien serait un faux succès", () => {
    expect(PartyIdentityInputSchema.safeParse({}).success).toBe(false);
  });

  it("refuse une adresse sans ligne 1 (NOT NULL en base)", () => {
    const r = PartyIdentityInputSchema.safeParse({ billingAddress: { countryCode: "FR" } as never });
    expect(r.success).toBe(false);
  });

  it("refuse un code pays qui n'a pas deux lettres", () => {
    const r = PartyIdentityInputSchema.safeParse({
      billingAddress: { line1: "x", countryCode: "FRA" },
    });
    expect(r.success).toBe(false);
  });

  it("accepte OTHER sur la seule non-vacuité, refuse une valeur vide", () => {
    expect(PartyIdentityInputSchema.safeParse({ taxIds: [{ scheme: "OTHER", value: "ABC-1" }] }).success).toBe(true);
    expect(PartyIdentityInputSchema.safeParse({ taxIds: [{ scheme: "OTHER", value: "   " }] }).success).toBe(false);
  });

  it("borne le nombre d'identifiants (dérive de la carte des schémas, pas d'un champ infini)", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ scheme: "OTHER", value: `id-${i}` }));
    expect(PartyIdentityInputSchema.safeParse({ taxIds: many }).success).toBe(false);
  });

  it("refuse un type de partie hors enum (le `CHECK` de la base n'est pas le seul rempart)", () => {
    expect(PartyIdentityInputSchema.safeParse({ partyType: "professionnel" }).success).toBe(false);
  });

  // --- Additif EN 16931 (0025) : adresse de livraison, adresse électronique, contact ---
  it("accepte une adresse de livraison (même forme que la facturation, pays capitalisé)", () => {
    const r = PartyIdentityInputSchema.safeParse({
      deliveryAddress: { line1: "20 quai Livraison", city: "Nantes", countryCode: "fr" },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.deliveryAddress?.countryCode).toBe("FR");
  });

  it("refuse une adresse de livraison sans ligne 1 (NOT NULL en base)", () => {
    expect(PartyIdentityInputSchema.safeParse({ deliveryAddress: { countryCode: "FR" } as never }).success).toBe(false);
  });

  it("accepte la paire complète d'adresse électronique (schéma + valeur)", () => {
    const r = PartyIdentityInputSchema.safeParse({ electronicAddress: { scheme: "EM", value: "euid:client@societe.fr" } });
    expect(r.success).toBe(true);
  });

  it("refuse une adresse électronique à moitié vide (la paire est indissociable, comme en base)", () => {
    expect(PartyIdentityInputSchema.safeParse({ electronicAddress: { scheme: "EM", value: "  " } }).success).toBe(false);
    expect(PartyIdentityInputSchema.safeParse({ electronicAddress: { scheme: "", value: "x" } }).success).toBe(false);
  });

  it("accepte un contact complet et refuse un courriel de contact mal formé", () => {
    expect(PartyIdentityInputSchema.safeParse({ contactName: "Mme Dupont", contactPhone: "0102030405", contactEmail: "contact@societe.fr" }).success).toBe(true);
    expect(PartyIdentityInputSchema.safeParse({ contactEmail: "pas-un-email" }).success).toBe(false);
  });
});

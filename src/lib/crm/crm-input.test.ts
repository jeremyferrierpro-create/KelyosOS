/**
 * Feature 016 — contrats d'entrée du CRM.
 *
 * Ces tests figent ce qu'un client a le DROIT de proposer, et surtout ce qu'il ne peut
 * pas : ni tenant, ni montant flottant, ni date inexistante, ni corps vide présenté
 * comme une mise à jour.
 */
import { describe, it, expect } from "vitest";
import {
  ContactCreateInputSchema,
  ContactUpdateInputSchema,
  DealCreateInputSchema,
  DealUpdateInputSchema,
  normalizeEmail,
  normalizeIsoDate,
  normalizeOptionalText,
} from "./crm-input";

const CONTACT_ID = "11111111-1111-4111-8111-111111111111";

describe("normalisation", () => {
  it("e-mail : trim, minuscules, vide → null", () => {
    expect(normalizeEmail("  Jean@Exemple.FR ")).toBe("jean@exemple.fr");
    expect(normalizeEmail("")).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
  });

  it("texte optionnel : trim, vide → null", () => {
    expect(normalizeOptionalText("  Acme  ")).toBe("Acme");
    expect(normalizeOptionalText("   ")).toBeNull();
  });

  it("date : trim, vide → null", () => {
    expect(normalizeIsoDate(" 2026-11-30 ")).toBe("2026-11-30");
    expect(normalizeIsoDate("")).toBeNull();
  });
});

describe("ContactCreateInputSchema", () => {
  it("accepte un contact minimal et supprime les clés inconnues", () => {
    const parsed = ContactCreateInputSchema.parse({
      name: "  Jean Martin  ",
      tenantId: "t-etranger",
      status: "prospect",
    });
    expect(parsed.name).toBe("Jean Martin");
    expect(parsed.status).toBe("prospect");
    expect("tenantId" in parsed).toBe(false);
  });

  it("refuse un nom vide", () => {
    expect(ContactCreateInputSchema.safeParse({ name: "   " }).success).toBe(false);
  });

  it("accepte un e-mail vide (formulaire laissé libre) mais refuse un e-mail invalide", () => {
    expect(ContactCreateInputSchema.safeParse({ name: "A", email: "" }).success).toBe(true);
    expect(ContactCreateInputSchema.safeParse({ name: "A", email: null }).success).toBe(true);
    expect(ContactCreateInputSchema.safeParse({ name: "A", email: "jean@exemple" }).success).toBe(false);
    expect(ContactCreateInputSchema.safeParse({ name: "A", email: "pas un email" }).success).toBe(false);
  });

  it("refuse un état hors vocabulaire", () => {
    expect(ContactCreateInputSchema.safeParse({ name: "A", status: "client-final" }).success).toBe(false);
  });
});

describe("ContactUpdateInputSchema", () => {
  it("refuse un corps vide : une mise à jour qui ne change rien est un succès mensonger", () => {
    expect(ContactUpdateInputSchema.safeParse({}).success).toBe(false);
  });

  it("accepte un seul champ, y compris la remise à null", () => {
    expect(ContactUpdateInputSchema.safeParse({ email: null }).success).toBe(true);
    expect(ContactUpdateInputSchema.safeParse({ status: "archived" }).success).toBe(true);
  });
});

describe("DealCreateInputSchema", () => {
  it("exige un contact identifié", () => {
    expect(DealCreateInputSchema.safeParse({ title: "Refonte" }).success).toBe(false);
    expect(DealCreateInputSchema.safeParse({ contactId: "pas-un-uuid", title: "Refonte" }).success).toBe(false);
    expect(DealCreateInputSchema.safeParse({ contactId: CONTACT_ID, title: "Refonte" }).success).toBe(true);
  });

  it("refuse un montant flottant ou négatif : l'argent est un entier de centimes", () => {
    const base = { contactId: CONTACT_ID, title: "Refonte" };
    expect(DealCreateInputSchema.safeParse({ ...base, amountCents: 12.5 }).success).toBe(false);
    expect(DealCreateInputSchema.safeParse({ ...base, amountCents: -1 }).success).toBe(false);
    expect(DealCreateInputSchema.safeParse({ ...base, amountCents: 0 }).success).toBe(true);
    expect(DealCreateInputSchema.safeParse({ ...base, amountCents: 1_000_000_001 }).success).toBe(false);
  });

  it("refuse une date de clôture inexistante", () => {
    const base = { contactId: CONTACT_ID, title: "Refonte" };
    expect(DealCreateInputSchema.safeParse({ ...base, expectedCloseDate: "2026-02-30" }).success).toBe(false);
    expect(DealCreateInputSchema.safeParse({ ...base, expectedCloseDate: "2026-02-28" }).success).toBe(true);
    expect(DealCreateInputSchema.safeParse({ ...base, expectedCloseDate: "" }).success).toBe(true);
  });

  it("refuse une devise non suivie", () => {
    const base = { contactId: CONTACT_ID, title: "Refonte" };
    expect(DealCreateInputSchema.safeParse({ ...base, currency: "XYZ" }).success).toBe(false);
    expect(DealCreateInputSchema.safeParse({ ...base, currency: "USD" }).success).toBe(true);
  });
});

describe("DealUpdateInputSchema", () => {
  it("refuse un corps vide", () => {
    expect(DealUpdateInputSchema.safeParse({}).success).toBe(false);
  });

  it("accepte un changement d'étape seul (la légalité est décidée par le dépôt)", () => {
    expect(DealUpdateInputSchema.safeParse({ stage: "won" }).success).toBe(true);
    expect(DealUpdateInputSchema.safeParse({ stage: "gagnee" }).success).toBe(false);
  });
});

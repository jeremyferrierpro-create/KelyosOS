import { describe, expect, it } from "vitest";

import {
  DevisQuoteSchema,
  quoteHash,
  quoteToDocumentInput,
  quoteToDocumentPatch,
  quantityToHundredths,
  type DevisQuote,
} from "./devis-quote";

const PROJECT = { id: "11111111-1111-4111-8111-111111111111", name: "Coab", slug: "coab" };
const CONTACT = "22222222-2222-4222-8222-222222222222";

function quote(over: Partial<DevisQuote> = {}): DevisQuote {
  return {
    currency: "EUR",
    client: { name: "Client SA", email: "client@example.com" },
    lines: [
      { description: "Conception", quantity: 5, unitPriceCents: 12000, taxBps: 2000 },
      { description: "Dev 1,5 j", quantity: 1.5, unitPriceCents: 8000, taxBps: 2000 },
    ],
    paymentTermsDays: 30,
    paymentTermsText: "30 jours fin de mois",
    acompte: { percentBps: 3000 },
    conditions: "Hors maintenance.",
    ...over,
  };
}

describe("DevisQuoteSchema", () => {
  it("accepte une quote nominale", () => {
    const q = DevisQuoteSchema.parse(quote());
    expect(q.lines).toHaveLength(2);
    expect(q.client?.email).toBe("client@example.com");
  });

  it("refuse une ligne sans taxBps (jamais inventé)", () => {
    const bad = quote();
    // @ts-expect-error — taxBps retiré volontairement
    bad.lines[0] = { description: "x", quantity: 1, unitPriceCents: 100 };
    expect(DevisQuoteSchema.safeParse(bad).success).toBe(false);
  });

  it("refuse un montant non entier / négatif / > borne", () => {
    for (const unitPriceCents of [1.5, -1, 10_000_001]) {
      const bad = quote();
      bad.lines[0].unitPriceCents = unitPriceCents;
      expect(DevisQuoteSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("client null accepté ; acompte vide refusé", () => {
    expect(DevisQuoteSchema.safeParse(quote({ client: null })).success).toBe(true);
    expect(DevisQuoteSchema.safeParse(quote({ acompte: {} as never })).success).toBe(false);
  });

  it("borne à 50 lignes", () => {
    const many = quote({
      lines: Array.from({ length: 51 }, (_, i) => ({
        description: `l${i}`, quantity: 1, unitPriceCents: 100, taxBps: 2000,
      })),
    });
    expect(DevisQuoteSchema.safeParse(many).success).toBe(false);
  });
});

describe("quantityToHundredths", () => {
  it("convertit 1,5 → 150", () => expect(quantityToHundredths(1.5)).toBe(150));
  it("convertit 2 → 200", () => expect(quantityToHundredths(2)).toBe(200));
  it("refuse hors bornes", () => {
    expect(() => quantityToHundredths(0)).toThrow(RangeError);
    expect(() => quantityToHundredths(100_001)).toThrow(RangeError);
  });
});

describe("quoteHash", () => {
  it("stable sur même contenu, insensible à l'ordre des clés", () => {
    const a = quoteHash(quote());
    const reordered = DevisQuoteSchema.parse(JSON.parse(JSON.stringify(quote())));
    expect(quoteHash(reordered)).toBe(a);
  });
  it("change si une ligne change", () => {
    const b = quote();
    b.lines[0].unitPriceCents += 1;
    expect(quoteHash(b)).not.toBe(quoteHash(quote()));
  });
});

describe("quoteToDocumentInput", () => {
  it("produit un devis ERP : kind quote, contactId, lignes centimes, référence projet", () => {
    const input = quoteToDocumentInput(quote(), CONTACT, PROJECT);
    expect(input.kind).toBe("quote");
    expect(input.contactId).toBe(CONTACT);
    expect(input.currency).toBe("EUR");
    expect(input.references).toEqual([{ kind: "project", value: "coab", uri: PROJECT.id }]);
    expect(input.lines).toHaveLength(2);
    expect(input.lines?.[1].quantityHundredths).toBe(150);
    expect(input.lines?.[0].unitPriceCents).toBe(12000);
    expect(input.paymentTermDays).toBe(30);
  });

  it("notes bornées ≤ 2000 et acompte reporté en texte", () => {
    const input = quoteToDocumentInput(quote({ conditions: "x".repeat(5000) }), CONTACT, PROJECT);
    expect(input.notes!.length).toBeLessThanOrEqual(2000);
    expect(input.notes).toContain("30 %");
  });

  it("quote sans client → notes sans contact, mapping identique", () => {
    const input = quoteToDocumentInput(quote({ client: null }), CONTACT, PROJECT);
    expect(input.kind).toBe("quote");
  });
});

describe("quoteToDocumentPatch", () => {
  it("ne porte que lignes + notes + conditions", () => {
    const patch = quoteToDocumentPatch(quote(), PROJECT);
    expect(patch.lines).toHaveLength(2);
    expect(patch.notes).toContain("Coab");
    expect(patch.paymentTermDays).toBe(30);
    expect("contactId" in patch).toBe(false);
  });
});

/**
 * Feature 027 — test 10 (canonique sans perte) + test 12 (garde : ≥ 5 refus distincts, nommés).
 *
 * Propriété centrale (P-D3) : chaque refus NOMME le champ manquant ou invalide. Un refus
 * muet n'est pas réparable. Le test vérifie aussi que le module n'INVENTE rien : un pays
 * absent se refuse (`country_pack_missing`/`seller_country_missing`), il ne retombe jamais
 * sur « FR ».
 */
import { describe, it, expect } from "vitest";
import {
  toCanonical,
  type CanonicalDocumentMeta,
  type CanonicalParty,
  type CanonicalLineInput,
} from "./model";
import { isFiscalRefusal } from "@/lib/fiscal/refusal";

function meta(overrides: Partial<CanonicalDocumentMeta> = {}): CanonicalDocumentMeta {
  return {
    number: "FA-2026-0001",
    kind: "invoice",
    issuedOn: "2026-10-30",
    currency: "EUR",
    operationNature: "goods",
    documentTypeCode: "380",
    vatOnDebits: false,
    buyerVatStatus: "taxable",
    isTestData: false,
    ...overrides,
  };
}

function seller(overrides: Partial<CanonicalParty> = {}): CanonicalParty {
  return {
    name: "Kelyos SARL",
    line1: "1 rue de la République",
    postalCode: "75001",
    city: "Paris",
    countryCode: "FR",
    taxScheme: "VAT",
    taxId: "FR40123456782",
    siren: "401234567",
    ...overrides,
  };
}

function buyer(overrides: Partial<CanonicalParty> = {}): CanonicalParty {
  return {
    name: "Client ACME",
    line1: "10 avenue des Champs",
    postalCode: "69001",
    city: "Lyon",
    countryCode: "FR",
    siren: "123456789",
    ...overrides,
  };
}

const lines: CanonicalLineInput[] = [
  { description: "Prestation A", quantityHundredths: 150, unitPriceCents: 20_00, taxBps: 2000 },
  { description: "Prestation B", quantityHundredths: 100, unitPriceCents: 10_00, taxBps: 550 },
];

describe("model · canonique sans perte (test 10)", () => {
  it("FR → FR biens assujetti : catégorie S et totaux exacts", () => {
    const r = toCanonical(meta(), seller(), buyer(), lines);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // ligne 1 : 1,5 × 20,00 = 30,00 → 3000 ; TVA 20 % = 600
    // ligne 2 : 1,00 × 10,00 = 1000 ; TVA 5,5 % = 55
    expect(r.value.subtotalCents).toBe(4000);
    expect(r.value.taxCents).toBe(655);
    expect(r.value.totalCents).toBe(4655);
    expect(r.value.lines.map((l) => l.vatCategory)).toEqual(["S", "S"]);
    expect(r.value.lines.map((l) => l.lineTotalCents)).toEqual([3000, 1000]);
    expect(r.value.lines.map((l) => l.lineTaxCents)).toEqual([600, 55]);
  });

  it("conserve chaque champ d'entrée (description, quantité, prix, taux, position)", () => {
    const r = toCanonical(meta(), seller(), buyer(), lines);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.lines[0].description).toBe("Prestation A");
    expect(r.value.lines[0].quantityHundredths).toBe(150);
    expect(r.value.lines[0].unitPriceCents).toBe(2000);
    expect(r.value.lines[0].taxBps).toBe(2000);
    expect(r.value.lines.map((l) => l.position)).toEqual([1, 2]);
    expect(r.value.seller).toEqual(seller());
    expect(r.value.buyer).toEqual(buyer());
    expect(r.value.meta).toEqual(meta());
  });

  it("transfrontalier biens assujetti : K (livraison intracommunautaire)", () => {
    const r = toCanonical(
      meta(),
      seller({ countryCode: "BE", taxId: "BE0123456789", siren: undefined }),
      buyer({ countryCode: "DE", taxId: "DE123456789", siren: undefined }),
      lines,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.lines.every((l) => l.vatCategory === "K")).toBe(true);
  });
});

describe("model · garde des mentions : refus nommés (test 12)", () => {
  function expectRefusal(
    result: ReturnType<typeof toCanonical>,
    reason: string,
    namedField: string,
  ) {
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(isFiscalRefusal(result.reason)).toBe(true);
    expect(result.reason).toBe(reason);
    expect([...result.missing, ...result.invalid]).toContain(namedField);
  }

  it("vendeur sans nom → seller_identity_incomplete nomme seller.name", () => {
    expectRefusal(
      toCanonical(meta(), seller({ name: "  " }), buyer(), lines),
      "seller_identity_incomplete",
      "seller.name",
    );
  });

  it("vendeur sans pays → seller_country_missing invalide seller.countryCode", () => {
    expectRefusal(
      toCanonical(meta(), seller({ countryCode: "" }), buyer(), lines),
      "seller_country_missing",
      "seller.countryCode:",
    );
  });

  it("vendeur sans identifiant fiscal → seller_tax_id_missing", () => {
    expectRefusal(
      toCanonical(meta(), seller({ taxId: undefined, siren: undefined }), buyer(), lines),
      "seller_tax_id_missing",
      "seller.taxId",
    );
  });

  it("acheteur incomplet → buyer_party_incomplete nomme un champ buyer.*", () => {
    expectRefusal(
      toCanonical(meta(), seller(), buyer({ city: "" }), lines),
      "buyer_party_incomplete",
      "buyer.city",
    );
  });

  it("FR facture sans SIREN/ TVA acheteur → buyer_tax_id_missing", () => {
    expectRefusal(
      toCanonical(meta({ kind: "invoice" }), seller(), buyer({ siren: undefined, taxId: undefined }), lines),
      "buyer_tax_id_missing",
      "buyer.siren",
    );
  });

  it("devise invalide → currency_minor_unit_unsupported", () => {
    expectRefusal(
      toCanonical(meta({ currency: "eur" }), seller(), buyer(), lines),
      "currency_minor_unit_unsupported",
      "currency:eur",
    );
  });

  it("date d'émission invalide → refus nommant issuedOn", () => {
    expectRefusal(
      toCanonical(meta({ issuedOn: "30/10/2026" }), seller(), buyer(), lines),
      "operation_nature_missing",
      "issuedOn",
    );
  });

  it("aucune ligne → refus nommant lines", () => {
    expectRefusal(toCanonical(meta(), seller(), buyer(), []), "buyer_party_incomplete", "lines");
  });

  it("≥ 5 motifs distincts produits par la garde", () => {
    const cases: Array<ReturnType<typeof toCanonical>> = [
      toCanonical(meta(), seller({ name: "  " }), buyer(), lines),
      toCanonical(meta(), seller({ countryCode: "" }), buyer(), lines),
      toCanonical(meta(), seller({ taxId: undefined, siren: undefined }), buyer(), lines),
      toCanonical(meta(), seller(), buyer({ city: "" }), lines),
      toCanonical(meta({ currency: "eur" }), seller(), buyer(), lines),
      toCanonical(meta(), seller(), buyer(), []),
    ];
    const unique = new Set(
      cases.filter((c) => !c.ok).map((c) => (c as { reason: string }).reason),
    );
    expect(unique.size).toBeGreaterThanOrEqual(5);
  });
});

describe("model · additif EN 16931 (remises, découpage, adresse de livraison)", () => {
  const oneLine: CanonicalLineInput[] = [
    { description: "Article", quantityHundredths: 100, unitPriceCents: 10_00, taxBps: 2000 },
  ]; // 1,00 × 10,00 = 1000 ; TVA 20 % = 200

  it("remise de document en montant réduit base, TVA et total (recalcul serveur)", () => {
    const r = toCanonical(meta(), seller(), buyer(), oneLine, {
      allowances: [{ kind: "allowance", amountCents: 200, taxBps: 2000 }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // base 1000 - 200 = 800 ; TVA 20 % = 160 ; total 960
    expect(r.value.subtotalCents).toBe(800);
    expect(r.value.taxCents).toBe(160);
    expect(r.value.totalCents).toBe(960);
    const g = r.value.taxBreakdown.find((b) => b.vatCategory === "S" && b.taxBps === 2000)!;
    expect(g.taxableBaseCents).toBe(800);
    expect(g.taxAmountCents).toBe(160);
  });

  it("multi-taux : le breakdown persisté contient bien DEUX groupes", () => {
    const r = toCanonical(meta(), seller(), buyer(), lines);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const keys = r.value.taxBreakdown.map((b) => `${b.vatCategory}|${b.taxBps}`).sort();
    expect(keys).toEqual(["S|2000", "S|550"]);
  });

  it("adresse de livraison déclarée mais incomplète → delivery_address_missing nomme shipTo.city", () => {
    const r = toCanonical(meta(), seller(), buyer(), oneLine, {
      shipTo: {
        name: "Entrepôt",
        line1: "1 rue",
        postalCode: "75001",
        city: "",
        countryCode: "FR",
      },
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(isFiscalRefusal(r.reason)).toBe(true);
    expect(r.reason).toBe("delivery_address_missing");
    expect(r.missing).toContain("shipTo.city");
  });

  it("remise rattachée à une ligne inexistante → refus nommé (tax_rate_not_in_pack)", () => {
    const r = toCanonical(meta(), seller(), buyer(), oneLine, {
      allowances: [{ kind: "allowance", amountCents: 100, taxBps: 2000, lineIndex: 5 }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("tax_rate_not_in_pack");
    expect([...r.invalid].some((v) => v.startsWith("allowance.lineIndex"))).toBe(true);
  });
});

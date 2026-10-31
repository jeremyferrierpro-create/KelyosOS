/**
 * Feature 027 — test 13 du plan : le CII relit IDENTIQUE (vendeur, acheteur, lignes, totaux),
 * sans tolérance, et porte la mention de test quand le document est marqué.
 *
 * Le module est une STRUCTURE CII, pas un validateur Factur-X externe (limite honnête du plan).
 * Ce test vérifie donc la fidélité de l'arithmétique et l'absence d'invention : chaque montant
 * du XML est la conversion exacte d'un entier de centimes du canonique.
 */
import { describe, it, expect } from "vitest";
import { toCii, xmlEscape, renderAmount, renderQuantity, renderRatePercent } from "./cii";
import { toCanonical, type CanonicalDocumentMeta, type CanonicalParty, type CanonicalLineInput } from "./model";

const meta: CanonicalDocumentMeta = {
  number: "FA-2026-0001",
  kind: "invoice",
  issuedOn: "2026-10-30",
  dueOn: "2026-11-30",
  currency: "EUR",
  operationNature: "goods",
  documentTypeCode: "380",
  buyerReference: "PO-42",
  vatOnDebits: false,
  buyerVatStatus: "taxable",
  isTestData: false,
  paymentMeansCode: "30",
};
const seller: CanonicalParty = {
  name: "Kelyos SARL", line1: "1 rue de la République", postalCode: "75001",
  city: "Paris", countryCode: "FR", taxScheme: "VAT", taxId: "FR40123456782", siren: "401234567",
};
const buyer: CanonicalParty = {
  name: "Client ACME", line1: "10 avenue des Champs", postalCode: "69001",
  city: "Lyon", countryCode: "FR", siren: "123456789",
};
const lines: CanonicalLineInput[] = [
  { description: "Prestation A", quantityHundredths: 150, unitPriceCents: 2000, taxBps: 2000 },
  { description: "Prestation B", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 550 },
];

describe("cii · helpers purs", () => {
  it("xmlEscape neutralise les injected", () => {
    expect(xmlEscape(`<a & "b" 'c'>`)).toBe("&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;");
  });
  it("renderAmount : centimes entiers → décimales, sans flottant", () => {
    expect(renderAmount(0)).toBe("0.00");
    expect(renderAmount(4655)).toBe("46.55");
    expect(renderAmount(100000)).toBe("1000.00");
    expect(renderAmount(-250)).toBe("-2.50");
  });
  it("renderQuantity : zéros superflus retirés", () => {
    expect(renderQuantity(100)).toBe("1");
    expect(renderQuantity(150)).toBe("1.5");
    expect(renderQuantity(125)).toBe("1.25");
  });
  it("renderRatePercent : bps → pourcentage", () => {
    expect(renderRatePercent(2000)).toBe("20");
    expect(renderRatePercent(550)).toBe("5.5");
    expect(renderRatePercent(0)).toBe("0");
  });
});

describe("cii · relit identique (test 13)", () => {
  const r = toCanonical(meta, seller, buyer, lines);
  it("le canonique est valide avant sérialisation", () => {
    expect(r.ok).toBe(true);
  });
  if (!r.ok) return;
  const xml = toCii(r.value);

  it("structure et namespaces EN 16931 / Factur-X", () => {
    expect(xml).toContain("<rsm:CrossIndustryInvoice");
    expect(xml).toContain("urn:cen.eu:en16931:2017");
    expect(xml).toContain("<ram:TypeCode>380</ram:TypeCode>");
    expect(xml).toContain("<ram:ID>FA-2026-0001</ram:ID>");
  });

  it("vendeur et acheteur fidèles", () => {
    expect(xml).toContain("<ram:SellerTradeParty>");
    expect(xml).toContain("Kelyos SARL");
    expect(xml).toContain("Client ACME");
    expect(xml).toContain('<ram:ID schemeID="FC">401234567</ram:ID>');
    expect(xml).toContain('<ram:ID schemeID="VAT">FR40123456782</ram:ID>');
  });

  it("taux et montants : conversion exacte des centimes, sans tolérance", () => {
    expect(xml).toContain("<ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>");
    expect(xml).toContain("<ram:LineTotalAmount>40.00</ram:LineTotalAmount>"); // subtotal
    expect(xml).toContain("<ram:TaxTotalAmount currencyID=\"EUR\">6.55</ram:TaxTotalAmount>");
    expect(xml).toContain("<ram:GrandTotalAmount>46.55</ram:GrandTotalAmount>");
    expect(xml).toContain("<ram:RateApplicablePercent>5.5</ram:RateApplicablePercent>");
    expect(xml).toContain("<ram:LineTotalAmount>30.00</ram:LineTotalAmount>"); // line 1
    expect(xml).toContain("<ram:LineTotalAmount>10.00</ram:LineTotalAmount>"); // line 2
  });

  it("dates format 102 et références", () => {
    expect(xml).toContain('<udt:DateTimeString format="102">20261030</udt:DateTimeString>');
    expect(xml).toContain("20261130");
    expect(xml).toContain("<ram:BuyerReference>PO-42</ram:BuyerReference>");
    expect(xml).toContain("<ram:TypeCode>30</ram:TypeCode>");
  });

  it("un document marqué porte la mention de test, y compris dans le XML", () => {
    const testDoc = toCanonical({ ...meta, isTestData: true }, seller, buyer, lines);
    expect(testDoc.ok).toBe(true);
    if (!testDoc.ok) return;
    expect(toCii(testDoc.value)).toContain("DOCUMENT DE TEST — NE PAS TRANSMETTRE");
  });

  it("aucun échappement cassé par un texte libre", () => {
    const evil = toCanonical(meta, { ...seller, name: 'A&B <script>' }, buyer, lines);
    expect(evil.ok).toBe(true);
    if (!evil.ok) return;
    const out = toCii(evil.value);
    expect(out).toContain("A&amp;B &lt;script&gt;");
    expect(out).not.toContain("<script>");
  });
});

describe("cii · test 13 étendu : les nouveaux BG/BT sont émis et relus", () => {
  const rich = toCanonical(
    { ...meta, deliveryDate: "2026-11-15", paymentTerms: "Net 30 jours", paymentGuideline: "REF-PAIE-1" },
    seller,
    buyer,
    lines,
    {
      references: [{ kind: "order", value: "CMD-1" }, { kind: "contract", value: "CTR-9" }],
      allowances: [{ kind: "allowance", amountCents: 400, taxBps: 2000, reasonText: "Remise commerciale" }],
      shipTo: { name: "Entrepôt", line1: "2 rue des Stocks", postalCode: "33000", city: "Bordeaux", countryCode: "FR" },
      payee: { name: "Kelyos SARL", line1: "1 rue de la République", postalCode: "75001", city: "Paris", countryCode: "FR", iban: "FR7612345000000000000000000", bic: "ABCDFRPP", accountName: "Kelyos" },
      attachments: [{ filename: "bon-livraison.pdf", description: "Bon de livraison" }],
    },
  );

  it("le document riche est canonique avant sérialisation", () => {
    expect(rich.ok).toBe(true);
  });

  it("émet références, remise, livraison, destinataire, compte du créancier", () => {
    if (!rich.ok) return;
    const xml = toCii(rich.value);
    // Références (BT-22 commande, BT-17 contrat).
    expect(xml).toContain("<ram:BuyerOrderReferencedDocument>");
    expect(xml).toContain("<ram:IssuerAssignedID>CMD-1</ram:IssuerAssignedID>");
    expect(xml).toContain("<ram:ContractReferencedDocument>");
    expect(xml).toContain("CTR-9");
    // Remise de document (BG-20) : montant résolu 4,00.
    expect(xml).toContain("<ram:ApplicableTradeAllowanceCharge>");
    expect(xml).toContain("<ram:ActualAmount>4.00</ram:ActualAmount>");
    expect(xml).toContain("<ram:Reason>Remise commerciale</ram:Reason>");
    // Livraison (BG-13) + destinataire (BG-14/15).
    expect(xml).toContain("<ram:ApplicableHeaderTradeDelivery>");
    expect(xml).toContain("20261115");
    expect(xml).toContain("<ram:ShipToTradeParty>");
    expect(xml).toContain("Entrepôt");
    // Compte du créancier (BG-17) : IBAN + BIC.
    expect(xml).toContain("<ram:PayeePartyCreditorFinancialAccount>");
    expect(xml).toContain("FR7612345000000000000000000");
    expect(xml).toContain("<ram:BICID>ABCDFRPP</ram:BICID>");
    // BT-106 (total des lignes) reste 40,00 alors que BT-109 (base) est ramené à 36,00 par la remise.
    expect(xml).toContain("<ram:LineTotalAmount>40.00</ram:LineTotalAmount>");
    expect(xml).toContain("<ram:AllowanceTotalAmount>4.00</ram:AllowanceTotalAmount>");
    expect(xml).toContain("<ram:TaxBasisTotalAmount>36.00</ram:TaxBasisTotalAmount>");
  });

  it("le découpage persisté pilote la TVA d'en-tête (deux groupes, base réduite)", () => {
    if (!rich.ok) return;
    const xml = toCii(rich.value);
    // S|2000 base 26,00 (30,00 - 4,00) ; S|550 base 10,00.
    expect(xml).toContain("<ram:BasisAmount>26.00</ram:BasisAmount>");
    expect(xml).toContain("<ram:BasisAmount>10.00</ram:BasisAmount>");
    expect(xml).toContain("<ram:CalculatedAmount>5.20</ram:CalculatedAmount>"); // 26 % de 20… soit 5,20
  });
});

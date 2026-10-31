/**
 * Tests UBL — vérifie la structure et les montants du XML produit par `toUbl`.
 */
import { describe, expect, it } from "vitest";
import { toUbl } from "./ubl";
import { toCanonical } from "./model";
import type { CanonicalDocumentMeta, CanonicalLineInput, CanonicalParty } from "./model";

const SELLER: CanonicalParty = {
  name: "Vendeur Test SARL",
  line1: "1 rue du Test",
  postalCode: "75001",
  city: "Paris",
  countryCode: "FR",
  taxScheme: "VAT",
  taxId: "FR12345678901",
  siren: "123456789",
};

const BUYER: CanonicalParty = {
  name: "Client Achat",
  line1: "5 avenue Client",
  postalCode: "69001",
  city: "Lyon",
  countryCode: "FR",
  taxScheme: "VAT",
  taxId: "FR98765432100",
};

const META: CanonicalDocumentMeta = {
  number: "FA-2026-0001",
  kind: "invoice",
  issuedOn: "2026-10-30",
  dueOn: "2026-11-30",
  currency: "EUR",
  operationNature: "services",
  documentTypeCode: "380",
  vatOnDebits: true,
  buyerVatStatus: "taxable",
  isTestData: false,
  paymentMeansCode: "30",
  buyerReference: "REF-ACHAT-42",
};

const LINES: CanonicalLineInput[] = [
  { description: "Développement", quantityHundredths: 100, unitPriceCents: 4000, taxBps: 2000 },
];

function buildDoc(): CanonicalDocumentMeta extends never ? never : ReturnType<typeof toCanonical> {
  return toCanonical(META, SELLER, BUYER, LINES);
}

describe("toUbl", () => {
  it("produit un XML Invoice avec les namespaces OASIS", () => {
    const result = buildDoc();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain('xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"');
    expect(xml).toContain('xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"');
    expect(xml).toContain('xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"');
  });

  it("contient le CustomizationID EN 16931", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("urn:cen.eu:en16931:2017");
  });

  it("le numéro et la date sont présents", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("<cbc:ID>FA-2026-0001</cbc:ID>");
    expect(xml).toContain("<cbc:IssueDate>2026-10-30</cbc:IssueDate>");
  });

  it("montants corrects : HT 40.00, TVA 8.00, TTC 48.00", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("40.00"); // subtotal
    expect(xml).toContain("8.00");  // tax
    expect(xml).toContain("48.00"); // total
  });

  it("fournisseur et client sont présents avec adresse", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("Vendeur Test SARL");
    expect(xml).toContain("Client Achat");
    expect(xml).toContain("1 rue du Test");
    expect(xml).toContain("5 avenue Client");
    expect(xml).toContain("75001");
    expect(xml).toContain("Lyon");
  });

  it("la ligne d'inclusion est présente", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("<cac:InvoiceLine>");
    expect(xml).toContain("Développement");
    expect(xml).toContain("<cbc:Percent>20</cbc:Percent>");
  });

  it("mention DOCUMENT DE TEST quand isTestData=true", () => {
    const testMeta = { ...META, isTestData: true };
    const result = toCanonical(testMeta, SELLER, BUYER, LINES);
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("DOCUMENT DE TEST");
  });

  it("échappement XML : un nom avec <script> ne casse pas le document", () => {
    const evilSeller = { ...SELLER, name: "<script>alert(1)</script>" };
    const result = toCanonical(META, evilSeller, BUYER, LINES);
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).not.toContain("<script>");
    expect(xml).toContain("&lt;script&gt;");
  });

  it("buyerReference → AccountingCost", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("<cbc:AccountingCost>REF-ACHAT-42</cbc:AccountingCost>");
  });

  it("TaxTotal avec TaxSubtotal par taux", () => {
    const result = buildDoc();
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("<cac:TaxTotal>");
    expect(xml).toContain("<cac:TaxSubtotal>");
    expect(xml).toContain("<cbc:ID>S</cbc:ID>"); // Standard rate
  });

  it("test 13 étendu : nouveaux BG/BT émis (références, remise, livraison, payeur, pièce jointe)", () => {
    const result = toCanonical(
      { ...META, deliveryDate: "2026-11-15", paymentTerms: "Net 30 jours" },
      SELLER,
      BUYER,
      LINES,
      {
        references: [{ kind: "order", value: "CMD-1" }],
        allowances: [{ kind: "allowance", amountCents: 400, taxBps: 2000 }],
        shipTo: { name: "Entrepôt", line1: "2 rue", postalCode: "33000", city: "Bordeaux", countryCode: "FR" },
        payee: { name: "Vendeur Test SARL", line1: "1 rue du Test", postalCode: "75001", city: "Paris", countryCode: "FR", iban: "FR7612345000000000000000000" },
        attachments: [{ filename: "bl.pdf", description: "Bon de livraison" }],
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const xml = toUbl(result.value);
    expect(xml).toContain("<cac:OrderReference>");
    expect(xml).toContain("<cbc:ID>CMD-1</cbc:ID>");
    expect(xml).toContain("<cac:AllowanceCharge>");
    expect(xml).toContain("<cbc:Amount currencyID=\"EUR\">4.00</cbc:Amount>");
    expect(xml).toContain("<cbc:ActualDeliveryDate>2026-11-15</cbc:ActualDeliveryDate>");
    expect(xml).toContain("<cac:ShipToParty>");
    expect(xml).toContain("<cac:PayeeParty>");
    expect(xml).toContain("<cac:PayeeFinancialAccount>");
    expect(xml).toContain("FR7612345000000000000000000");
    expect(xml).toContain("<cac:AdditionalDocumentReference>");
    // BT-106 (ligne) = 40,00 ; base (BT-109) ramenée à 36,00 ; surtaxe/allowances séparées.
    expect(xml).toContain("<cbc:LineExtensionAmount currencyID=\"EUR\">40.00</cbc:LineExtensionAmount>");
    expect(xml).toContain("<cbc:AllowanceTotalAmount currencyID=\"EUR\">4.00</cbc:AllowanceTotalAmount>");
    expect(xml).toContain("<cbc:TaxExclusiveAmount currencyID=\"EUR\">36.00</cbc:TaxExclusiveAmount>");
  });
});

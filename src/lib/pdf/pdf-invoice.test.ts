/**
 * Test 15 — `pdf/invoice.ts` : rendu PDF lisible.
 *
 * On prouve deux choses séparément, honnêtement :
 *  (a) le CONTENU texte (`invoiceTextRows`, pur) porte bien le `€`, les montants et la mention de
 *      test — sans dépendre d'un extracteur de texte PDF ;
 *  (b) le RENDU (`renderInvoicePdf`) produit un PDF (`%PDF`), non vide, avec une police EMBARQUÉE
 *      (`/FontFile2`), et refuse nommément (`pdfa3_font_missing`) si la police manque.
 */
import { describe, expect, it } from "vitest";
import { toCanonical } from "@/lib/en16931/model";
import type { CanonicalDocumentMeta, CanonicalExtras, CanonicalLineInput, CanonicalParty } from "@/lib/en16931/model";
import { invoiceTextRows, renderInvoicePdf, loadGeistFont, PdfFontMissingError } from "./invoice";

const SELLER: CanonicalParty = {
  name: "Vendeur Test SARL",
  line1: "1 rue du Test",
  postalCode: "75001",
  city: "Paris",
  countryCode: "FR",
  taxScheme: "VAT",
  taxId: "FR12345678901",
};

const BUYER: CanonicalParty = {
  name: "Client Achat",
  line1: "5 avenue Client",
  postalCode: "69001",
  city: "Lyon",
  countryCode: "FR",
  taxScheme: "VAT",
  taxId: "FR98765432100",
  siren: "987654321",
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

function doc(meta: CanonicalDocumentMeta = META): ReturnType<typeof toCanonical> {
  return toCanonical(meta, SELLER, BUYER, LINES);
}

describe("invoiceTextRows (contenu)", () => {
  it("porte le symbole € et les montants HT / TVA / TTC", () => {
    const result = doc();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rows = invoiceTextRows(result.value).join("\n");
    expect(rows).toContain("€");
    expect(rows).toContain("40.00"); // HT
    expect(rows).toContain("8.00"); // TVA
    expect(rows).toContain("48.00"); // TTC
    expect(rows).toContain("FA-2026-0001");
    expect(rows).toContain("Vendeur Test SARL");
    expect(rows).toContain("Client Achat");
  });

  it("affiche la mention « DOCUMENT DE TEST » quand isTestData = true", () => {
    const result = toCanonical({ ...META, isTestData: true }, SELLER, BUYER, LINES);
    if (!result.ok) return;
    const rows = invoiceTextRows(result.value).join("\n");
    expect(rows).toContain("DOCUMENT DE TEST");
  });

  it("rend les mentions EN 16931 additives (références, livraison, breakdown, conditions, payee)", () => {
    const SHIP_TO: CanonicalParty = {
      name: "Entrepôt Client",
      line1: "20 quai Livraison",
      postalCode: "44000",
      city: "Nantes",
      countryCode: "FR",
    };
    const PAYEE: CanonicalParty = {
      name: "Vendeur Test SARL",
      line1: "1 rue du Test",
      postalCode: "75001",
      city: "Paris",
      countryCode: "FR",
      iban: "FR7630004000031234567890143",
      bic: "BNPAFRPP",
      accountName: "Vendeur Test SARL",
    };
    const meta: CanonicalDocumentMeta = {
      ...META,
      deliveryDate: "2026-10-20",
      paymentTerms: "Paiement à 30 jours, escompte 2 % à 10 jours.",
      paymentGuideline: "REF-PAIE-77",
      latePaymentInterestBps: 300,
    };
    const enrichedLines: CanonicalLineInput[] = [
      { description: "Développement", quantityHundredths: 100, unitPriceCents: 4000, taxBps: 2000, unitCode: "DAY", itemName: "Prestation dev", gtin: "123456789012", originCountryCode: "FR" },
      { description: "Hébergement", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 550 },
    ];
    const extras: CanonicalExtras = {
      references: [{ kind: "order", value: "CMD-2026-555" }, { kind: "contract", value: "CT-118" }],
      allowances: [{ kind: "allowance", percentageBps: 200, taxBps: 2000, reasonText: "Remise clientèle" }],
      attachments: [{ filename: "bon-livraison.pdf", description: "BL signé" }],
      shipTo: SHIP_TO,
      payee: PAYEE,
    };
    const result = toCanonical(meta, SELLER, BUYER, enrichedLines, extras);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rows = invoiceTextRows(result.value).join("\n");
    expect(rows).toContain("Références");
    expect(rows).toContain("Commande : CMD-2026-555");
    expect(rows).toContain("Contrat : CT-118");
    expect(rows).toContain("Livraison (destinataire)");
    expect(rows).toContain("Entrepôt Client");
    expect(rows).toContain("Date de livraison : 2026-10-20");
    expect(rows).toContain("DAY"); // unité (BT-130)
    expect(rows).toContain("Détail TVA"); // breakdown par taux (BG-23)
    expect(rows).toContain("20 %");
    expect(rows).toContain("5.5 %");
    expect(rows).toContain("Conditions de paiement");
    expect(rows).toContain("Intérêt de retard : 3 %");
    expect(rows).toContain("Référence à rappeler : REF-PAIE-77");
    expect(rows).toContain("Remise" ); // remise document
    expect(rows).toContain("Compte à créditer");
    expect(rows).toContain("IBAN : FR7630004000031234567890143");
    expect(rows).toContain("Pièces jointes");
    expect(rows).toContain("bon-livraison.pdf");
  });
});

describe("renderInvoicePdf (rendu)", () => {
  it("produit un PDF avec police embarquée (FontFile2)", async () => {
    const result = doc();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const bytes = await renderInvoicePdf(result.value, loadGeistFont());
    const header = String.fromCharCode(...bytes.slice(0, 4));
    expect(header).toBe("%PDF");
    expect(bytes.length).toBeGreaterThan(1000);
    const latin1 = Array.from(bytes).map((b) => String.fromCharCode(b)).join("");
    expect(latin1).toContain("/FontFile2");
  });

  it("refuse nommément si la police est absente (pdfa3_font_missing)", async () => {
    const result = doc();
    if (!result.ok) return;
    await expect(renderInvoicePdf(result.value, new Uint8Array(0))).rejects.toBeInstanceOf(PdfFontMissingError);
  });
});

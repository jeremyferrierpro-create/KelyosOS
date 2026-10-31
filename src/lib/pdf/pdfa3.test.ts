/**
 * Test 16 — `pdf/pdfa3.ts` + `pdf/inspect.ts` : conteneur hybride Factur-X, contrôle STRUCTUREL.
 *
 * Ce test n'affirme PAS la conformité PDF/A-3 (aucun validateur sur la machine). Il vérifie que
 * les marqueurs de structure Factur-X sont bien présents et relisibles après embarquement du XML,
 * et que le verdict reste honnête (jamais le mot « conforme »).
 */
import { describe, expect, it } from "vitest";
import { toCanonical } from "@/lib/en16931/model";
import type { CanonicalDocumentMeta, CanonicalLineInput, CanonicalParty } from "@/lib/en16931/model";
import { toCii } from "@/lib/en16931/cii";
import { renderInvoicePdf, loadGeistFont } from "./invoice";
import { embedFacturX } from "./pdfa3";
import { inspectPdf, honestVerdict } from "./inspect";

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
};

const LINES: CanonicalLineInput[] = [
  { description: "Développement", quantityHundredths: 100, unitPriceCents: 4000, taxBps: 2000 },
];

async function hybridContainer(): Promise<Uint8Array> {
  const canonical = toCanonical(META, SELLER, BUYER, LINES);
  if (!canonical.ok) throw new Error(`canonical refusé : ${canonical.reason}`);
  const pdfBytes = await renderInvoicePdf(canonical.value, loadGeistFont());
  const xml = toCii(canonical.value);
  return embedFacturX(pdfBytes, xml, { number: META.number });
}

describe("embedFacturX + inspectPdf (structurel)", () => {
  it("embarque le XML et déclare les marqueurs Factur-X / PDF/A-3", async () => {
    const bytes = await hybridContainer();
    const insp = inspectPdf(bytes);
    expect(insp.hasXmp).toBe(true);
    expect(insp.pdfaidPart).toBe(3);
    expect(insp.hasAF).toBe(true);
    expect(insp.embeddedFiles).toContain("factur-x.xml");
    expect(insp.fontEmbedded).toBe(true);
    expect(insp.hasOutputIntent).toBe(true);
  });

  it("le PDF reste un PDF valide (en-tête %PDF) après embarquement", async () => {
    const bytes = await hybridContainer();
    const header = String.fromCharCode(...bytes.slice(0, 4));
    expect(header).toBe("%PDF");
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it("un PDF simple (sans embarquement) N'annonce pas /AF ni XMP", async () => {
    const canonical = toCanonical(META, SELLER, BUYER, LINES);
    if (!canonical.ok) return;
    const plain = await renderInvoicePdf(canonical.value, loadGeistFont());
    const insp = inspectPdf(plain);
    expect(insp.hasAF).toBe(false);
    expect(insp.hasXmp).toBe(false);
    expect(insp.embeddedFiles).toHaveLength(0);
    // mais la police, elle, est bien embarquée dès le rendu lisible
    expect(insp.fontEmbedded).toBe(true);
  });

  it("le verdict reste honnête : jamais « conforme », toujours « NON CERTIFIÉ »", async () => {
    const bytes = await hybridContainer();
    const verdict = honestVerdict(inspectPdf(bytes));
    expect(verdict).toContain("NON CERTIFIÉ");
    expect(verdict.toLowerCase()).not.toContain("conforme");
    expect(verdict).toContain("Structure Factur-X observée");
  });
});

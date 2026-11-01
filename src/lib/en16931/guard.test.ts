/**
 * Feature 027 — T015 : garde d'émission EN 16931
 * 5 refus distincts, 0 numéro consommé.
 */
import { describe, it, expect } from "vitest";
import { checkEmissionReadiness } from "./guard";

describe("checkEmissionReadiness", () => {
  it("accepte un document complet", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: "FR",
      buyerTaxId: "FR96552100554",
      buyerTaxScheme: "EU_VAT",
      buyerCountryCode: "FR",
      operationNature: "goods",
      lineCount: 1,
    });
    expect(result.ok).toBe(true);
  });

  it("refuse si le pays du vendeur est manquant", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: null,
      buyerTaxId: "FR96552100554",
      buyerTaxScheme: "EU_VAT",
      buyerCountryCode: "FR",
      operationNature: "goods",
      lineCount: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("seller_country_missing");
      expect(result.missing).toEqual(["country_code"]);
    }
  });

  it("refuse si l'acheteur professionnel n'a pas de TVA", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: "FR",
      buyerTaxId: null,
      buyerTaxScheme: "EU_VAT",
      buyerCountryCode: "FR",
      operationNature: "goods",
      lineCount: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("buyer_tax_id_missing");
      expect(result.missing).toEqual(["tax_id"]);
    }
  });

  it("accepte un particulier sans TVA (scheme NONE)", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: "FR",
      buyerTaxId: null,
      buyerTaxScheme: "NONE",
      buyerCountryCode: "FR",
      operationNature: "goods",
      lineCount: 1,
    });
    expect(result.ok).toBe(true);
  });

  it("refuse si l'adresse de facturation est manquante", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: "FR",
      buyerTaxId: "FR96552100554",
      buyerTaxScheme: "EU_VAT",
      buyerCountryCode: null,
      operationNature: "goods",
      lineCount: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("buyer_address_missing");
      expect(result.missing).toEqual(["country_code"]);
    }
  });

  it("refuse si la nature de l'opération est manquante", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: "FR",
      buyerTaxId: "FR96552100554",
      buyerTaxScheme: "EU_VAT",
      buyerCountryCode: "FR",
      operationNature: null,
      lineCount: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("operation_nature_missing");
      expect(result.missing).toEqual(["operation_nature"]);
    }
  });

  it("refuse si le document n'a pas de ligne", () => {
    const result = checkEmissionReadiness({
      sellerCountryCode: "FR",
      buyerTaxId: "FR96552100554",
      buyerTaxScheme: "EU_VAT",
      buyerCountryCode: "FR",
      operationNature: "goods",
      lineCount: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing).toEqual(["lines"]);
    }
  });
});

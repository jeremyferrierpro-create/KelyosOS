/**
 * Feature 027 — le VENDEUR, testé sans base et sans réseau.
 *
 * Ce que ces tests figent, et pourquoi chacun compte :
 *   - le vendeur de test est COMPLET et passe la garde qu'il sert à prouver : une identité de
 *     test qui échouerait sa propre validation ne prouverait rien, elle bloquerait la preuve ;
 *   - ses valeurs sont structurellement impossibles à confondre avec une entreprise réelle
 *     (postal `00000`, SIREN `000000000`, aucun IBAN) ;
 *   - l'absence de pays est un refus NOMMÉ, jamais un repli sur « FR » ;
 *   - `missing` (absent) et `invalid` (mal formé) ne se mélangent pas : la correction n'est pas
 *     la même ;
 *   - un SIREN qui passe le Luhn n'est pas une entreprise : c'est la démonstration que le
 *     contrôle de forme n'est pas un annuaire.
 */
import { describe, it, expect } from "vitest";
import {
  bicIssue,
  blankToNull,
  ibanIssue,
  isSiren,
  isSiret,
  luhnValid,
  testSellerIsEmissionReady,
  testSellerProfile,
  validateCompanyProfile,
  vatNumberIssue,
  type CompanyProfileFields,
} from "./profile";
import { FISCAL_REFUSALS, fiscalRefusalMessage, isFiscalRefusal } from "@/lib/fiscal/refusal";

/** Profil minimal valide, dont chaque test dérive en cassant UNE chose. */
function validProfile(overrides: Partial<CompanyProfileFields> = {}): CompanyProfileFields {
  return {
    legalName: "Atelier Réel",
    legalForm: "SARL",
    addressLine1: "2 rue de l'Exemple",
    addressLine2: null,
    postalCode: "75002",
    city: "Paris",
    countryCode: "FR",
    siren: "732829320",
    siret: "73282932000074",
    // Clé calculée, pas recopiée : (12 + 3 × (732829320 mod 97)) mod 97 = 44.
    vatNumber: "FR44732829320",
    rcs: null,
    capitalCents: 500_000,
    capitalCurrency: "EUR",
    iban: "FR1420041010050500013M02606",
    bic: "PSSTFRPPXXX",
    vatOnDebits: false,
    locale: "fr-FR",
    email: "contact@exemple.test",
    phone: null,
    website: null,
    isTestData: false,
    ...overrides,
  };
}

describe("vendeur de test (D18)", () => {
  it("est complet et prêt pour l'émission", () => {
    const verdict = testSellerIsEmissionReady();
    expect(verdict.ok).toBe(true);
    if (verdict.ok) expect(verdict.value.isTestData).toBe(true);
  });

  it("porte des valeurs impossibles à confondre avec une entreprise réelle", () => {
    const seller = testSellerProfile();
    expect(seller.postalCode).toBe("00000"); // hors plage réelle 01000-95999
    expect(seller.city).toBe("VILLE DE TEST");
    expect(seller.siren).toBe("000000000");
    expect(seller.legalName).toContain("vendeur de test");
    expect(seller.email?.endsWith(".test")).toBe(true); // RFC 2606 : ne peut pas recevoir
    // Aucun IBAN : un IBAN de test invalide bloquerait l'enregistrement du profil.
    expect(seller.iban).toBeNull();
    expect(seller.bic).toBeNull();
  });

  it("porte une clé de TVA cohérente avec la règle française", () => {
    // (12 + 3 × 0) mod 97 = 12 → un numéro de test qui échouerait la clé serait inutilisable.
    expect(vatNumberIssue(testSellerProfile().vatNumber)).toBeNull();
  });
});

describe("formes contrôlables sans réseau", () => {
  it("reconnaît un SIREN valide et refuse une faute de frappe", () => {
    expect(isSiren("732829320")).toBe(true);
    expect(isSiren("732829321")).toBe(false); // Luhn
    expect(isSiren("73282932")).toBe(false); // longueur
    expect(luhnValid("000000000")).toBe(true); // le Luhn n'est PAS un annuaire
  });

  it("reconnaît un SIRET valide", () => {
    expect(isSiret("73282932000074")).toBe(true);
    expect(isSiret("73282932000075")).toBe(false);
  });

  it("refuse une clé de TVA française fausse", () => {
    expect(vatNumberIssue("FR44732829320")).toBeNull();
    const wrong = vatNumberIssue("FR45732829320");
    expect(wrong).not.toBeNull();
    expect(wrong).toContain("clé de contrôle incorrecte");
  });

  it("refuse un numéro de TVA hors forme, et accepte un numéro belge", () => {
    expect(vatNumberIssue("BE0417497106")).toBeNull();
    expect(vatNumberIssue("XX")).not.toBeNull();
  });

  it("contrôle l'IBAN par mod 97 — la faute de frappe, pas l'existence du compte", () => {
    expect(ibanIssue("FR1420041010050500013M02606")).toBeNull();
    expect(ibanIssue("FR1420041010050500013M02607")).toContain("mod 97");
    expect(ibanIssue("FR00")).toContain("longueur");
  });

  it("contrôle la forme du BIC", () => {
    expect(bicIssue("PSSTFRPPXXX")).toBeNull();
    expect(bicIssue("PSSTFRPP")).toBeNull(); // 8 caractères licites
    expect(bicIssue("PSSTFRXX")).toBeNull();
    expect(bicIssue("PSST")).not.toBeNull();
  });

  it("traite une zone blanche comme absente", () => {
    expect(blankToNull("   ")).toBeNull();
    expect(blankToNull(null)).toBeNull();
    expect(blankToNull(" a ")).toBe("a");
  });
});

describe("gardes du profil vendeur", () => {
  it("accepte un profil complet", () => {
    const verdict = validateCompanyProfile(validProfile());
    expect(verdict.ok).toBe(true);
  });

  it("refuse l'absence de pays sans jamais se rabattre sur FR", () => {
    const verdict = validateCompanyProfile(validProfile({ countryCode: null }));
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("seller_country_missing");
      expect(verdict.missing).toEqual(["countryCode"]);
    }
  });

  it("nomme les champs d'identité manquants", () => {
    const verdict = validateCompanyProfile(validProfile({ legalName: null, city: "  " }));
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("seller_identity_incomplete");
      expect(verdict.missing).toEqual(expect.arrayContaining(["legalName", "city"]));
    }
  });

  it("distingue un identifiant fiscal ABSENT d'un identifiant MAL FORMÉ", () => {
    const absent = validateCompanyProfile(
      validProfile({ siren: null, siret: null, vatNumber: null }),
    );
    expect(absent.ok).toBe(false);
    if (!absent.ok) {
      expect(absent.reason).toBe("seller_tax_id_missing");
      expect(absent.invalid).toEqual([]);
    }

    const malformed = validateCompanyProfile(validProfile({ siren: "732829321" }));
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.reason).toBe("seller_identity_incomplete");
      expect(malformed.missing).toEqual([]);
      expect(malformed.invalid.join(" ")).toContain("siren");
    }
  });

  it("refuse un SIRET qui ne commence pas par le SIREN", () => {
    // Le SIRET est valide au Luhn, et le SIREN aussi : seul leur DÉSACCORD est en cause.
    const verdict = validateCompanyProfile(
      validProfile({ siren: "552100554", siret: "73282932000074" }),
    );
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.invalid.join(" ")).toContain("commencer par le SIREN");
  });

  it("refuse une option TVA sur les débits non déclarée au lieu de la supposer", () => {
    const verdict = validateCompanyProfile(validProfile({ vatOnDebits: null }));
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toBe("vat_on_debits_undeclared");
  });

  it("refuse un IBAN invalide présent, et accepte son absence", () => {
    const invalid = validateCompanyProfile(validProfile({ iban: "FR1420041010050500013M02607" }));
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.invalid.join(" ")).toContain("iban");

    expect(validateCompanyProfile(validProfile({ iban: null, bic: null })).ok).toBe(true);
  });
});

describe("vocabulaire des refus", () => {
  it("ne contient que des codes connus, et les reconnaît", () => {
    expect(FISCAL_REFUSALS.length).toBeGreaterThanOrEqual(20);
    for (const code of FISCAL_REFUSALS) expect(isFiscalRefusal(code)).toBe(true);
    expect(isFiscalRefusal("erreur_inconnue")).toBe(false);
  });

  it("produit un message qui nomme le champ, jamais « erreur inattendue »", () => {
    const message = fiscalRefusalMessage("seller_identity_incomplete", ["legalName"], ["siren"]);
    expect(message).toContain("legalName");
    expect(message).toContain("siren");
    expect(message.toLowerCase()).not.toContain("inattendue");
  });
});

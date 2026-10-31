/**
 * Feature 027 — test 1 du plan : **la complétude d'une partie dépend du type ET du pays**.
 *
 * L'attente canonique, écrite telle quelle dans `plan.md` § 6 : « un particulier sans SIREN est
 * **complet**, un professionnel sans SIREN ne l'est pas ». C'est le point exact où un produit
 * français se trahit : il demande un SIREN à tout le monde, ou n'en demande à personne.
 *
 * Ce que ces tests figent en plus :
 *   - un pays hors table → `country_pack_missing` avec **le pays nommé**, jamais un repli français ;
 *   - la Belgique n'exige pas `FR_SIREN` mais `EU_VAT` : la règle suit le pays, pas le code ;
 *   - un SIREN présent et mal formé tombe dans `invalid`, un SIREN absent dans `missing` : deux
 *     corrections différentes, et l'écran doit les distinguer ;
 *   - `party_type = null` n'est pas « entreprise par défaut ».
 */
import { describe, it, expect } from "vitest";
import {
  isPartyType,
  partyCompleteness,
  partyCountry,
  partyFieldLabel,
  requiredFieldsFor,
  taxIdShapeIssue,
  type PartyLike,
} from "./party";

/** Acheteur français professionnel, complet ; chaque test casse UNE chose. */
function frCompany(overrides: Partial<PartyLike> = {}): PartyLike {
  return {
    partyType: "company",
    name: "Menuiserie Dupont",
    legalForm: "SARL",
    countryCode: null,
    taxIds: [{ scheme: "FR_SIREN", value: "732829320" }],
    addresses: [
      {
        role: "billing",
        line1: "2 rue de l'Exemple",
        postalCode: "75002",
        city: "Paris",
        countryCode: "FR",
      },
    ],
    ...overrides,
  };
}

function frIndividual(overrides: Partial<PartyLike> = {}): PartyLike {
  return {
    partyType: "individual",
    name: "Camille Bernard",
    firstName: "Camille",
    lastName: "Bernard",
    countryCode: null,
    taxIds: [],
    addresses: [
      {
        role: "billing",
        line1: "4 rue des Lilas",
        postalCode: "69003",
        city: "Lyon",
        countryCode: "FR",
      },
    ],
    ...overrides,
  };
}

describe("party · le type et le pays décident des champs obligatoires", () => {
  it("un particulier français sans SIREN est COMPLET", () => {
    const result = partyCompleteness(frIndividual());
    expect(result.ok).toBe(true);
  });

  it("un professionnel français sans SIREN est INCOMPLET, et le manque est nommé", () => {
    const result = partyCompleteness(frCompany({ taxIds: [] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("buyer_party_incomplete");
    expect(result.missing).toContain("FR_SIREN");
    expect(result.invalid).toEqual([]);
  });

  it("requiredFieldsFor : aucun identifiant exigé d'un particulier, SIREN exigé d'une entreprise (FR)", () => {
    expect(requiredFieldsFor("individual", "FR")).toEqual({ ok: true, value: [] });
    expect(requiredFieldsFor("company", "FR")).toEqual({ ok: true, value: ["FR_SIREN"] });
  });

  it("la Belgique n'exige pas le SIREN français mais un numéro de TVA", () => {
    const beCompany = requiredFieldsFor("company", "BE");
    expect(beCompany.ok).toBe(true);
    if (!beCompany.ok) return;
    expect(beCompany.value).toEqual(["EU_VAT"]);
    expect(beCompany.value).not.toContain("FR_SIREN");
  });

  it("un acheteur belge sans SIREN mais avec un numéro de TVA est complet", () => {
    const party: PartyLike = {
      partyType: "company",
      name: "BVBA Voorbeeld",
      legalForm: "BV",
      countryCode: "BE",
      taxIds: [{ scheme: "EU_VAT", value: "BE0477478961" }],
      addresses: [
        { role: "billing", line1: "Kerkstraat 1", postalCode: "9000", city: "Gent", countryCode: "BE" },
      ],
    };
    const result = partyCompleteness(party);
    expect(result.ok).toBe(true);
  });

  it("un pays hors table refuse par country_pack_missing EN NOMMANT LE PAYS — jamais un repli français", () => {
    const result = requiredFieldsFor("company", "DE");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("country_pack_missing");
    expect(result.missing).toEqual(["pays:DE"]);
  });

  it("une partie allemande sans règle n'est pas émise, et le refus porte DE", () => {
    const party: PartyLike = {
      partyType: "company",
      name: "Beispiel GmbH",
      legalForm: "GmbH",
      countryCode: "DE",
      taxIds: [{ scheme: "EU_VAT", value: "DE812345678" }],
      addresses: [{ role: "billing", line1: "Hauptstr. 1", postalCode: "10115", city: "Berlin", countryCode: "DE" }],
    };
    const result = partyCompleteness(party);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("country_pack_missing");
    expect(result.missing).toContain("pays:DE");
  });

  it("party_type null = non qualifié, et non « entreprise par défaut »", () => {
    const result = partyCompleteness(frCompany({ partyType: null }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("buyer_party_type_missing");
    expect(result.missing).toEqual(["partyType"]);
    expect(result.invalid).toEqual([]);
  });

  it("un type inconnu ('society') est refusé comme mal formé, pas comme manquant", () => {
    const result = partyCompleteness(frCompany({ partyType: "society" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("buyer_party_type_missing");
    expect(result.invalid).toEqual(["partyType:society"]);
  });
});

describe("party · missing et invalid ne se mélangent pas", () => {
  it("un SIREN présent qui échoue Luhn est INVALIDE, non absent", () => {
    const result = partyCompleteness(frCompany({ taxIds: [{ scheme: "FR_SIREN", value: "123456789" }] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing).not.toContain("FR_SIREN");
    expect(result.invalid.join(" ")).toContain("FR_SIREN");
  });

  it("le contrôle de forme est unique : le SIREN du vendeur et celui de l'acheteur obéissent au même Luhn", () => {
    expect(taxIdShapeIssue({ scheme: "FR_SIREN", value: "732829320" })).toBeNull();
    expect(taxIdShapeIssue({ scheme: "FR_SIREN", value: "123456789" })).not.toBeNull();
    expect(taxIdShapeIssue({ scheme: "FR_SIRET", value: "73282932000074" })).toBeNull();
  });

  it("une clé de TVA fausse est refusée nommément sur l'acheteur aussi", () => {
    // FR + 44 : la clé attendue pour 732829320 est 44, mesurée ; ici on casse la clé.
    const issue = taxIdShapeIssue({ scheme: "EU_VAT", value: "FR45732829320" });
    expect(issue).not.toBeNull();
    expect(String(issue)).toContain("clé");
  });

  it("OTHER n'est jugé que sur la non-vacuité — le module ne prétend pas valider un schéma inconnu", () => {
    expect(taxIdShapeIssue({ scheme: "OTHER", value: "123" })).toBeNull();
    expect(taxIdShapeIssue({ scheme: "OTHER", value: "   " })).toBe("valeur vide");
  });

  it("un schéma hors liste est dit, même si la base le laisserait passer", () => {
    expect(taxIdShapeIssue({ scheme: "DE_USt", value: "123" })).toContain("schéma inconnu");
  });
});

describe("party · le pays vient de la partie, sinon de l'adresse de facturation", () => {
  it("partyCountry : pays déclaré prioritaire, sinon pays de la billing", () => {
    expect(partyCountry(frCompany({ countryCode: "FR" }))).toBe("FR");
    expect(partyCountry(frCompany({ countryCode: null }))).toBe("FR");
    expect(partyCountry(frCompany({ countryCode: " be " }))).toBe("BE");
  });

  it("aucune adresse et aucun pays = buyer_address_missing (le lieu de taxation est indéterminable)", () => {
    const result = partyCompleteness(frCompany({ countryCode: null, addresses: [] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("buyer_address_missing");
    expect(result.missing).toEqual(["adresse:billing"]);
  });

  it("un pays déclaré contredit par l'adresse de facturation est une invalidité, pas un manque", () => {
    const result = partyCompleteness(frCompany({ countryCode: "BE" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("buyer_party_incomplete");
    expect(result.invalid.join(" ")).toContain("adresse_FR");
  });

  it("le nom manque, et le particulier sans prénom aussi (FR-002)", () => {
    const noName = partyCompleteness(frCompany({ name: "  " }));
    expect(noName.ok).toBe(false);
    if (noName.ok) return;
    expect(noName.missing).toContain("name");

    const noFirst = partyCompleteness(frIndividual({ firstName: null }));
    expect(noFirst.ok).toBe(false);
    if (noFirst.ok) return;
    expect(noFirst.missing).toContain("firstName");

    const noLegalForm = partyCompleteness(frCompany({ legalForm: null }));
    expect(noLegalForm.ok).toBe(false);
    if (noLegalForm.ok) return;
    expect(noLegalForm.missing).toContain("legalForm");
  });

  it("isPartyType et les libellés : un écran ne traduit pas un code en devinant", () => {
    expect(isPartyType("company")).toBe(true);
    expect(isPartyType("society")).toBe(false);
    expect(partyFieldLabel("FR_SIREN")).toBe("numéro SIREN du client");
    expect(partyFieldLabel("inconnu")).toBe("inconnu");
  });
});

/**
 * L'adresse est jugée EN ENTIER, comme `assertMentions` la juge au dépôt (BT-35/37/38 pour
 * l'acheteur, idem pour un destinataire gelé en `ship_to`). Un écart entre la checklist et
 * l'émission rendrait la checklist menteuse : verte à l'écran, 422 au dépôt.
 */
describe("party · l'adresse est jugée en entier, jamais sur sa seule ligne 1", () => {
  it("une adresse de facturation réduite à la ligne 1 nomme le code postal ET la ville", () => {
    const result = partyCompleteness(
      frCompany({
        addresses: [{ role: "billing", line1: "2 rue de l'Exemple", countryCode: "FR" }],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing).toContain("adresse:billing:postalCode");
    expect(result.missing).toContain("adresse:billing:city");
  });

  it("une ligne 1 vide est un manque nommé, pas une adresse acceptée", () => {
    const result = partyCompleteness(
      frCompany({
        addresses: [{ role: "billing", line1: "   ", postalCode: "75002", city: "Paris", countryCode: "FR" }],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing).toContain("adresse:billing:line1");
  });

  it("une adresse de livraison déclarée est jugée en entier (elle sera gelée en ship_to)", () => {
    const result = partyCompleteness(
      frCompany({
        addresses: [
          { role: "billing", line1: "2 rue de l'Exemple", postalCode: "75002", city: "Paris", countryCode: "FR" },
          { role: "delivery", line1: "Entrepôt 4", countryCode: "FR" },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing).toContain("adresse:delivery:postalCode");
    expect(result.missing).toContain("adresse:delivery:city");
  });

  it("une adresse de livraison complète laisse la fiche complète", () => {
    const result = partyCompleteness(
      frCompany({
        addresses: [
          { role: "billing", line1: "2 rue de l'Exemple", postalCode: "75002", city: "Paris", countryCode: "FR" },
          { role: "delivery", line1: "Entrepôt 4", postalCode: "33000", city: "Bordeaux", countryCode: "FR" },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("une adresse de livraison vide n'exige rien : elle n'est jamais gelée", () => {
    const result = partyCompleteness(
      frCompany({
        addresses: [
          { role: "billing", line1: "2 rue de l'Exemple", postalCode: "75002", city: "Paris", countryCode: "FR" },
          { role: "delivery", line1: "", countryCode: "" },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("les nouveaux manques ont un libellé français — l'écran ne devine pas le code", () => {
    expect(partyFieldLabel("adresse:billing:postalCode")).toBe("code postal de l'adresse de facturation");
    expect(partyFieldLabel("adresse:delivery:city")).toBe("ville de l'adresse de livraison");
  });
});

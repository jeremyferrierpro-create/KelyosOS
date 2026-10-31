/**
 * Feature 027 — la **complétude d'une partie** (module PUR, sans I/O).
 *
 * Une `crm_contacts` n'est pas un annuaire commercial : c'est l'**acheteur** d'une facture. Et un
 * acheteur ne se valide pas de la même façon selon deux questions indépendantes :
 *
 *   1. **qui est-il ?** un particulier (`individual`) ou une entreprise (`company`) — FR-002. La
 *      réponse change la liste des champs obligatoires, pas seulement leur libellé : `party_type` est
 *      NULLABLE en base précisément parce qu'un contact historique n'a jamais été qualifié.
 *      Non qualifié = refus `buyer_party_type_missing`, pas « professionnel par défaut ». Une
 *      qualification inventée ferait d'un particulier une entreprise redevable.
 *   2. **dans quel pays est-il ?** un client belge n'a pas de SIREN ; un client allemand n'a pas
 *      de numéro de TVA français. Exiger le SIREN d'un Belge serait une règle française appliquée
 *      à la Belgique — exactement le défaut que FR-005 interdit. D'où une **table de règles par
 *      pays**, et un refus nommé pour tout pays qui n'y figure pas.
 *
 * Source de la règle française (mesurée le 30/10/2026, page « Mentions obligatoires sur une
 * facture », entreprendre.service-public.gouv.fr/vosdroits/F31808, **vérifié le 11 août 2026**) :
 * parmi les quatre nouvelles mentions imposées par la réforme de facturation électronique figure
 * le « **numéro Siren du client, lorsqu'il s'agit d'une entreprise** ». Pour un particulier, la
 * page exige « nom complet, adresse du client (**sauf opposition** pour un particulier) » :
 * l'adresse d'un particulier n'est donc **pas** une condition d'émission ici.
 *
 * BELGIQUE, et c'est dit honnêtement : la page officielle du SPF Finances sur les mentions
 * obligatoires était **inaccessible** à la vérification (connexion fermée par l'hôte distant,
 * mesuré le 30/10/2026). La règle posée pour `BE` — tout acheteur professionnel identifié par son
 * **numéro de TVA** — est donc une **règle produit** cohérente avec le régime `peppol_b2b_mandatory`
 * du pack, et non une citation du code de la TVA belge. Elle est marquée `À CONSOLIDER` : tant que
 * la source manque, la règle ne doit pas être présentée à l'écran comme une obligation légale.
 *
 * La validation de **forme** des identifiants vit ici (FR-003) : la base ne juge que la
 * non-vacuité (`char_length between 1 and 40`). Un `FR_SIREN` de neuf chiffres qui échoue Luhn est
 * donc acceptable en base et refusé par le produit — et les deux jouent, comme dans `fiscal/tax.ts`.
 * Les algorithmes (Luhn, clé de TVA, SIRET) sont **importés** de `@/lib/company/profile` : deux
 * implémentations du même contrôle finiraient par diverger, et le vendeur et l'acheteur doivent
 * obéir au même mètre.
 */
import {
  isSiren,
  isSiret,
  vatNumberIssue,
} from "@/lib/company/profile";
import { refusal, type Guarded } from "@/lib/fiscal/refusal";

/** Types de partie admis par le `CHECK` `crm_contacts_party_type_chk` (migration 0022). */
export const PARTY_TYPES = ["individual", "company"] as const;
export type PartyType = (typeof PARTY_TYPES)[number];

export function isPartyType(value: unknown): value is PartyType {
  return typeof value === "string" && (PARTY_TYPES as readonly string[]).includes(value);
}

/** Schémas d'identifiant admis par `crm_party_tax_ids_scheme_chk`. */
export const TAX_ID_SCHEMES = ["FR_SIREN", "FR_SIRET", "EU_VAT", "OTHER"] as const;
export type TaxIdScheme = (typeof TAX_ID_SCHEMES)[number];

export const ADDRESS_ROLES = ["billing", "delivery", "other"] as const;
export type AddressRole = (typeof ADDRESS_ROLES)[number];

export interface PartyTaxIdLike {
  scheme: string;
  value: string;
  countryCode?: string | null;
}

export interface PartyAddressLike {
  role: string;
  line1: string;
  line2?: string | null;
  postalCode?: string | null;
  city?: string | null;
  /** `NOT NULL` en base : une adresse sans pays n'est pas facturable. */
  countryCode: string;
}

/**
 * La partie telle que le dépôt la lit (`crm_contacts` + ses lignes). Le module ne touche **aucune**
 * colonne : il juge, et le dépôt écrira ce qu'il faut compléter.
 */
export interface PartyLike {
  partyType: string | null;
  /** Dénomination ou nom complet (`crm_contacts.name`). */
  name: string | null;
  legalForm?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  /**
   * Pays de la partie. S'il manque, il est **déduit** de l'adresse de facturation : inventer un
   * pays à partir d'un code postal français serait faire croire qu'un code postal prouve une
   * nationalité fiscale.
   */
  countryCode?: string | null;
  taxIds: readonly PartyTaxIdLike[];
  addresses: readonly PartyAddressLike[];
}

/**
 * Règles par pays : ce que l'identité de la partie doit comporter **avant d'émettre**. Une table,
 * et non des `if` disséminés, parce qu'un pays de plus est une ligne de plus — pas une branche.
 * `À CONSOLIDER` = la source officielle du pays n'a pas pu être relevée (voir en-tête du module).
 */
const PARTY_RULES: Record<string, { individual: string[]; company: string[]; note: string }> = {
  FR: {
    individual: [],
    company: ["FR_SIREN"],
    note: "SIREN du client obligatoire pour un client entreprise (service-public F31808, vérifié 11/08/2026)",
  },
  BE: {
    individual: [],
    company: ["EU_VAT"],
    note: "À CONSOLIDER — source SPF Finances inaccessible le 30/10/2026 ; règle produit alignée sur le régime peppol_b2b_mandatory",
  },
};

export function isCountryModeled(countryCode: string | null | undefined): boolean {
  return typeof countryCode === "string" && Object.prototype.hasOwnProperty.call(PARTY_RULES, countryCode);
}

/** Le pays de la partie : déclaré, sinon le pays de l'adresse de facturation. `null` sinon. */
export function partyCountry(party: PartyLike): string | null {
  const declared = (party.countryCode ?? "").trim().toUpperCase();
  if (declared.length > 0) return declared;
  const billing = party.addresses.find((a) => a.role === "billing");
  const fromAddress = (billing?.countryCode ?? "").trim().toUpperCase();
  return fromAddress.length > 0 ? fromAddress : null;
}

/**
 * Les identifiants exigés d'une partie, dans un pays donné.
 * Deux refus distincts, parce que les deux réparations diffèrent :
 *   - type inconnu → `buyer_party_type_missing` (c'est le type qu'il faut saisir) ;
 *   - pays hors table → `country_pack_missing` avec **le pays nommé** : jamais de repli sur la
 *     règle française, qui ferait d'un Allemand un Français fiscal (FR-005).
 */
export function requiredFieldsFor(
  partyType: PartyType,
  countryCode: string,
): Guarded<string[]> {
  if (!isPartyType(partyType)) {
    return refusal("buyer_party_type_missing", ["partyType"], [`partyType:${String(partyType)}`]);
  }
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    return refusal("country_pack_missing", [], [`countryCode:${countryCode}`]);
  }
  const rules = PARTY_RULES[countryCode];
  if (rules === undefined) {
    return refusal("country_pack_missing", [`pays:${countryCode}`], []);
  }
  return { ok: true, value: partyType === "company" ? [...rules.company] : [...rules.individual] };
}

/**
 * La forme d'un identifiant, par schéma. C'est FR-003 : le schéma DIT à quoi obéit le numéro, donc
 * comment le juger. `OTHER` n'est jugé que sur la non-vacuité — pretendre valider « un truc
 * d'ailleurs » produirait un faux sentiment de conformité.
 */
export function taxIdShapeIssue(taxId: PartyTaxIdLike): string | null {
  const value = (taxId.value ?? "").trim().toUpperCase().replace(/\s/g, "");
  if (value.length === 0) return "valeur vide";
  switch (taxId.scheme) {
    case "FR_SIREN":
      return isSiren(value) ? null : "9 chiffres, contrôle de Luhn";
    case "FR_SIRET":
      return isSiret(value) ? null : "14 chiffres, contrôle de Luhn";
    case "EU_VAT":
      return vatNumberIssue(value);
    case "OTHER":
      return null;
    default:
      return `schéma inconnu : ${String(taxId.scheme)}`;
  }
}

/** Une partie « complète » se voit-elle émettre ? Le succès porte la partie, pas un booléen. */
export interface CompleteParty extends PartyLike {
  partyType: PartyType;
}

/**
 * Le regard d'émission sur l'acheteur. Ordre des refus : type → pays → adresse → identifiants, car
 * chaque réponse conditionne la suivante (on ne peut pas exiger un SIREN d'un acheteur dont on ignore
 * s'il est une entreprise, ni dans quel pays il est).
 *
 * `missing` liste ce qui doit être **saisi**, `invalid` ce qui est **mal formé**. La distinction
 * n'est pas cosmétique : « ajoutez le SIREN » et « votre SIREN échoue Luhn » ne s'obéissent pas de
 * la même façon, et un écran qui ne montre que le premier mot ferait perdre du temps à l'opérateur.
 */
export function partyCompleteness(party: PartyLike): Guarded<CompleteParty> {
  if (!isPartyType(party.partyType)) {
    return refusal(
      "buyer_party_type_missing",
      ["partyType"],
      party.partyType === null ? [] : [`partyType:${String(party.partyType)}`],
    );
  }

  const country = partyCountry(party);
  if (country === null) {
    // Ni pays déclaré ni adresse de facturation : le lieu de taxation est indéterminable, donc la
    // catégorie de TVA non plus. C'est un manque d'adresse autant qu'un manque de pays, et le motif
    // le plus actionnable est l'adresse.
    return refusal("buyer_address_missing", ["adresse:billing"], []);
  }

  const required = requiredFieldsFor(party.partyType, country);
  if (!required.ok) return required;

  const missing: string[] = [];
  const invalid: string[] = [];

  const name = (party.name ?? "").trim();
  if (name.length === 0) missing.push("name");
  if (party.partyType === "individual") {
    // FR-002 : un particulier exige nom **et** prénom. Un nom de famille seul ne désigne personne
    // de façon opposable, et le champ `name` seul ne prouve pas qu'il s'agit du nom complet.
    if ((party.firstName ?? "").trim().length === 0) missing.push("firstName");
    if ((party.lastName ?? "").trim().length === 0) missing.push("lastName");
  } else if ((party.legalForm ?? "").trim().length === 0) {
    // FR-002 : une entreprise porte une forme juridique (« SAS », « SRL »…), pas un prénom.
    missing.push("legalForm");
  }

  const billing = party.addresses.find((a) => a.role === "billing");
  if (billing === undefined) {
    missing.push("adresse:billing");
  } else {
    // Une adresse de facturation n'est pas « une ligne 1 » : l'émission (`assertMentions`) exige
    // aussi le code postal et la ville (BT-38 / BT-37). Les taire ici ferait annoncer « acheteur
    // complet » à un écran qui rendrait ensuite un 422 au dépôt.
    if ((billing.line1 ?? "").trim().length === 0) missing.push("adresse:billing:line1");
    if ((billing.postalCode ?? "").trim().length === 0) missing.push("adresse:billing:postalCode");
    if ((billing.city ?? "").trim().length === 0) missing.push("adresse:billing:city");
    if (billing.countryCode !== country) {
      invalid.push(`pays:adresse_${billing.countryCode}≠parti_${country}`);
    }
  }

  // Adresse de livraison : FACULTATIVE. Mais si une ligne 1 existe, le dépôt la gèle en `ship_to`
  // (voir `erp/repository.ts`) et l'émission la juge ENTIÈRE — même exigence, donc, et seulement
  // dans ce cas : une adresse vide n'est jamais gelée, elle ne doit donc rien exiger.
  const delivery = party.addresses.find(
    (a) => a.role === "delivery" && (a.line1 ?? "").trim().length > 0,
  );
  if (delivery !== undefined) {
    if ((delivery.postalCode ?? "").trim().length === 0) missing.push("adresse:delivery:postalCode");
    if ((delivery.city ?? "").trim().length === 0) missing.push("adresse:delivery:city");
    if (!/^[A-Z]{2}$/.test((delivery.countryCode ?? "").trim().toUpperCase())) {
      missing.push("adresse:delivery:countryCode");
    }
  }

  for (const scheme of required.value) {
    if (!party.taxIds.some((t) => t.scheme === scheme)) missing.push(scheme);
  }
  for (const taxId of party.taxIds) {
    const issue = taxIdShapeIssue(taxId);
    if (issue !== null) invalid.push(`${taxId.scheme}:${issue}`);
  }

  if (missing.length > 0 || invalid.length > 0) {
    return refusal("buyer_party_incomplete", missing, invalid);
  }

  return { ok: true, value: party as CompleteParty };
}

/** Libellés français des champs de partie, pour qu'un écran ne traduise pas un code en devinant. */
export const PARTY_FIELD_LABELS: Record<string, string> = {
  partyType: "type de partie (particulier ou entreprise)",
  name: "dénomination ou nom complet",
  firstName: "prénom",
  lastName: "nom",
  legalForm: "forme juridique",
  "adresse:billing": "adresse de facturation",
  "adresse:billing:line1": "adresse de facturation (ligne 1)",
  "adresse:billing:postalCode": "code postal de l'adresse de facturation",
  "adresse:billing:city": "ville de l'adresse de facturation",
  "adresse:delivery:postalCode": "code postal de l'adresse de livraison",
  "adresse:delivery:city": "ville de l'adresse de livraison",
  "adresse:delivery:countryCode": "pays de l'adresse de livraison",
  FR_SIREN: "numéro SIREN du client",
  FR_SIRET: "numéro SIRET du client",
  EU_VAT: "numéro de TVA intracommunautaire",
};

export function partyFieldLabel(field: string): string {
  return PARTY_FIELD_LABELS[field] ?? field;
}

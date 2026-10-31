/**
 * Feature 027 — IDENTITÉ LÉGALE DU VENDEUR (module PUR, sans I/O).
 *
 * Contexte mesuré le 30/10/2026 : `kernel_tenants` ne portait AUCUNE identité (`id`, `slug`,
 * `name`, `is_demo`, `created_at`). Le vendeur n'existait donc nulle part, et aucune facture
 * émise n'était opposable — pas même sur papier. La migration 0022 ouvre les colonnes ; ce
 * module dit quand elles sont REMPLIES, et refuse en nommant ce qui manque.
 *
 * Deux principes non négociables :
 *   1. **aucune valeur par défaut** : ni « FR », ni « 20 % », ni `vatOnDebits = false` supposé.
 *      Une option fiscale non déclarée est un refus (`vat_on_debits_undeclared`), pas un choix
 *      fait à la place de l'entreprise ;
 *   2. **le pays du vendeur est la clé de tout** : sans lui, aucun pack ne s'applique et
 *      l'émission s'arrête (`seller_country_missing`). C'est ce qui rend un vendeur belge
 *      représentable sans une seule ligne de code française.
 *
 * Ce que ce module ne valide PAS : la validité légale d'une adresse, l'existence réelle d'un
 * SIREN (c'est le rôle d'un annuaire, voir `lookup.ts`), ni la conformité d'un PDF. Il valide
 * des FORMES — celles que la base ne sait pas juger (Luhn, clé de TVA, IBAN mod 97).
 */
import { refusal, type Guarded } from "@/lib/fiscal/refusal";

/** Les colonnes d'identité de `kernel_tenants` (0022), telles que l'écran les saisit. */
export interface CompanyProfileFields {
  legalName: string | null;
  legalForm: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  city: string | null;
  countryCode: string | null;
  siren: string | null;
  siret: string | null;
  vatNumber: string | null;
  rcs: string | null;
  capitalCents: number | null;
  capitalCurrency: string | null;
  iban: string | null;
  bic: string | null;
  vatOnDebits: boolean | null;
  locale: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  isTestData: boolean;
}

/** Ce que l'émission exige réellement (sous-ensemble du profil complet). */
export const REQUIRED_PROFILE_FIELDS = [
  "legalName",
  "legalForm",
  "addressLine1",
  "postalCode",
  "city",
  "countryCode",
] as const;

/** Une chaîne « vide » vaut absente : un formulaire laissé blanc n'est pas une valeur. */
export function blankToNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Chiffres seuls. */
function digitsOnly(value: string): boolean {
  return /^[0-9]+$/.test(value);
}

/**
 * Contrôle de Luhn — le seul contrôle que SIREN et SIRET partagent.
 * Il attrape une faute de frappe, PAS une entreprise inexistante : `000000000` le passe.
 */
export function luhnValid(raw: string): boolean {
  if (!digitsOnly(raw) || raw.length < 2) return false;
  let sum = 0;
  let double = false;
  for (let i = raw.length - 1; i >= 0; i -= 1) {
    let digit = raw.charCodeAt(i) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export function isSiren(raw: string | null): boolean {
  return raw !== null && /^[0-9]{9}$/.test(raw) && luhnValid(raw);
}

export function isSiret(raw: string | null): boolean {
  return raw !== null && /^[0-9]{14}$/.test(raw) && luhnValid(raw);
}

/**
 * Numéro de TVA intracommunautaire : deux lettres de pays, puis un corps alphanumérique.
 * Pour la FRANCE seulement, la clé est vérifiable : `clé = (12 + 3 × SIREN) mod 97`.
 * Pour les autres États membres, la forme est contrôlée et la validité réelle appartient à
 * VIES — qui n'est pas appelé ici (aucune sortie réseau dans un module pur).
 */
export function vatNumberIssue(raw: string | null): string | null {
  if (raw === null) return null;
  const value = raw.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9A-Z]{2,15}$/.test(value)) return "forme attendue : 2 lettres de pays + 2 à 15 caractères";
  if (value.startsWith("FR")) {
    const key = value.slice(2, 4);
    const siren = value.slice(4);
    if (!/^[0-9]{9}$/.test(siren)) return "un numéro français se termine par 9 chiffres (SIREN)";
    if (/^[0-9]{2}$/.test(key)) {
      const expected = (12 + 3 * (Number(siren) % 97)) % 97;
      if (Number(key) !== expected) return `clé de contrôle incorrecte (attendu ${String(expected).padStart(2, "0")})`;
    }
    // Clé alphanumérique : sa validité ne se vérifie pas hors VIES — on ne prétend pas le faire.
  }
  return null;
}

/**
 * IBAN : ISO 13616. On applique l'algorithme mod 97 (déplacer les 4 premiers caractères à la
 * fin, convertir les lettres en 10-35, reste = 1). On ne contrôle PAS la longueur par pays :
 * une table de 80 pays serait une seconde vérité à maintenir, et mod 97 attrape déjà les fautes
 * de frappe, qui sont l'immense majorité des erreurs réelles.
 */
export function ibanIssue(raw: string | null): string | null {
  if (raw === null) return null;
  const value = raw.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(value)) return "longueur ou alphabet invalide";
  const rearranged = value.slice(4) + value.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const chunk = /[0-9]/.test(char)
      ? char
      : String(char.charCodeAt(0) - 55);
    for (const digit of chunk) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder === 1 ? null : "clé de contrôle IBAN incorrecte (mod 97 ≠ 1)";
}

/** BIC : 8 ou 11 caractères, 4 lettres de banque + 2 lettres de pays + 2 alphanumériques. */
export function bicIssue(raw: string | null): string | null {
  if (raw === null) return null;
  const value = raw.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{6}[0-9A-Z]{2}([0-9A-Z]{3})?$/.test(value)) return "forme attendue : 8 ou 11 caractères BIC";
  return null;
}

/**
 * Problèmes de FORME, PAR CHAMP. La distinction avec `validateCompanyProfile` est le point.
 *
 * Une écriture partial ne doit refuser QUE ce que le client propose. Sans cela, une valeur déjà
 * présente en base et invalide (le cas réel du vendeur de test seedé par 0022 avec une clé de TVA
 * fausse) bloquerait LA MOINDRE correction du formulaire : l'utilisateur se heurterait à un refus
 * portant sur un champ qu'il n'a pas touché, et ne pourrait plus jamais réparer la valeur.
 * `validateCompanyProfile`, lui, juge le profil COMPLET — c'est le regard de l'émission.
 */
export function profileFormIssues(profile: CompanyProfileFields): Record<string, string> {
  const issues: Record<string, string> = {};

  const country = blankToNull(profile.countryCode);
  if (country !== null && !/^[A-Z]{2}$/.test(country)) {
    issues.countryCode = "code ISO à 2 lettres majuscules";
  }

  const siren = blankToNull(profile.siren);
  const siret = blankToNull(profile.siret);
  if (siren !== null && !isSiren(siren)) issues.siren = "9 chiffres, contrôle de Luhn";
  if (siret !== null && !isSiret(siret)) issues.siret = "14 chiffres, contrôle de Luhn";
  if (siren !== null && siret !== null && !siret.startsWith(siren)) {
    issues.siret = "doit commencer par le SIREN de l'établissement";
  }

  const vatProblem = vatNumberIssue(blankToNull(profile.vatNumber));
  if (vatProblem !== null) issues.vatNumber = vatProblem;
  const ibanProblem = ibanIssue(blankToNull(profile.iban));
  if (ibanProblem !== null) issues.iban = ibanProblem;
  const bicProblem = bicIssue(blankToNull(profile.bic));
  if (bicProblem !== null) issues.bic = bicProblem;

  if (profile.capitalCents !== null && (!Number.isInteger(profile.capitalCents) || profile.capitalCents < 0)) {
    issues.capitalCents = "entier de centimes positif";
  }

  return issues;
}

/**
 * Valide le profil vendeur pour l'ÉMISSION. Ne modifie rien, ne devine rien.
 * L'ordre des refus est celui de l'importance : pays → identité → identifiant → option fiscale.
 */
export function validateCompanyProfile(
  profile: CompanyProfileFields,
): Guarded<CompanyProfileFields> {
  const missing: string[] = [];

  const country = blankToNull(profile.countryCode);
  // Le pays est la clé de voûte : sans lui AUCUN pack de règles ne s'applique, et la forme d'un
  // code mal saisi se retrouve déjà dans `profileFormIssues` (champ présent mais non ISO).
  if (country === null) return refusal("seller_country_missing", ["countryCode"], []);

  for (const field of REQUIRED_PROFILE_FIELDS) {
    if (field === "countryCode") continue;
    if (blankToNull(profile[field] as string | null) === null) missing.push(field);
  }

  const siren = blankToNull(profile.siren);
  const siret = blankToNull(profile.siret);
  const vat = blankToNull(profile.vatNumber);
  if (siren === null && siret === null && vat === null) missing.push("identifiant fiscal (SIREN, SIRET ou TVA)");

  const invalid = Object.entries(profileFormIssues(profile)).map(
    ([field, problem]) => `${field} (${problem})`,
  );

  if (missing.length > 0 || invalid.length > 0) {
    // Un identifiant fiscal absent a son propre motif : c'est un manque qu'un formulaire ne
    // peut pas ignorer, alors que les autres champs obligatoires sont des mentions d'identité.
    const onlyTaxIdMissing =
      missing.length === 1 && missing[0].startsWith("identifiant fiscal") && invalid.length === 0;
    return refusal(
      onlyTaxIdMissing ? "seller_tax_id_missing" : "seller_identity_incomplete",
      missing,
      invalid,
    );
  }

  if (profile.vatOnDebits === null) {
    return refusal("vat_on_debits_undeclared", ["vatOnDebits"], []);
  }

  return { ok: true, value: profile };
}

/**
 * VENDEUR DE TEST — miroir exact de la sémantique de la migration 0022 (bloc 8).
 *
 * KelyOS n'est pas immatriculé : on ne peut pas facturer « au nom de personne ». Cette identité
 * est donc SEMÉE en base, marquée `isTestData`, et ses valeurs sont **structurellement
 * impossibles** à confondre avec une entreprise réelle :
 *   * code postal `00000` (hors plage réelle 01000-95999) ;
 *   * SIREN `000000000` : valide au Luhn (donc accepté par le contrôle de forme) mais attribué
 *     à personne — c'est exactement ce qui prouve qu'un contrôle de forme n'est pas un annuaire ;
 *   * TVA `FR12000000000` : la clé `12` est CELLE que calcule la règle française pour ce SIREN
 *     (`(12 + 3 × 0) mod 97 = 12`). Un numéro de test qui échouerait la clé rendrait le vendeur
 *     de test inutilisable : il ne pourrait pas servir de preuve ;
 *   * AUCUN IBAN : un IBAN de test n'aurait aucune raison d'être valide, et un IBAN invalide
 *     bloquerait l'enregistrement du profil. Rien n'impose un IBAN sur la facture ;
 *   * e-mail en `.test`, domaine réservé (RFC 2606) qui ne peut pas recevoir de courrier.
 */
export function testSellerProfile(): CompanyProfileFields {
  return {
    legalName: "KELYOS (vendeur de test)",
    legalForm: "SASU (test)",
    addressLine1: "1 rue du Vendeur de Test",
    addressLine2: null,
    postalCode: "00000",
    city: "VILLE DE TEST",
    countryCode: "FR",
    siren: "000000000",
    siret: "00000000000000",
    vatNumber: "FR12000000000",
    rcs: "RCS 00000 TEST",
    capitalCents: 100_000,
    capitalCurrency: "EUR",
    iban: null,
    bic: null,
    vatOnDebits: false,
    locale: "fr-FR",
    email: "facturation@kelyos.test",
    phone: "+33000000000",
    website: "https://kelyos.test",
    isTestData: true,
  };
}

/** Le vendeur de test satisfait-il l'émission ? (Il le doit, sinon la preuve live est bloquée.) */
export function testSellerIsEmissionReady(): Guarded<CompanyProfileFields> {
  return validateCompanyProfile(testSellerProfile());
}

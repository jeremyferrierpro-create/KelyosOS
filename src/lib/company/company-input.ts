/**
 * Feature 027 — contrats d'entrée de l'identité du vendeur (module PUR, sans I/O).
 *
 * Règle reprise du CRM (016) : ce fichier décrit ce qu'un client a le DROIT de proposer, et
 * ne contient AUCUNE notion de tenant. Le tenant vient de la session résolue, le dépôt l'impose
 * comme premier argument — un `tenantId` envoyé dans le corps serait ignoré par construction.
 *
 * TROIS CHOIX DE CONCEPTION QUI SE DÉFENDENT SEULS :
 *
 *   1. **`null` et absent ne sont pas la même chose.** Une clé absente du corps = « je n'y
 *      touche pas » ; `"iban": null` = « je efface ». Un profil légal se remplit dans la durée :
 *      sans cette distinction, sauvegarder la raison sociale effacerait le capital. C'est la
 *      raison pour laquelle les champs sont `.nullish().optional()` et que le dépôt écrit
 *      UNIQUEMENT les clés réellement présentes (voir `patchKeys`).
 *
 *   2. **La casse et les espaces ne sont pas des données, MAIS UNIQUEMENT pour les CODES.**
 *      `fr` devient `FR`, `FR 12 34…` devient `FR1234…` : pays ISO, TVA, IBAN, BIC et devise sont
 *      des identifiants dont la casse n'a pas de sens. La dénomination, l'adresse et la VILLE ne
 *      sont PAS capitonnées : « Paris » devenu « PARIS » serait une perte de la saisie de
 *      l'humain, sans aucune règle pour la justifier. La base, elle, impose `^[A-Z]{2}$` au pays
 *      et des chiffres au SIREN — normaliser à l'entrée évite un `CHECK` refusé sans explication.
 *
 *   3. **`isTestData` n'est PAS inscriptible depuis le client.** Le drapeau « données de test »
 *      est ce qui empêche une facture de test de passer pour réelle auprès d'une plateforme
 *      agréée. Si un PATCH pouvait le remettre à `false`, n'importe quel compte pourrait
 *      blanchir une identité fabriquée — la garde deviendrait une formalité. Il est écrit par la
 *      migration 0022 et par le noyau, jamais par un formulaire.
 */
import { z } from "zod";

/** Bornes = longueurs réelles des colonnes `kernel_tenants` (migration 0022). */
export const LEGAL_NAME_MAX = 200;
export const LEGAL_FORM_MAX = 80;
export const ADDRESS_MAX = 200;
export const POSTAL_CODE_MAX = 20;
export const CITY_MAX = 120;
export const VAT_NUMBER_MAX = 20;
export const RCS_MAX = 120;
export const IBAN_MAX = 34;
export const BIC_MAX = 11;
export const LOCALE_MAX = 10;
export const EMAIL_MAX = 200;
export const PHONE_MAX = 40;
export const WEBSITE_MAX = 200;

/** Le capital est un entier de centimes ; la borne haute est celle d'un `bigint` raisonnable. */
export const MAX_CAPITAL_CENTS = 1_000_000_000_000;

const Text = (max: number, label: string) =>
  z.string().max(max, `${label} : ${max} caractères au maximum.`).nullish();

const CodeField = z
  .string()
  .max(2, "Code pays : 2 caractères.")
  .nullish();

const Digits = (length: number, label: string) =>
  z
    .string()
    .max(length + 6, `${label} trop long.`)
    .nullish();

export const CompanyPatchSchema = z
  .object({
    legalName: Text(LEGAL_NAME_MAX, "Dénomination"),
    legalForm: Text(LEGAL_FORM_MAX, "Forme juridique"),
    addressLine1: Text(ADDRESS_MAX, "Adresse"),
    addressLine2: Text(ADDRESS_MAX, "Complément d'adresse"),
    postalCode: Text(POSTAL_CODE_MAX, "Code postal"),
    city: Text(CITY_MAX, "Ville"),
    countryCode: CodeField,
    siren: Digits(9, "SIREN"),
    siret: Digits(14, "SIRET"),
    vatNumber: Text(VAT_NUMBER_MAX, "Numéro de TVA"),
    rcs: Text(RCS_MAX, "RCS"),
    capitalCents: z
      .number()
      .int("Le capital doit être un entier de centimes.")
      .min(0, "Le capital ne peut pas être négatif.")
      .max(MAX_CAPITAL_CENTS, "Capital au-delà de la borne autorisée.")
      .nullish(),
    capitalCurrency: z.string().max(3, "Devise du capital : code ISO à 3 lettres.").nullish(),
    iban: Text(IBAN_MAX, "IBAN"),
    bic: Text(BIC_MAX, "BIC"),
    // `null` = « je ne sais pas encore » ; `false` = « je déclare ne pas l'appliquer ». Les deux
    // ne sont pas la même information, et l'émission refuse le premier, jamais le second.
    vatOnDebits: z.boolean().nullish(),
    locale: Text(LOCALE_MAX, "Langue"),
    email: Text(EMAIL_MAX, "E-mail"),
    phone: Text(PHONE_MAX, "Téléphone"),
    website: Text(WEBSITE_MAX, "Site web"),
  })
  // `.strict()` et non pas « on ignore le reste » : un client qui enverrait `isTestData` ou
  // `tenantId` doit entendre que la clé n'existe pas ici, plutôt que croire sa requête appliquée.
  .strict();

export type CompanyPatchInput = z.infer<typeof CompanyPatchSchema>;

/** Ce que l'écran de pré-remplissage a le droit de demander : un numéro, rien d'autre. */
export const CompanyLookupRequestSchema = z
  .object({
    q: z
      .string()
      .trim()
      .min(1, "Saisis un SIREN (9 chiffres) ou un SIRET (14 chiffres).")
      .max(64, "Numéro trop long."),
  })
  .strict();

/**
 * Chaîne vide = pas de valeur (`null`) ; `undefined` = champ non soumis ; `null` soumis reste
 * `null`. Les trois sont DES INFORMATIONS DIFFÉRENTES et aucun de ces cas ne doit être fondu
 * dans un autre : une zone de formulaire vidée est un effacement volontaire d'une mention légale.
 */
function toNullish(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Retire espaces, points et tirets — les usages d'écriture d'un numéro, pas des données. */
function digitsOnly(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const compact = raw.replace(/[\s.\-]/g, "");
  return compact.length === 0 ? null : compact;
}

function upper(raw: string | null | undefined): string | null | undefined {
  return typeof raw === "string" ? raw.toUpperCase() : raw;
}

/** Les clés que le client a RÉELLEMENT soumises : c'est la liste de ce qui sera écrit. */
export function patchKeys(patch: Record<string, unknown>): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined);
}

/**
 * Applique les normalisations de forme (casse, espaces) SANS toucher à la distinction
 * absent / `null`. Une valeur non soumise ressort `undefined`, une zone vide ressort `null`.
 */
export function normalizePatch(patch: CompanyPatchInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    if ((patch as Record<string, unknown>)[key] !== undefined) out[key] = value;
  };

  set("legalName", toNullish(patch.legalName));
  set("legalForm", toNullish(patch.legalForm));
  set("addressLine1", toNullish(patch.addressLine1));
  set("addressLine2", toNullish(patch.addressLine2));
  set("postalCode", toNullish(patch.postalCode));
  set("city", toNullish(patch.city));
  set("countryCode", upper(toNullish(patch.countryCode)));
  set("siren", digitsOnly(patch.siren));
  set("siret", digitsOnly(patch.siret));
  set("vatNumber", upper(digitsOnly(patch.vatNumber)));
  set("rcs", toNullish(patch.rcs));
  set("capitalCents", patch.capitalCents);
  set("capitalCurrency", upper(toNullish(patch.capitalCurrency)));
  set("iban", upper(digitsOnly(patch.iban)));
  set("bic", upper(digitsOnly(patch.bic)));
  set("vatOnDebits", patch.vatOnDebits);
  set("locale", toNullish(patch.locale));
  set("email", toNullish(patch.email));
  set("phone", toNullish(patch.phone));
  set("website", toNullish(patch.website));

  return out;
}

/**
 * Feature 027 — le **pack de règles** d'un pays (module PUR, sans I/O).
 *
 * Un pack, c'est la réponse à « de quelles règles ce pays dispose-t-il ? » : devise, langue,
 * régime de facturation électronique, formats admis, motif de numérotation, type de document par
 * défaut, et surtout un **état** (`complete` / `partial` / `absent`) et une **source**.
 *
 * La règle que ce module garde : **aucun repli**. Avant 0027, `tax_bps IN (0, 550, 1000, 2000)`
 * et `DEFAULT_TAX_BPS = 2000` dans le code faisaient de la France le pays par défaut du produit.
 * Un vendeur belge émettait donc des factures françaises. Ici, un pays sans pack ne produit pas
 * un document approximatif : il produit `country_pack_missing:DE`, et l'émission s'arrête là.
 * C'est FR-005, et c'est la seule façon dont un produit **vraiment** européen peut être écrit.
 *
 * Le module ne lit rien : le dépôt passe les lignes de `ref_country_packs`. Il ne décide pas non
 * plus si le pays est dans l'UE (c'est `category.ts`) ni si sa devise se calcule en centimes
 * (c'est `currency.ts`) : un module, une question.
 */
import { refusal, type Guarded, fiscalRefusalMessage } from "./refusal";
import { parseNumberingPattern } from "./numbering";

export const PACK_STATUSES = ["complete", "partial", "absent"] as const;
export type PackStatus = (typeof PACK_STATUSES)[number];

/** Une ligne de `ref_country_packs`, telle que le dépôt la lit. */
export interface PackLike {
  countryCode: string;
  currency: string;
  locale: string;
  eInvoicingRegime: string;
  formats: readonly string[];
  /** `null` : la loi du pays n'impose aucun motif (la convention produit s'applique alors). */
  numberingPattern: string | null;
  defaultDocumentTypeCode: string;
  status: PackStatus;
  sourceUrl: string;
  verifiedOn: string;
}

/** Un code pays ISO 3166-1 alpha-2, tel que la base le contrôle (`^[A-Z]{2}$`). */
export function isCountryCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{2}$/.test(value);
}

/**
 * Le pays du vendeur (ou de l'acheteur, selon l'appelant) sélectionne le pack. Clé de voûte :
 * sans pays, rien ne peut être décidé — et le refus porte **le pays manquant**, pas un message
 * générique, parce que « de quel pays parle-t-on ? » est la première question que l'opérateur a à trancher.
 */
export function resolvePack(
  packs: readonly PackLike[],
  countryCode: string | null | undefined,
): Guarded<PackLike> {
  if (!isCountryCode(countryCode)) {
    return refusal("country_pack_missing", [], [`countryCode:${String(countryCode)}`]);
  }
  const pack = packs.find((p) => p.countryCode === countryCode);
  if (pack === undefined) {
    // Le pays est dans la liste des manques sous une forme lisible par l'écran :
    // `country_pack_missing` seul ne dirait pas DE QUEL pays il parle.
    return refusal("country_pack_missing", [`pays:${countryCode}`], []);
  }
  if (pack.status !== "complete") {
    return refusal("country_pack_incomplete", [`pays:${countryCode}:status=${pack.status}`], []);
  }
  return { ok: true, value: pack };
}

/**
 * Un pack se dit-il `complete` ? Le `status` est une DÉCLARATION ; cette fonction la vérifie.
 * Un pack marqué `complete` sans formats ou sans source est un mensonge en base, et l'émission
 * ne doit pas s'y fier. Les bornes reproduisent les `CHECK` de `0022` (mêmes raisons que
 * `tax.ts` : la base bloque, le module explique).
 */
export function validatePack(pack: PackLike): Guarded<PackLike> {
  const missing: string[] = [];
  const invalid: string[] = [];

  if (!isCountryCode(pack.countryCode)) invalid.push(`countryCode:${pack.countryCode}`);
  if (!/^[A-Z]{3}$/.test(pack.currency ?? "")) invalid.push(`currency:${String(pack.currency)}`);
  if ((pack.locale ?? "").trim().length < 2) missing.push("locale");
  if ((pack.eInvoicingRegime ?? "").trim().length === 0) missing.push("e_invoicing_regime");
  if (!Array.isArray(pack.formats) || pack.formats.length === 0) missing.push("formats");
  if (!/^https:\/\/.{17,}/.test(pack.sourceUrl ?? "")) {
    invalid.push(`source_url:${String(pack.sourceUrl)}`);
  }
  if (!/^\d{3}$/.test(pack.defaultDocumentTypeCode ?? "")) {
    invalid.push(`document_type_code:${String(pack.defaultDocumentTypeCode)}`);
  }
  if (pack.numberingPattern !== null && pack.numberingPattern.trim() !== "") {
    const parsed = parseNumberingPattern(pack.numberingPattern);
    if (!parsed.ok) invalid.push(...parsed.invalid);
  }

  if (missing.length > 0 || invalid.length > 0) {
    return refusal("country_pack_incomplete", missing, invalid);
  }
  return { ok: true, value: pack };
}

/**
 * Le motif de numérotation du pack, ou son absence. Un seul accès à cette colonne, pour qu'un écran
 * ne se mette pas à réécrire `DE/FA` en dur — exactement le défaut que D12 renversée interdit.
 */
export function packNumberingPattern(pack: PackLike): string | null {
  return pack.numberingPattern === null || pack.numberingPattern.trim() === ""
    ? null
    : pack.numberingPattern;
}

/** Le refus d'un pays sans pack, prêt à afficher (l'écran ne reformule pas un code fiscal). */
export function missingPackMessage(countryCode: string): string {
  return fiscalRefusalMessage("country_pack_missing", [`pays:${countryCode}`]);
}

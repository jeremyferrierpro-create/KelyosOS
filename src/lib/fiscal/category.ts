/**
 * Feature 027 — la **catégorie EN 16931**, calculée et non recopiée (module PUR, sans I/O).
 *
 * C'est la décision **D16** du plan, et le point où un produit français échoue en Europe. La
 * catégorie de TVA (`S`, `Z`, `E`, `AE`, `K`, `G`, `O`, `L`, `M` — FR-006) n'est PAS une étiquette
 * qu'on pose à partir du taux : elle découle du **lieu de taxation**, lui-même déterminé par le
 * couple (pays du vendeur, pays de l'acheteur), la qualité fiscale de l'acheteur et la nature de
 * l'opération. Un même taux de 21 % est `S` en Belgique intérieure, `K` s'il s'agit d'une
 * livraison intracommunautaire exonérée, `O` s'il relève du guichet unique.
 *
 * Quatre entrées, **aucun montant** : c'est ce qui rend un vendeur belge et un client allemand
 * représentables sans qu'aucune ligne de code ne contienne « FR » ni « 20 % » (SC-009).
 *
 * CE QUE LE MODULE NE MODÉLISE PAS, et le dit :
 *   - les **territoires exclus du territoire TVA** (Canaries, Ceuta/Melilla, Livigno, Åland, les
 *     DROM français hors TVA…) : `L` et `M` sont dans la liste EN 16931 mais ne sortent jamais
 *     d'ici, faute d'une donnée par territoire. Une opération qui les concernerait tombe dans le
 *     refus nommé, pas dans une catégorie « probable » ;
 *   - l'**import/export au sens douanier** (procédure, Incoterms) : `G` ici signifie « hors champ
 *     de la TVA », ce qui couvre l'export hors UE ;
 *   - la **TVA sur les débits** : c'est une date d'exigibilité du vendeur, pas une catégorie.
 */
import { refusal, type Guarded } from "./refusal";
import { isCountryCode } from "./pack";

/** Les catégories que la norme autorise sur une ligne (FR-006). */
export const EN16931_VAT_CATEGORIES = [
  "S", // taux standard
  "Z", // taux zéro
  "E", // exonérée
  "AE", // autoliquidation (reverse charge)
  "K", // livraison intracommunautaire exonérée
  "G", // non soumise (hors champ)
  "O", // guichet unique (OSS)
  "L", // IGIC Canaries — jamais produite par ce module
  "M", // IPSI Ceuta/Melilla — jamais produite par ce module
] as const;

export type VatCategory = (typeof EN16931_VAT_CATEGORIES)[number];

/** Qualité fiscale de l'acheteur. `unknown` = non qualifié, et cela se refuse. */
export const BUYER_VAT_STATUSES = ["taxable", "nonTaxable", "exempt", "unknown"] as const;
export type BuyerVatStatus = (typeof BUYER_VAT_STATUSES)[number];

/** Nature de l'opération (mention obligatoire de la réforme française, FR-007). */
export const OPERATION_NATURES = ["goods", "services", "mixed"] as const;
export type OperationNature = (typeof OPERATION_NATURES)[number];

/**
 * Les 27 États membres, codes ISO 3166-1 alpha-2. SOURCE : page « EU countries » de
 * `https://european-union.europa.eu/principles-countries-history/eu-countries_en`, **27** entrées
 * comptées sur la page le 30/10/2026 (adhésions : 1958 BE DE FR IT LU NL ; 1973 DK IE ; 1981 EL ;
 * 1986 ES PT ; 1995 AT FI SE ; 2004 CY CZ EE HU LT LV MT PL SI SK ; 2007 BG RO ; 2013 HR).
 *
 * Ce n'est pas un réglage : la liste des membres détermine si une opération est intracommunautaire
 * (`K`, `AE`, `O`) ou export (`G`). Le Brexit est précisément le cas où une liste obsolète produit
 * une facture fausse — un client britannique (`GB`) ne relève plus de `K`. L'invariant « 27 membres
 * distincts » est donc testé, pas supposé.
 */
export const EU_MEMBER_STATES = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "EL", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
] as const;

const EU_SET = new Set<string>(EU_MEMBER_STATES);

export function isEuMember(countryCode: string): boolean {
  return EU_SET.has(countryCode);
}

export interface CategoryInput {
  sellerCountry: string;
  buyerCountry: string;
  buyerVatStatus: BuyerVatStatus;
  nature: OperationNature;
}

/**
 * La règle, en table et non en phrases : chaque couple (frontière, qualité, nature) donne UNE
 * catégorie, ou un refus nommé. `null` = l'entrée ne se décide pas ici.
 */
function decide(input: CategoryInput): VatCategory | null {
  const { sellerCountry, buyerCountry, buyerVatStatus, nature } = input;

  // Une opération exonérée l'est quel que soit le lieu de taxation.
  if (buyerVatStatus === "exempt") return "E";

  const domestic = sellerCountry === buyerCountry;
  if (domestic) return "S";

  // Transfrontalier : le statut fiscal de l'acheteur décide du régime.
  if (buyerVatStatus === "unknown") return null; // refusé plus bas, avec le motif

  if (!isEuMember(sellerCountry) || !isEuMember(buyerCountry)) return "G";

  if (nature === "mixed") return null; // refusé : la catégorie est PAR LIGNE

  if (buyerVatStatus === "taxable") {
    return nature === "goods" ? "K" : "AE";
  }
  // Acheteur non assujetti de l'UE, autre pays : guichet unique, pas d'autoliquidation.
  return "O";
}

/**
 * Calcule la catégorie. Trois refus possibles, chacun réparable différemment :
 *   - pays manquant ou mal formé → `country_pack_missing` (le pays est la clé de voûte, FR-017) ;
 *   - acheteur non qualifié en transfrontalier → `buyer_tax_id_missing` : réclamer l'exonération
 *     intracommunautaire sans le numéro de TVA du client est exactement ce que la loi interdit ;
 *   - nature mixte → `tax_category_unsupported` : un document mixte porte plusieurs catégories,
 *     et aucune ne se décide au niveau du document entier.
 */
export function resolveTaxCategory(input: CategoryInput): Guarded<VatCategory> {
  if (!isCountryCode(input.sellerCountry)) {
    return refusal("country_pack_missing", [], [`sellerCountry:${String(input.sellerCountry)}`]);
  }
  if (!isCountryCode(input.buyerCountry)) {
    return refusal("country_pack_missing", [], [`buyerCountry:${String(input.buyerCountry)}`]);
  }
  if (!(OPERATION_NATURES as readonly string[]).includes(input.nature)) {
    return refusal("operation_nature_missing", [], [`nature:${String(input.nature)}`]);
  }

  const crossBorder = input.sellerCountry !== input.buyerCountry;
  if (crossBorder && input.buyerVatStatus === "unknown") {
    return refusal("buyer_tax_id_missing", ["buyerVatNumber"], []);
  }
  if (crossBorder && input.nature === "mixed") {
    return refusal("tax_category_unsupported", [], [
      "nature:mixed:la_catégorie_se_décide_par_ligne",
    ]);
  }

  const category = decide(input);
  if (category === null) {
    return refusal("tax_category_unsupported", [], [
      `${input.sellerCountry}→${input.buyerCountry}/${input.nature}/${input.buyerVatStatus}`,
    ]);
  }
  return { ok: true, value: category };
}

/** Libellé français, pour que l'écran n'invente pas sa propre traduction d'une norme. */
export const VAT_CATEGORY_LABELS: Record<VatCategory, string> = {
  S: "TVA au taux normal",
  Z: "TVA au taux zéro",
  E: "Exonérée de TVA",
  AE: "Autoliquidation (reverse charge)",
  K: "Livraison intracommunautaire exonérée",
  G: "Hors champ de la TVA",
  O: "Guichet unique (OSS)",
  L: "IGIC (Canaries) — non produit par ce module",
  M: "IPSI (Ceuta/Melilla) — non produit par ce module",
};

export function vatCategoryLabel(category: VatCategory): string {
  return VAT_CATEGORY_LABELS[category];
}

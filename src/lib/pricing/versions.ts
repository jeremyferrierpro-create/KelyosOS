/**
 * specs/043 (P067 / C-122, moteur `#29`) T015 — famille 5 de FR-004 : les **versions de prix**.
 *
 * Module **PUR** (FR-003) : il juge des formes et une suite de numéros, il ne lit rien.
 *
 * TROIS RÈGLES, TROIS Refus NOMMÉS — chacune correspond à une ligne écrite dans la migration :
 *
 * 1. **Le numéro se poursuit, il ne se remplace pas.** `number >= 1`
 *    (`erp_price_versions_number_chk`) et les deux index partiels
 *    (`erp_price_versions_deal_number_unique`, `erp_price_versions_document_number_unique`) disent
 *    qu'une version s'ajoute à une historique. Un trou laissé par un brouillon retiré ne se
 *    **rebouche pas** : le numéro est une trace, pas une place à remplir. Reprendre le numéro d'une
 *    version retirée, c'est faire dire à deux lignes de l'écran qu'elles sont la même.
 * 2. **Une cible, pas deux.** `deal_id` et `document_id` sont tous deux nullables en base (une
 *    version naît avant d'être rattachée), mais les remplir **ensemble** donnerait deux historiques
 *    de numérotation pour une même copie gelée. La base ne peut pas le dire — c'est donc au moteur
 *    de le refuser (D-7 : le refus vit là où il est **lisible**, pas là où il est possible).
 * 3. **`issued` est gelée** (invariant 6). La liste fermée `('draft','issued')` est la frontière
 *    entre chiffrer et facturer : au-delà, plus aucun calcul ne réécrit le montant, parce qu'un devis
 *    envoyé n'est plus une hypothèse.
 */

import { PRICE_VERSION_STATUSES, PricingError, type PriceVersionStatus } from "./refs";
import { DB_INTEGER_MAX } from "./money";

/** `erp_price_versions_currency_chk` : la base attend trois **grandes** lettres, pas un label humain. */
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

/** `EUR`, `XAF` — la monnaie est une **donnée apportée** (D-6), jamais une chaîne à traduire. */
export function assertCurrencyCode(v: unknown): string {
  if (typeof v !== "string" || !CURRENCY_PATTERN.test(v)) {
    throw new PricingError("PRICING_INPUT_INVALID", "une monnaie est un code ISO de trois majuscules", {
      champ: "currency",
      recu: typeof v === "string" ? v : String(v),
      contrainte: "erp_price_versions_currency_chk",
    });
  }
  return v;
}

/**
 * Le numéro de la **prochaine** version, à partir de ceux déjà pris pour la même cible.
 * `max + 1` — donc un trou ne se rebouche jamais, et la liste n'a pas besoin d'être triée.
 */
export function nextVersionNumber(dejaPris: readonly number[]): number {
  let max = 0;
  for (const n of dejaPris) {
    if (!Number.isInteger(n) || n < 1 || n > DB_INTEGER_MAX) {
      throw new PricingError("PRICING_INPUT_INVALID", "un numéro de version est un entier `>= 1`", {
        champ: "number",
        recu: String(n),
        contrainte: "erp_price_versions_number_chk",
      });
    }
    if (n > max) max = n;
  }
  if (max >= DB_INTEGER_MAX) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", "le numéro de version suivant dépasserait la colonne `integer`", {
      champ: "number",
      recu: max,
      borne: DB_INTEGER_MAX,
    });
  }
  return max + 1;
}

/** La cible d'une version : une affaire, un document, aucune — jamais les deux. */
export type VersionTarget = { dealId?: string | null; documentId?: string | null };

export function assertTarget(target: VersionTarget): { ok: true } {
  const deal = target.dealId ?? null;
  const document = target.documentId ?? null;
  if (deal !== null && document !== null) {
    throw new PricingError(
      "PRICE_VERSION_TARGET_AMBIGUOUS",
      "une version ne peut pas avoir deux parents : deux historiques de numérotation pour une même copie",
      { champ: "deal_id + document_id", deal_id: deal, document_id: document },
    );
  }
  return { ok: true };
}

/** Une version `issued` n'est plus réécrivable ; un statut hors liste fermée n'existe pas. */
export function assertEditable(version: { status: string }): { ok: true } {
  if (!(PRICE_VERSION_STATUSES as readonly string[]).includes(version.status)) {
    throw new PricingError("PRICING_INPUT_INVALID", "un statut de version hors liste fermée", {
      champ: "status",
      recu: version.status,
      attendus: PRICE_VERSION_STATUSES.join(", "),
      contrainte: "erp_price_versions_status_chk",
    });
  }
  if ((version.status as PriceVersionStatus) === "issued") {
    throw new PricingError(
      "PRICE_VERSION_ISSUED",
      "une version émise est une copie gelée : le montant d'un devis envoyé ne se réécrit pas",
      { champ: "status", recu: "issued", colonne: "erp_price_versions.status" },
    );
  }
  return { ok: true };
}

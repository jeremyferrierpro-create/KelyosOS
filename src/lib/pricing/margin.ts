/**
 * specs/043 (P067 / C-122, moteur `#29`) T011 — la **marge**, dans les deux sens (FR-004, famille 4).
 *
 * Module **PUR** (FR-003). Deux décisions de forme, écrites parce qu'elles changent un nombre :
 *
 * 1. **La marge est sur le prix de vente**, en points de base : `m = (prix − coût) × 10 000 / prix`.
 *    C'est la convention mesurée du dépôt — les pourcentages y sont partout des entiers `*_bps`
 *    (57 occurrences relevées dans `drizzle/`, TVA écrite `tax_bps IN (0, 550, 1000, 2000)`).
 *    Une marge « sur coût » donnerait **un autre chiffre pour le même devis** ; deux définitions de
 *    la marge, comme deux règles d'arrondi, c'est un moteur invisible (D-1).
 * 2. **Le sens de l'arrondi est choisi, pas subi.** Le prix issu d'une cible se **plafonne**
 *    (`FLOOR((N + D − 1) / D)` : on ne facture jamais moins que la cible demandée) ; la marge
 *    constatée sur un prix se **planchonne** (on ne revendique jamais un point de marge qui n'est
 *    pas dans le prix). Les deux vont dans le même sens : **l'atelier ne se ment pas à soi-même**.
 *
 * La borne `10 000 bps` n'est pas une préférence morale : `margin_bps` est écrit
 * `BETWEEN 0 AND 9999` en base (`erp_service_families_margin_chk`, `erp_price_versions_margin_chk`),
 * et `margin_bps` est **nullable**. Donc : une cible de 10 000 est **refusée**, un coût de 0 (qui
 * tombe exactement sur 10 000) est **refusé**, et une vente à perte rend `null` — pas un `0` qui
 * prétendrait que prix = coût, pas un négatif que la base refuserait à l'écriture.
 */

import { BPS_FULL, MARGIN_BPS_REFUSED, PricingError } from "./refs";
import { DB_INTEGER_MAX, ceilDiv, floorDiv } from "./money";

function assertCentime(valeur: number, champ: string): void {
  if (!Number.isInteger(valeur) || valeur < 0 || valeur > DB_INTEGER_MAX) {
    throw new PricingError("PRICING_INPUT_INVALID", `${champ} doit être un entier de centimes borné`, {
      champ,
      recu: String(valeur),
      borne: `0…${DB_INTEGER_MAX}`,
    });
  }
}

/**
 * Prix de vente qui **rend au moins** la marge cible, en centimes.
 * `prix = coût × 10 000 / (10 000 − marge)` plafonné à l'entier supérieur.
 */
export function priceFromTargetMargin(costCents: number, targetMarginBps: number): number {
  assertCentime(costCents, "cost_cents");
  if (!Number.isInteger(targetMarginBps) || targetMarginBps < 0 || targetMarginBps >= MARGIN_BPS_REFUSED) {
    throw new PricingError(
      "MARGIN_FULL_REFUSED",
      `une marge cible hors 0…9 999 bps n'a pas de prix : à 10 000 bps, le coût disparaît de la division`,
      { champ: "target_margin_bps", recu: String(targetMarginBps), borne: `0…${BPS_FULL - 1}` },
    );
  }
  const denominateur = BPS_FULL - targetMarginBps;
  // `coût ≤ 2 147 483 647` et `× 10 000` restent exactement représentables (< 2⁵³) : l'arithmétique
  // entière en BigInt est faite par `ceilDiv`, pas par une division flottante.
  return ceilDiv(costCents * BPS_FULL, denominateur);
}

/**
 * Marge réellement portée par un prix, en bps — ou `null` si le prix ne permet pas d'en écrire une
 * (vente à perte : la colonne est bornée à `≥ 0`, et `null` est sa forme mesurée).
 */
export function marginBpsFromPrice(priceCents: number, costCents: number): number | null {
  assertCentime(priceCents, "price_cents");
  assertCentime(costCents, "cost_cents");
  if (priceCents === 0) {
    throw new PricingError("MARGIN_FULL_REFUSED", "un prix à 0 divise par zéro : la marge n'existe pas", {
      champ: "price_cents",
      recu: 0,
    });
  }
  if (costCents === 0) {
    // (prix − 0) × 10 000 / prix = 10 000 exactement, hors borne : c'est le refus annoncé, pas un cas
    // limite à arrondir à 9 999 pour faire plaisir à l'écran.
    throw new PricingError("MARGIN_FULL_REFUSED", "un coût à 0 rendrait une marge de 10 000 bps", {
      champ: "cost_cents",
      recu: 0,
      calcul: "10000",
      borne: `0…${BPS_FULL - 1}`,
    });
  }
  if (priceCents < costCents) return null;
  return floorDiv((priceCents - costCents) * BPS_FULL, priceCents);
}

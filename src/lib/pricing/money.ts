/**
 * specs/043 (P067 / C-122, moteur `#29`) T009 — **l'unique** endroit du dépôt qui arrondit de
 * l'argent (décision **D-1**).
 *
 * Module **PUR** (FR-003). La règle n'est pas une invention de ce fichier : elle est **mesurée**
 * deux fois en base.
 *  - `drizzle/0025_en16931_full.sql` → `erp_document_lines_rounding_chk` :
 *    `"line_total_cents" = FLOOR(("quantity_hundredths"::bigint * "unit_price_cents" + 50) / 100)::integer`
 *  - `drizzle/0031_pricing_engine.sql` → `erp_price_version_lines_rounding_chk` : **la même**
 *    expression, recopiée à l'octet près (vérifié par `refs.test.ts` côté colonnes, et par le
 *    grep ci-dessous côté texte).
 *
 * Deux règles d'arrondi dans un dépôt, c'est un second moteur que personne ne regarde tourner : le
 * total affiché à l'écran cesserait d'être le total que la base accepte. D'où un seul appel,
 * `lineTotalCents`, utilisé par les treize familles.
 *
 * Le `::bigint` de la règle SQL n'est pas un ornement : il évite un débordement par multiplication
 * intermédiaire. En TypeScript, la même protection s'appelle `BigInt` **et** une borne de sortie —
 * la colonne cible est un `integer` (pas `bigint` : mesuré, 10 colonnes `*_cents` sont `integer`),
 * donc un produit dont le total franchit 2 147 483 647 est **refusé**, jamais approximé.
 */

import { PricingError } from "./refs";

// Les BigInt s'écrivent `BigInt(100)`, jamais `100n` : `tsconfig.json` vise **ES2017**, où un littéral
// BigInt est une erreur de compilation (TS2737, mesuré au premier `tsc` de cette unité). La
// parité avec la règle SQL (`::bigint`) est gardée par l'arithmétique entière, pas par la syntaxe.

/** L'expression exacte écrite dans la base, conservée ici pour que la garde puisse la **citer**. */
export const ROUNDING_RULE_SQL =
  'FLOOR(("quantity_hundredths"::bigint * "unit_price_cents" + 50) / 100)::integer';

/** Borne supérieure de la colonne `integer` de Postgres — mesurée, pas supposée. */
export const DB_INTEGER_MAX = 2_147_483_647;
export const DB_INTEGER_MIN = -2_147_483_648;

/** Une quantité, un taux, un total : entrées et sorties de la colonne `integer`. */
function assertEntierDeColonne(valeur: number, nom: string): void {
  if (!Number.isInteger(valeur) || valeur < DB_INTEGER_MIN || valeur > DB_INTEGER_MAX || !Number.isFinite(valeur)) {
    throw new PricingError("PRICING_INPUT_INVALID", `${nom} doit être un entier de colonne \`integer\``, {
      champ: nom,
      recu: String(valeur),
      borne: `0…${DB_INTEGER_MAX}`,
    });
  }
}

/**
 * **Le primitive d'arrondi du dépôt.** `FLOOR((2N + D) / (2D))` = la demi-supériorité entière, la
 * même que `FLOOR((q·p + 50) / 100)` pour `D = 100`. Un seul primitive, plusieurs emplois : le total
 * d'une ligne (`D = 100`), une part en bps (`D = 10 000`), une conversion minutes → centièmes
 * (`D = 2 × 60` pour une heure). **Réservé aux numerators ≥ 0** : les colonnes monétaires de ce
 * dépôt sont bornées `>= 0` en base, et la BigInt de Postgres divise en tronquant vers zéro.
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= BigInt(0)) {
    throw new PricingError("PRICING_INPUT_INVALID", "roundHalfUp exige un dénominateur strictement positif", {
      denominateur: denominator.toString(),
    });
  }
  if (numerator < BigInt(0)) {
    throw new PricingError("PRICING_INPUT_INVALID", "roundHalfUp n'arrondit pas un négatif : la base n'en stocke pas", {
      numerateur: numerator.toString(),
    });
  }
  return (BigInt(2) * numerator + denominator) / (BigInt(2) * denominator);
}

/**
 * `FLOOR((q × p + 50) / 100)` en arithmétique **entière exacte**.
 *
 * @param quantityHundredths centièmes d'unité (150 = 1,50 jour) — doit être `> 0`, comme le
 *        `CHECK` mesuré `erp_document_lines_quantity_chk` / `erp_price_version_lines_quantity_chk`.
 * @param unitCents centimes par **unité entière** (85 000 = 850 €/jour) — `>= 0`, comme
 *        `erp_document_lines_price_chk` / `erp_rate_cards_rate_chk`.
 */
export function lineTotalCents(quantityHundredths: number, unitCents: number): number {
  assertEntierDeColonne(quantityHundredths, "quantity_hundredths");
  assertEntierDeColonne(unitCents, "unit_price_cents");
  if (quantityHundredths <= 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "une ligne chiffrée a une quantité strictement positive", {
      champ: "quantity_hundredths",
      recu: quantityHundredths,
      contrainte: "erp_price_version_lines_quantity_chk",
    });
  }
  if (unitCents < 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "un taux ou un prix unitaire ne peut pas être négatif", {
      champ: "unit_price_cents",
      recu: unitCents,
      contrainte: "erp_rate_cards_rate_chk",
    });
  }

  const total = roundHalfUp(BigInt(quantityHundredths) * BigInt(unitCents), BigInt(100));
  if (total > BigInt(DB_INTEGER_MAX)) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", "le total dépasserait la colonne `integer` de la base", {
      quantity_hundredths: quantityHundredths,
      unit_price_cents: unitCents,
      rendu_par_la_regle: total.toString(),
      borne: DB_INTEGER_MAX,
    });
  }
  return Number(total);
}

/** Une addition de lignes, bornée comme la colonne qui la reçoit (`subtotal_cents`, `total_cents`). */
export function sumCents(montants: readonly number[], nom = "total_cents"): number {
  let cumul = BigInt(0);
  for (const m of montants) {
    assertEntierDeColonne(m, "centimes");
    cumul += BigInt(m);
    if (cumul > BigInt(DB_INTEGER_MAX)) {
      throw new PricingError("PRICING_TOTAL_OVERFLOW", `${nom} dépasserait la colonne \`integer\``, {
        borne: DB_INTEGER_MAX,
      });
    }
  }
  return Number(cumul);
}

/**
 * Un pourcentage en points de base appliqué à un montant, en **entier** :
 * `FLOOR((montant × bps + 5 000) / 10 000)` — la demi-supériorité transposée à l'échelle des bps,
 * pas une deuxième règle (D-1). C'est ainsi que la TVA est née dans `0024` (`tax_bps`).
 */
export function bpsOfCents(montantCents: number, bps: number, nom = "part_bps", maxBps = 10_000): number {
  assertEntierDeColonne(montantCents, "montant_cents");
  if (!Number.isInteger(bps) || bps < 0 || bps > maxBps) {
    throw new PricingError("PRICING_INPUT_INVALID", "un pourcentage est un entier de 0 à la borne de l'emploi", {
      champ: "bps",
      recu: String(bps),
      borne: `0…${maxBps}`,
      emploi: nom,
    });
  }
  const v = roundHalfUp(BigInt(montantCents) * BigInt(bps), BigInt(10000));
  if (v > BigInt(DB_INTEGER_MAX)) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", `une part en bps dépasserait la colonne \`integer\``, {
      champ: nom,
      borne: DB_INTEGER_MAX,
    });
  }
  return Number(v);
}

/**
 * Une division **arrondie par la même règle** (demi-supériorité entière), pour les conversions
 * d'unité qui ne sont pas de l'argent : minutes → centièmes d'heure, jours → centièmes d'année.
 * Ce n'est pas une seconde règle d'arrondi (D-1) : c'est `roundHalfUp`, le même primitive.
 */
export function halfUpDivide(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new PricingError("PRICING_INPUT_INVALID", "halfUpDivide exige deux entiers", {
      numerateur: String(numerator),
      denominateur: String(denominator),
    });
  }
  const q = roundHalfUp(BigInt(numerator), BigInt(denominator));
  if (q > BigInt(DB_INTEGER_MAX)) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", "le quotient dépasserait la colonne `integer`", {
      numerateur: numerator,
      denominateur: denominator,
    });
  }
  return Number(q);
}

/** Le plus grand plafond entier d'une division exacte — utilisé par `margin.ts` (jamais à la baisse). */
export function ceilDiv(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator <= 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "ceilDiv exige des entiers, diviseur strictement positif", {
      numerateur: String(numerator),
      denominateur: String(denominator),
    });
  }
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  const q = (n + d - BigInt(1)) / d;
  if (q > BigInt(DB_INTEGER_MAX)) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", "le quotient dépasserait la colonne `integer`", {
      numerateur: numerator,
      denominateur: denominator,
    });
  }
  return Number(q);
}

/** Le plancher entier d'une division — côté marge réalisée (ne jamais la sur-valoriser). */
export function floorDiv(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator <= 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "floorDiv exige des entiers, diviseur strictement positif", {
      numerateur: String(numerator),
      denominateur: String(denominator),
    });
  }
  return Number(BigInt(numerator) / BigInt(denominator));
}

/**
 * specs/043 (P067 / C-122, moteur `#29`) T016 — l'**assemblage** : lignes → totaux → trace → empreinte.
 *
 * Module **PUR** (FR-003). Le hash arrive **par injection** : ce fichier ne demande aucun module
 * `node:`, n'appelle ni disque ni réseau ; c'est le serveur (`/api/erp/services/estimate`, T021) qui
 * apporte `createHash`. Patron déjà validé des modules purs du dépôt (résolveur injecté,
 * `src/lib/settings/write-keys.ts`), et vérifié fichier par fichier par `absence-io.test.ts`.
 *
 * CE QUE CE MODULE ENGAGE — les trois exigences de FR-003, mesurables :
 *  1. **déterminisme** : aucune horloge, aucun aléa, aucun ordre de collection non maîtrisé. La même
 *     entrée rend la même sortie, et l'ordre des **clés** de l'entrée ne change pas l'empreinte
 *     (d'où `canonicalJson`, qui trie) ;
 *  2. **trace re-calculable** : la prestation d'origine, **la carte avec sa `valid_from`** (D14 — un
 *     prix sans date de carte ne se rejoue pas), la version du moteur et la règle d'arrondi ;
 *  3. **l'empreinte est une vérification, pas une signature** : `erp_pricing_traces.digest` est
 *     `char(64) NOT NULL` avec `CHECK digest ~ '^[0-9a-f]{64}$'`. Un hash qui rend autre chose est
 *     **refusé nommément**, sinon la colonne refuserait à l'écriture et le devis serait perdu en base.
 *
 * Une ligne produite par une famille est **revérifiée** ici (`line_total_cents` = la règle, `rate_unit`
 * dans la liste fermée) : le moteur ne rend pas un total qu'il n'a pas contrôlé, et un appel à
 * `computePriceVersion` ne peut pas écrire une ligne que la base rejetterait avec `23514`.
 */

import { BPS_FULL, PricingError, RATE_UNITS, type PriceTrace, type PricingLine, type PricingTotals } from "./refs";
import { ROUNDING_RULE_SQL, bpsOfCents, lineTotalCents, sumCents } from "./money";
import { assertCurrencyCode } from "./versions";
import { marginBpsFromPrice } from "./margin";
import type { RateCardLike } from "./rate-card";

/** `erp_price_versions_engine_chk` borne `char_length` à 20 : cette constante est cette longueur-là. */
export const PRICE_ENGINE_VERSION = "pricing-1";

export type PriceVersionInput = {
  /** Lignes facturables (la version elle-même). */
  lines: readonly PricingLine[];
  /** Lignes de **coût interne** : la marge réalisée en dépend, elles ne sont jamais facturées. */
  costLines?: readonly PricingLine[];
  /** Les cartes candidates. Seules les cartes **utilisées** entrent dans la trace et l'empreinte. */
  cards: readonly RateCardLike[];
  currency: string;
  taxBps: number;
  /** Les entrées du chiffrage, telles qu'elles ont été saisies : c'est ce qui rend le prix rejouable. */
  inputs: Record<string, unknown>;
  /** Le hash apporté par l'appelant (SHA-256 hexadécimal pour la colonne `char(64)`). */
  hash: (payload: string) => string;
};

export type PriceVersionResult = {
  lines: PricingLine[];
  totals: PricingTotals;
  trace: PriceTrace;
  digest: string;
};

/**
 * JSON **canonique** : clés triées, tableaux dans leur ordre, aucun espace.
 * Le tri des clés est le cœur du déterminisme — deux objets « identiques » saisis dans un ordre
 * différent doivent produire le **même** octet, donc la même empreinte.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) {
        throw new PricingError("PRICING_INPUT_INVALID", "un nombre non fini n'a pas de forme canonique", {
          recu: String(value),
        });
      }
      return String(value);
    case "boolean":
      return value ? "true" : "false";
    case "bigint":
      return value.toString();
    case "undefined":
      return "null";
    case "object": {
      const clefs = Object.keys(value as Record<string, unknown>).sort();
      const morceaux = clefs.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`);
      return `{${morceaux.join(",")}}`;
    }
    default:
      throw new PricingError("PRICING_INPUT_INVALID", "une valeur de trace n'a pas de forme canonique", {
        type: typeof value,
      });
  }
}

/** Une ligne que le moteur accepte d'assembler : quantité × taux **revérifié**, unité dans la liste. */
function assertLigneCalculable(ligne: PricingLine, ou: string): void {
  if (!Number.isInteger(ligne.position) || ligne.position < 1) {
    throw new PricingError("PRICING_INPUT_INVALID", "une position de ligne est un entier `>= 1`", {
      champ: "position",
      recu: String(ligne.position),
      contrainte: "erp_price_version_lines_position_chk",
      version: ou,
    });
  }
  if (!(RATE_UNITS as readonly string[]).includes(ligne.rateUnit)) {
    throw new PricingError("PRICING_INPUT_INVALID", "l'unité du taux est hors liste fermée", {
      champ: "rate_unit",
      recu: ligne.rateUnit,
      attendus: RATE_UNITS.join(", "),
      contrainte: "erp_price_version_lines_unit_chk",
      position: ligne.position,
    });
  }
  // **La** règle (D-1), rejouée : ce que la famille a rendu doit être ce que la base accepterait.
  const rendu = lineTotalCents(ligne.quantityHundredths, ligne.rateCents);
  if (rendu !== ligne.lineTotalCents) {
    throw new PricingError("PRICING_INPUT_INVALID", "le total d'une ligne n'est pas le total de la règle d'arrondi", {
      champ: "line_total_cents",
      position: ligne.position,
      attendu: rendu,
      recu: ligne.lineTotalCents,
      contrainte: "erp_price_version_lines_rounding_chk",
    });
  }
}

/** Les cartes désignées par les lignes, triées par identifiant : l'ordre d'un tableau ne doit rien au hasard. */
function cartesUtilisees(
  lignes: readonly PricingLine[],
  candidates: readonly RateCardLike[],
): Array<Record<string, string | number | null>> {
  const designees = new Set<string>();
  for (const l of lignes) if (l.rateCardId !== null) designees.add(l.rateCardId);

  const retenues = candidates.filter((c) => designees.has(c.id));
  const couvert = new Set(retenues.map((c) => c.id));
  for (const id of designees) {
    if (!couvert.has(id)) {
      throw new PricingError("RATE_CARD_ABSENT", "une ligne désigne une carte que l'entrée ne contient pas", {
        champ: "rate_card_id",
        recu: id,
        detail: "la trace doit porter la carte utilisée, sinon le prix n'est plus rejouable",
      });
    }
  }
  return retenues
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => ({
      id: c.id,
      rateKind: c.rateKind,
      familyId: c.familyId,
      roleCode: c.roleCode,
      rateCents: c.rateCents,
      currency: c.currency,
      unit: c.unit,
      validFrom: c.validFrom,
      validTo: c.validTo,
    }));
}

/** Les totaux, dans l'ordre où la base les lit : sous-total → TVA → total, et le coût à part. */
function computeTotals(
  lignes: readonly PricingLine[],
  couts: readonly PricingLine[] | undefined,
  currency: string,
  taxBps: number,
): PricingTotals {
  const subtotalCents = sumCents(
    lignes.map((l) => l.lineTotalCents),
    "subtotal_cents",
  );
  const taxCents = bpsOfCents(subtotalCents, taxBps, "tax_bps");
  const totalCents = sumCents([subtotalCents, taxCents], "total_cents");

  const costCents = couts && couts.length > 0
    ? sumCents(
        couts.map((l) => l.lineTotalCents),
        "cost_cents",
      )
    : null;

  // Pas de prix → pas de marge revendiquée (`margin_bps` est nullable, et `null` est sa forme mesurée).
  let marginBps: number | null = null;
  if (costCents !== null && subtotalCents > 0) marginBps = marginBpsFromPrice(subtotalCents, costCents);

  return { subtotalCents, taxBps, taxCents, totalCents, costCents, marginBps, currency };
}

/**
 * **Le** point d'entrée du chiffrage serveur. Ne lit rien, n'écrit rien : l'appelant apporte les
 * lignes déjà produites par les familles, la monnaie, le taux de TVA lu en base et le hash.
 */
export function computePriceVersion(entree: PriceVersionInput): PriceVersionResult {
  if (!Array.isArray(entree.lines) || entree.lines.length === 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "une version sans ligne n'est pas un devis à 0 : c'est une entrée incomplète", {
      champ: "lines",
      recu: 0,
      colonne: "erp_price_version_lines",
    });
  }
  const currency = assertCurrencyCode(entree.currency);
  if (!Number.isInteger(entree.taxBps) || entree.taxBps < 0 || entree.taxBps > BPS_FULL) {
    throw new PricingError("PRICING_INPUT_INVALID", "le taux de TVA est un entier de points de base", {
      champ: "tax_bps",
      recu: String(entree.taxBps),
      borne: `0…${BPS_FULL}`,
    });
  }

  const lignes: PricingLine[] = entree.lines.map((l) => ({ ...l }));
  const couts: PricingLine[] | undefined = entree.costLines?.map((l) => ({ ...l }));
  for (const l of lignes) assertLigneCalculable(l, "lines");
  for (const l of couts ?? []) assertLigneCalculable(l, "costLines");

  const totals = computeTotals(lignes, couts, currency, entree.taxBps);
  const trace: PriceTrace = {
    engineVersion: PRICE_ENGINE_VERSION,
    roundingRule: ROUNDING_RULE_SQL,
    lines: lignes,
    cards: cartesUtilisees([...lignes, ...(couts ?? [])], entree.cards),
    inputs: entree.inputs,
    totals,
  };

  const payload = canonicalJson({
    engineVersion: trace.engineVersion,
    roundingRule: trace.roundingRule,
    lines: trace.lines,
    cards: trace.cards,
    inputs: trace.inputs,
    totals: trace.totals,
  });
  const digest = entree.hash(payload);
  if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
    throw new PricingError("PRICING_INPUT_INVALID", "l'empreinte rendue n'est pas une SHA-256 hexadécimale", {
      champ: "digest",
      recu: typeof digest === "string" ? digest : String(typeof digest),
      contrainte: "erp_pricing_traces_digest_chk",
    });
  }

  return { lines: lignes, totals, trace, digest };
}

/**
 * specs/043 T015 — famille 10 de FR-004 : le **multi-devises**, change **apporté** (décision **D-6**).
 * Module **PUR** (FR-003) : aucune route de taux, aucun connecteur — la ligne `erp_fx_rates` arrive
 * en argument, avec le **nom** de sa source.
 *
 * Un couple absent est un **refus nommé**, jamais `1` : convertir au hasard produirait une facture
 * fausse, pas un devis approximatif. Le taux est un entier de **millionièmes** (`rate_millionths`,
 * `CHECK > 0`) : six décimales sans virgule flottante.
 */

import { DB_INTEGER_MAX, roundHalfUp } from "./money";
import { PricingError } from "./refs";

export type FxRateRow = {
  fromCurrency: string;
  toCurrency: string;
  rateMillionths: number;
  validOn: string;
  source: string;
};

const IDENTITE = 1_000_000;

function assertCodeDevise(code: string, champ: string): void {
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new PricingError("PRICING_INPUT_INVALID", "une devise est un code `^[A-Z]{3}$` (borne mesurée en base)", {
      champ,
      recu: code,
    });
  }
}

/** Le taux **en vigueur à la date jouée** : le plus récent `valid_on <= at`, sinon refus. */
export function pickFxRate(o: { from: string; to: string; at: string; rates: readonly FxRateRow[] }): FxRateRow {
  assertCodeDevise(o.from, "from_currency");
  assertCodeDevise(o.to, "to_currency");
  const candidates = o.rates
    .filter((r) => r.fromCurrency === o.from && r.toCurrency === o.to && r.validOn <= o.at)
    .sort((a, b) => (a.validOn < b.validOn ? 1 : a.validOn > b.validOn ? -1 : 0));
  if (candidates.length === 0) {
    throw new PricingError("FX_RATE_ABSENT", `aucun change apporté pour ${o.from}→${o.to} au ${o.at}`, {
      from: o.from,
      to: o.to,
      at: o.at,
      lignes_lues: o.rates.length,
    });
  }
  const retenu = candidates[0];
  if (!Number.isInteger(retenu.rateMillionths) || retenu.rateMillionths <= 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "un taux de change est un entier strictement positif de millionièmes", {
      champ: "rate_millionths",
      recu: String(retenu.rateMillionths),
      source: retenu.source,
      contrainte: "erp_fx_rates_rate_chk",
    });
  }
  return retenu;
}

export function convertCents(o: {
  amountCents: number;
  from: string;
  to: string;
  at: string;
  rates: readonly FxRateRow[];
}): { amountCents: number; rateUsed: FxRateRow } {
  if (!Number.isInteger(o.amountCents) || o.amountCents < 0 || o.amountCents > DB_INTEGER_MAX) {
    throw new PricingError("PRICING_INPUT_INVALID", "un montant à convertir est un entier de centimes borné", {
      champ: "amount_cents",
      recu: String(o.amountCents),
      borne: `0…${DB_INTEGER_MAX}`,
    });
  }
  assertCodeDevise(o.from, "from_currency");
  assertCodeDevise(o.to, "to_currency");

  // La **même** devise n'est pas un change inventé : c'est l'identité, et elle est dite en trace.
  if (o.from === o.to) {
    return {
      amountCents: o.amountCents,
      rateUsed: {
        fromCurrency: o.from,
        toCurrency: o.to,
        rateMillionths: IDENTITE,
        validOn: o.at,
        source: "même_devise",
      },
    };
  }

  const rate = pickFxRate(o);
  const converti = roundHalfUp(BigInt(o.amountCents) * BigInt(rate.rateMillionths), BigInt(1000000));
  if (converti > BigInt(DB_INTEGER_MAX)) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", "le montant converti dépasserait la colonne `integer`", {
      champ: "amount_cents",
      converti: converti.toString(),
      borne: DB_INTEGER_MAX,
    });
  }
  return { amountCents: Number(converti), rateUsed: rate };
}

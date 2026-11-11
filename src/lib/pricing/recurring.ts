/**
 * specs/043 T013 — famille 7 de FR-004 : la **maintenance annuelle récurrente**, avec prorata.
 * Module **PUR** (FR-003).
 *
 * La carte est en `unit = 'year'` (liste fermée `erp_rate_cards_unit_chk`). Un abonnement de deux
 * ans est **200 centièmes d'année**, pas une ligne doublée à l'écran ; une fraction d'année est un
 * prorata en **jours réels** (inclus des deux bords) converti par `roundHalfUp` — la règle unique.
 *
 * Ce module calcule le **montant**. L'**émission** de l'échéance chaque année (le pipeline qui
 * relance, qui date, qui facture) est `specs/044` : c'est la frontière écrite au § 5 de `plan.md`,
 * pas un silence.
 */

import { halfUpDivide, lineTotalCents } from "./money";
import type { RateCardLike } from "./rate-card";
import { PricingError, type PricingLine } from "./refs";

/** Jours d'une année de référence (base non bissextile, comme le prorata contractuel usuel). */
export const DAYS_PER_YEAR = 365;

/** Nombre de jours **inclus** entre deux dates ISO ; refus si l'intervalle est à l'envers. */
export function daysBetweenInclusive(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) {
    throw new PricingError("PRICING_INPUT_INVALID", "les dates d'un prorata sont des `YYYY-MM-DD`", {
      champ: "from/to",
      from,
      to,
    });
  }
  if (b < a) {
    throw new PricingError("PRICING_INPUT_INVALID", "un prorata ne remonte pas dans le temps", {
      champ: "to",
      from,
      to,
    });
  }
  return Math.round((b - a) / 86_400_000) + 1;
}

/** Centièmes d'année couverts par une période (365 jours → 100 ; 2028 bissextile → 100,77 → 100). */
export function yearHundredthsBetween(from: string, to: string): number {
  return halfUpDivide(daysBetweenInclusive(from, to) * 100, DAYS_PER_YEAR);
}

export function annualMaintenanceLine(o: {
  card: RateCardLike;
  years?: number;
  from?: string;
  to?: string;
  description?: string;
  position?: number;
}): PricingLine {
  if (o.card.unit !== "year") {
    throw new PricingError("PRICING_INPUT_INVALID", "une récurrence annuelle se résout sur une carte en `year`", {
      champ: "unit",
      carte: o.card.id,
      recu: o.card.unit,
      attendu: "year",
    });
  }

  let quantity: number;
  if (o.from !== undefined || o.to !== undefined) {
    if (o.from === undefined || o.to === undefined) {
      throw new PricingError("PRICING_INPUT_INVALID", "un prorata donne ses deux bornes", {
        champ: "from/to",
        from: String(o.from),
        to: String(o.to),
      });
    }
    quantity = yearHundredthsBetween(o.from, o.to);
  } else {
    const years = o.years ?? 1;
    if (!Number.isInteger(years) || years < 1 || years > 10) {
      throw new PricingError("PRICING_INPUT_INVALID", "la récurrence est bornée à 1…10 années", {
        champ: "recurrence_years",
        recu: String(years),
        contrainte: "erp_services_recurrence_chk",
      });
    }
    quantity = years * 100;
  }

  return {
    position: o.position ?? 1,
    description: o.description ?? `Maintenance annuelle — ${o.card.familyId ?? "récurrence"}`,
    serviceId: null,
    rateCardId: o.card.id,
    cardValidFrom: o.card.validFrom,
    quantityHundredths: quantity,
    rateCents: o.card.rateCents,
    rateUnit: o.card.unit,
    lineTotalCents: lineTotalCents(quantity, o.card.rateCents),
    resolvedFrom: {
      familyCode: o.card.familyId,
      roleCode: o.card.roleCode,
      rateKind: o.card.rateKind,
      currency: o.card.currency,
      at: o.from ?? null,
    },
  };
}

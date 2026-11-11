/**
 * specs/043 T012 — famille 3 de FR-004 : le **coût interne réalisé**.
 *
 * La matière est en base (`prd_time_entries.minutes_int`, migration `0019`, mesuré : 173 lignes
 * `> 0` bornées à une journée). Le taux qui la convertit en argent est la carte `rate_kind = 'cost'`
 * ajoutée par `0031` — **le coût naît d'un taux, pas d'une saisie** (D11).
 *
 * La conversion minutes → centièmes d'unité passe par `roundHalfUp` (`money.ts`), **le même**
 * primitive que l'arrondi monétaire : il n'y a pas deux règles d'arrondi dans ce dépôt (D-1).
 */

import { halfUpDivide, lineTotalCents } from "./money";
import type { RateCardLike } from "./rate-card";
import { PricingError, type PricingLine } from "./refs";

/** Minutes d'une unité entière, **déclarées** : une heure = 60 min, une journée = 480 min (8 h). */
export const MINUTES_PER_UNIT = { hour: 60, day: 480 } as const;

export function minutesToHundredths(minutes: number, unit: keyof typeof MINUTES_PER_UNIT): number {
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new PricingError("PRICING_INPUT_INVALID", "les minutes saisies sont un entier strictement positif", {
      champ: "minutes_int",
      recu: String(minutes),
    });
  }
  return halfUpDivide(minutes * 100, MINUTES_PER_UNIT[unit]);
}

export function internalCostLine(o: {
  minutes: number;
  card: RateCardLike;
  description?: string;
  position?: number;
  serviceId?: string | null;
}): PricingLine {
  if (o.card.rateKind !== "cost") {
    throw new PricingError("PRICING_INPUT_INVALID", "un coût interne se résout sur une carte de coût, pas de facturation", {
      champ: "rate_kind",
      carte: o.card.id,
      recu: o.card.rateKind,
      attendu: "cost",
    });
  }
  const unit = o.card.unit as keyof typeof MINUTES_PER_UNIT;
  if (unit !== "hour" && unit !== "day") {
    throw new PricingError("PRICING_INPUT_INVALID", "une carte de coût horaire ou journalier : pas d'autre unité", {
      champ: "unit",
      carte: o.card.id,
      recu: o.card.unit,
      attendues: Object.keys(MINUTES_PER_UNIT).join(", "),
    });
  }

  const quantity = minutesToHundredths(o.minutes, unit);
  return {
    position: o.position ?? 1,
    description: o.description ?? `Coût interne — ${o.card.roleCode ?? o.card.familyId ?? "carte"}`,
    serviceId: o.serviceId ?? null,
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
      at: null,
    },
  };
}

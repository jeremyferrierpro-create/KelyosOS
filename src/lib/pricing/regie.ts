/**
 * specs/043 T012 — famille 2 de FR-004 : la **régie** (jours × TJM par rôle).
 * « Un prix par homme et par jour » (D11) : chaque affectation résout **sa** carte de rôle, à la
 * date jouée — pas une moyenne, pas un rôle par défaut. Module **PUR** (FR-003).
 */

import { lineTotalCents } from "./money";
import { resolveCardAt, type RateCardLike } from "./rate-card";
import { PricingError, type PricingLine } from "./refs";

export type RegieAssignment = {
  roleCode: string;
  /** Centièmes de jour (1 250 = 12,50 jours) : la précision est déjà la convention de la base. */
  daysHundredths: number;
  description?: string;
};

export function regieLines(o: {
  /** Date de la prestation — résout la carte **en vigueur ce jour-là** (D14). */
  at: string;
  familyId: string;
  cards: readonly RateCardLike[];
  assignments: readonly RegieAssignment[];
  /** `bill` pour un prix de vente, `cost` pour un coût interne (mêmes cartes, autre `kind`). */
  rateKind?: string;
  positionFrom?: number;
}): PricingLine[] {
  const kind = o.rateKind ?? "bill";
  return o.assignments.map((a, i) => {
    const carte = resolveCardAt(o.cards, {
      at: o.at,
      rateKind: kind,
      familyId: o.familyId,
      roleCode: a.roleCode,
    });
    if (carte.unit !== "day") {
      throw new PricingError("PRICING_INPUT_INVALID", "une régie se compte en jours : la carte n'est pas en `day`", {
        champ: "unit",
        carte: carte.id,
        recu: carte.unit,
        attendu: "day",
      });
    }
    if (!Number.isInteger(a.daysHundredths) || a.daysHundredths <= 0) {
      throw new PricingError("PRICING_INPUT_INVALID", "une affectation de régie a une quantité strictement positive", {
        champ: "quantity_hundredths",
        roleCode: a.roleCode,
        recu: String(a.daysHundredths),
      });
    }
    return {
      position: (o.positionFrom ?? 1) + i,
      description: a.description ?? `Régie — ${a.roleCode}`,
      serviceId: null,
      rateCardId: carte.id,
      cardValidFrom: carte.validFrom,
      quantityHundredths: a.daysHundredths,
      rateCents: carte.rateCents,
      rateUnit: carte.unit,
      lineTotalCents: lineTotalCents(a.daysHundredths, carte.rateCents),
      resolvedFrom: {
        familyCode: carte.familyId,
        roleCode: carte.roleCode,
        rateKind: carte.rateKind,
        currency: carte.currency,
        at: o.at,
      },
    };
  });
}

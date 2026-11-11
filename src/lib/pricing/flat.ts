/**
 * specs/043 T012 — famille 1 de FR-004 : le **forfait**.
 * Module **PUR** (FR-003) : la carte arrive en argument, résolue par l'appelant (`rate-card.ts`).
 */

import { lineTotalCents } from "./money";
import type { RateCardLike } from "./rate-card";
import { PricingError, type PricingLine } from "./refs";

/** La prestation telle que le moteur la reçoit (colonnes `erp_services`). */
export type ServiceLike = { id: string; code: string; title: string; unit: string };

export function forfaitLine(o: {
  service: ServiceLike;
  card: RateCardLike;
  /** Centièmes d'unité `flat` (100 = un forfait). */
  unitsHundredths?: number;
  description?: string;
  position?: number;
}): PricingLine {
  if (o.card.unit !== o.service.unit) {
    throw new PricingError("PRICING_INPUT_INVALID", "la carte n'a pas l'unité de la prestation : pas de conversion silencieuse", {
      champ: "unit",
      prestation: o.service.code,
      unite_prestation: o.service.unit,
      unite_carte: o.card.unit,
      carte: o.card.id,
    });
  }
  const quantity = o.unitsHundredths ?? 100;
  return {
    position: o.position ?? 1,
    description: o.description ?? o.service.title,
    serviceId: o.service.id,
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

/**
 * specs/043 T014 — famille 8 de FR-004 : la **formation** (stagiaire × jour × session) et son
 * déplacement. Module **PUR** (FR-003).
 *
 * L'unité facturée est `attendee_day` : le **produit des trois facteurs** est la marchandise. Une
 * carte en `day` ne chiffrerait pas la même chose, et le moteur ne convertit pas l'une en l'autre
 * silencieusement. Le déplacement est une **ligne distincte** en `flat` — un coût **apporté** (comme
 * le change, D-6), pas un taux gonflé à la main : la trace dit d'où vient chaque centime.
 */

import { lineTotalCents } from "./money";
import type { RateCardLike } from "./rate-card";
import { PricingError, type PricingLine } from "./refs";

export function trainingLines(o: {
  card: RateCardLike;
  attendees: number;
  days: number;
  sessions?: number;
  travelCents?: number | null;
  description?: string;
  travelDescription?: string;
  positionFrom?: number;
}): PricingLine[] {
  if (o.card.unit !== "attendee_day") {
    throw new PricingError("PRICING_INPUT_INVALID", "une carte de formation est en `attendee_day`", {
      champ: "unit",
      carte: o.card.id,
      recu: o.card.unit,
      attendu: "attendee_day",
    });
  }
  for (const [champ, valeur] of [
    ["attendees", o.attendees],
    ["days", o.days],
    ["sessions", o.sessions ?? 1],
  ] as const) {
    if (!Number.isInteger(valeur) || valeur <= 0) {
      throw new PricingError("PRICING_INPUT_INVALID", `${champ} est un entier strictement positif`, {
        champ,
        recu: String(valeur),
      });
    }
  }

  const sessions = o.sessions ?? 1;
  // Le produit des trois facteurs, en centièmes d'unité (1 stagiaire-jour = 100).
  const quantity = o.attendees * o.days * sessions * 100;
  if (!Number.isInteger(quantity) || quantity > 2_147_483_647) {
    throw new PricingError("PRICING_TOTAL_OVERFLOW", "le produit stagiaires × jours × sessions dépasse la colonne `integer`", {
      attendees: o.attendees,
      days: o.days,
      sessions,
      quantity_hundredths: quantity,
    });
  }

  const position = o.positionFrom ?? 1;
  const lignes: PricingLine[] = [
    {
      position,
      description: o.description ?? `Formation — ${o.attendees} × ${o.days} j × ${sessions} session(s)`,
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
        at: null,
      },
    },
  ];

  if (o.travelCents !== undefined && o.travelCents !== null) {
    if (!Number.isInteger(o.travelCents) || o.travelCents < 0) {
      throw new PricingError("PRICING_INPUT_INVALID", "un déplacement est un entier de centimes", {
        champ: "travel_cents",
        recu: String(o.travelCents),
      });
    }
    lignes.push({
      position: position + 1,
      description: o.travelDescription ?? "Déplacement",
      serviceId: null,
      rateCardId: null,
      cardValidFrom: null,
      quantityHundredths: 100,
      rateCents: o.travelCents,
      rateUnit: "flat",
      lineTotalCents: lineTotalCents(100, o.travelCents),
    });
  }
  return lignes;
}

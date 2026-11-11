/**
 * specs/043 T013 — famille 6 de FR-004 : la **reprise / refonte** (pourcentage de l'existant).
 * Module **PUR** (FR-003).
 *
 * Le pourcentage est un **bps entier**, borné par ce module à 100 000 bps (1 000 %) : une reprise
 * de 35 % et une refonte à 150 % sont deux nombres, pas deux vocabulaires. La part calculée devient
 * le **prix unitaire** d'une ligne à 100 centièmes d'unité `flat` — la règle d'argent du dépôt
 * s'applique donc telle quelle, et la ligne **gèle** la base d'origine dans sa description.
 */

import { DB_INTEGER_MAX, bpsOfCents, lineTotalCents } from "./money";
import { PricingError, type PricingLine } from "./refs";

/** Une reprise peut dépasser 100 % (refonte) ; au-delà de dix fois l'existant, ce n'est plus un pourcentage. */
export const REWORK_BPS_MAX = 100_000;

export function reworkLine(o: {
  baseTotalCents: number;
  percentBps: number;
  description: string;
  position?: number;
  serviceId?: string | null;
}): PricingLine {
  if (!Number.isInteger(o.baseTotalCents) || o.baseTotalCents < 0 || o.baseTotalCents > DB_INTEGER_MAX) {
    throw new PricingError("PRICING_INPUT_INVALID", "la base d'une reprise est un montant entier de centimes", {
      champ: "base_total_cents",
      recu: String(o.baseTotalCents),
      borne: `0…${DB_INTEGER_MAX}`,
    });
  }
  if (!Number.isInteger(o.percentBps) || o.percentBps < 1 || o.percentBps > REWORK_BPS_MAX) {
    throw new PricingError("PRICING_INPUT_INVALID", "un pourcentage de reprise est un entier de 1 à 100 000 bps", {
      champ: "percent_bps",
      recu: String(o.percentBps),
      borne: `1…${REWORK_BPS_MAX}`,
    });
  }

  const partCents = bpsOfCents(o.baseTotalCents, o.percentBps, "reprise_bps", REWORK_BPS_MAX);
  return {
    position: o.position ?? 1,
    description: o.description,
    serviceId: o.serviceId ?? null,
    rateCardId: null,
    cardValidFrom: null,
    quantityHundredths: 100,
    rateCents: partCents,
    rateUnit: "flat",
    lineTotalCents: lineTotalCents(100, partCents),
    // Pas de `resolvedFrom` : cette ligne ne sort d'**aucune** carte. Sa matière est un montant
    // déjà calculé (la base d'origine), et le dire vaut mieux qu'un « EUR » par défaut.
  };
}

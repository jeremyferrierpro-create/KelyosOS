/**
 * specs/043 T015 — famille 12 de FR-004 : **intérêts et pénalités de retard**. Module **PUR** (FR-003).
 *
 * Ces trois colonnes sont **déjà en base et déjà bornées** (`drizzle/0025_en16931_full.sql`, posées
 * par `specs/027` sur le socle EN 16931) : `late_payment_interest_bps`, `late_penalty_flat_cents`,
 * `late_penalty_percent_bps` sur `erp_documents`. Cette unité **ne les redessine pas** : elle calcule
 * ce qu'elles signifient, et reprend leurs bornes **en les citant** — un refus ici précède le
 * `23514` là-bas, et l'écran nomme la contrainte au lieu de l'avaler.
 *
 * Les intérêts sont annualisés en bps : le prorata se joue en **jours sur 365**, en arithmétique
 * entière, par le **même** primitive (`roundHalfUp`, `money.ts`).
 */

import { DB_INTEGER_MAX, bpsOfCents, roundHalfUp, sumCents } from "./money";
import { BPS_FULL, PricingError } from "./refs";

/** Bornes **recopiées des CHECK de la base** — pas des préférences de ce module. */
export const LATE_BOUNDS = {
  interestBpsMax: BPS_FULL,
  penaltyPercentBpsMax: BPS_FULL,
  penaltyFlatCentsMax: 1_000_000_000,
  daysMax: 3_650,
  checks: {
    interest: "erp_documents_late_interest_chk",
    penaltyFlat: "erp_documents_late_penalty_flat_chk",
    penaltyPercent: "erp_documents_late_penalty_percent_chk",
  },
} as const;

export function lateCharges(o: {
  amountCents: number;
  interestBps?: number | null;
  daysLate?: number | null;
  penaltyFlatCents?: number | null;
  penaltyPercentBps?: number | null;
}): { interestCents: number; penaltyCents: number; totalCents: number } {
  if (!Number.isInteger(o.amountCents) || o.amountCents < 0 || o.amountCents > DB_INTEGER_MAX) {
    throw new PricingError("PRICING_INPUT_INVALID", "la base d'un accessoire de retard est un entier de centimes borné", {
      champ: "amount_cents",
      recu: String(o.amountCents),
    });
  }
  const days = o.daysLate ?? 0;
  if (!Number.isInteger(days) || days < 0 || days > LATE_BOUNDS.daysMax) {
    throw new PricingError("PRICING_INPUT_INVALID", "un retard se compte en jours entiers, de 0 à 3 650", {
      champ: "days_late",
      recu: String(days),
    });
  }

  let interestCents = 0;
  if (o.interestBps !== null && o.interestBps !== undefined) {
    // La borne est jugée **même sans jour de retard** : un taux hors colonne est une donnée fausse,
    // que le calcul le consomme ou non.
    if (!Number.isInteger(o.interestBps) || o.interestBps < 0 || o.interestBps > LATE_BOUNDS.interestBpsMax) {
      throw new PricingError("PRICING_INPUT_INVALID", "le taux d'intérêt de retard est un entier de 0 à 10 000 bps", {
        champ: "late_payment_interest_bps",
        recu: String(o.interestBps),
        contrainte: LATE_BOUNDS.checks.interest,
      });
    }
    if (days > 0 && o.interestBps > 0) {
      const interet = roundHalfUp(
        BigInt(o.amountCents) * BigInt(o.interestBps) * BigInt(days),
        BigInt(BPS_FULL) * BigInt(365),
      );
      if (interet > BigInt(DB_INTEGER_MAX)) {
        throw new PricingError("PRICING_TOTAL_OVERFLOW", "l'intérêt de retard dépasserait la colonne `integer`", {
          champ: "late_payment_interest_bps",
          interet: interet.toString(),
          borne: DB_INTEGER_MAX,
        });
      }
      interestCents = Number(interet);
    }
  }

  let penaltyCents = 0;
  if (o.penaltyFlatCents !== null && o.penaltyFlatCents !== undefined) {
    if (
      !Number.isInteger(o.penaltyFlatCents) ||
      o.penaltyFlatCents < 0 ||
      o.penaltyFlatCents > LATE_BOUNDS.penaltyFlatCentsMax
    ) {
      throw new PricingError("PRICING_INPUT_INVALID", "la pénalité forfaitaire dépasse la borne écrite en base", {
        champ: "late_penalty_flat_cents",
        recu: String(o.penaltyFlatCents),
        borne: `0…${LATE_BOUNDS.penaltyFlatCentsMax}`,
        contrainte: LATE_BOUNDS.checks.penaltyFlat,
      });
    }
    penaltyCents += o.penaltyFlatCents;
  }
  if (o.penaltyPercentBps !== null && o.penaltyPercentBps !== undefined) {
    if (
      !Number.isInteger(o.penaltyPercentBps) ||
      o.penaltyPercentBps < 0 ||
      o.penaltyPercentBps > LATE_BOUNDS.penaltyPercentBpsMax
    ) {
      throw new PricingError("PRICING_INPUT_INVALID", "le pourcentage de pénalité dépasse 10 000 bps", {
        champ: "late_penalty_percent_bps",
        recu: String(o.penaltyPercentBps),
        contrainte: LATE_BOUNDS.checks.penaltyPercent,
      });
    }
    penaltyCents += bpsOfCents(o.amountCents, o.penaltyPercentBps, "penalite_bps");
  }

  return {
    interestCents,
    penaltyCents,
    totalCents: sumCents([interestCents, penaltyCents], "total_accessoires"),
  };
}

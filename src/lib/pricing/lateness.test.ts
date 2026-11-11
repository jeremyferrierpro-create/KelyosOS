import { describe, expect, it } from "vitest";

import { lateCharges, LATE_BOUNDS } from "./lateness";
import { PricingError } from "./refs";

/**
 * specs/043 T015 — famille 12 de FR-004 : **intérêts et pénalités de retard**.
 *
 * Ces trois colonnes sont **déjà en base** et **déjà bornées** (`drizzle/0025_en16931_full.sql`,
 * features `specs/027` / EN 16931) : `late_payment_interest_bps`, `late_penalty_flat_cents`,
 * `late_penalty_percent_bps` sur `erp_documents`. Cette unité ne les **redessine pas** — elle les
 * **réutilise** et calcule ce qu'ils signifient. Les bornes du module sont **citées depuis les
 * CHECK** (`erp_documents_late_interest_chk`, `…_penalty_flat_chk`, `…_penalty_percent_chk`), donc
 * un refus ici précède un `23514` là-bas.
 *
 * Les intérêts sont **annuels** en bps : le prorata se joue en jours sur 365, en arithmétique
 * entière, par le **même** primitive (`roundHalfUp`, `money.ts`).
 */
describe("043 T015 — intérêts et pénalités de retard (bornes de base réutilisées)", () => {
  it("compte le prorata d'intérêt et la pénalité (forfait + pourcentage) en centimes entiers", () => {
    // 10 000 € à 800 bps l'an, 30 jours de retard : 1 000 000 × 800 × 30 / (10 000 × 365) = 6 575,34…
    const r = lateCharges({ amountCents: 1_000_000, interestBps: 800, daysLate: 30 });
    expect(r.interestCents).toBe(6_575);
    expect(r.penaltyCents).toBe(0);
    expect(r.totalCents).toBe(6_575);

    // Pénalité forfaitaire légale (40 €) + 10 % du montant.
    const avecPenalite = lateCharges({
      amountCents: 1_000_000,
      penaltyFlatCents: 4_000,
      penaltyPercentBps: 1_000,
    });
    expect(avecPenalite.penaltyCents).toBe(104_000);
    expect(avecPenalite.totalCents).toBe(104_000);

    // Aucun retard, aucun accessoire : zéro, pas `null`, pas d'exception.
    expect(lateCharges({ amountCents: 1_000_000 })).toEqual({ interestCents: 0, penaltyCents: 0, totalCents: 0 });
    // Un jour de retard sur une petite base : 10 000 × 800 / (10 000 × 365) = 2,19 centièmes → **2**,
    // arrondi par la **seule** règle du dépôt (`roundHalfUp`, D-1) — pas par un relèvement de complaisance.
    expect(lateCharges({ amountCents: 10_000, interestBps: 800, daysLate: 1 }).interestCents).toBe(2);
  });

  it("refuse au-delà des bornes écrites en base, en nommant la contrainte", () => {
    expect(LATE_BOUNDS.interestBpsMax).toBe(10_000);
    expect(LATE_BOUNDS.penaltyFlatCentsMax).toBe(1_000_000_000);

    expect(() => lateCharges({ amountCents: 100, interestBps: 10_001 })).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => lateCharges({ amountCents: 100, penaltyPercentBps: 10_001 })).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => lateCharges({ amountCents: 100, penaltyFlatCents: 1_000_000_001 })).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => lateCharges({ amountCents: 100, daysLate: -1 })).toThrow(/PRICING_INPUT_INVALID/);

    let attrape: unknown = null;
    try {
      lateCharges({ amountCents: 100, interestBps: 10_001 });
    } catch (e) {
      attrape = e;
    }
    // Le refus **désigne** la contrainte de base — portée par `details.contrainte`, le champ que
    // l'écran et la preuve live relisent (un nom noyé dans une prose ne se mesure pas).
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).details.contrainte).toBe("erp_documents_late_interest_chk");
    expect((attrape as PricingError).details.champ).toBe("late_payment_interest_bps");
    // Un accessoire qui déborde la colonne qui le reçoit est refusé (10 ans d'intérêt à 100 % sur la
    // borne maximale de `integer` : le calcul dépasse `late_payment_interest_bps` **avant** l'écriture).
    expect(() => lateCharges({ amountCents: 2_147_483_647, interestBps: 10_000, daysLate: 3_650 })).toThrow(
      /PRICING_TOTAL_OVERFLOW/,
    );
  });
});

import { describe, expect, it } from "vitest";

import { assertScheduleLines, scheduleAmounts, type ScheduleLine } from "./schedule";
import { PricingError } from "./refs";

/**
 * specs/043 T015 — famille 11 de FR-004 : l'**échéancier**.
 *
 * Deux faits mesurés commandent ce module, et ils sont écrits dans la migration `0031` :
 *  - `erp_payment_term_lines_kind_chk` impose **pourcentage OU montant**, jamais les deux : les deux
 *    à la fois est une somme qui double, aucun des deux est une échéance qui n'existe pas ;
 *  - la **somme** des parts doit faire **exactement 10 000 bps** — et un `CHECK` **ne voit pas les
 *    autres lignes** (précédent `isLegalRate()`, feature 027). C'est donc ici que la somme est jugée,
 *    avec preuve live à l'appui (`scripts/verify-pricing-live.ts`, FR-008).
 *
 * Le découpage du total rend une **troisième** exigence, non négociable : la somme des montants
 * d'échéances **est** le total. La dernière ligne prend le solde — ce n'est pas un second arrondi
 * (D-1), c'est une égalité forcée sur un solde exact.
 */
describe("043 T015 — échéancier : somme = 10 000 bps, et somme des montants = total", () => {
  it("accepte une répartition exacte, refuse 9 999 et 10 001, et refuse une ligne à la fois en % et en montant", () => {
    const correctes: ScheduleLine[] = [
      { position: 1, shareBps: 3_000, amountCents: null },
      { position: 2, shareBps: 3_000, amountCents: null },
      { position: 3, shareBps: 4_000, amountCents: null },
    ];
    expect(assertScheduleLines(correctes)).toEqual({ ok: true, totalBps: 10_000 });

    let attrape: unknown = null;
    try {
      assertScheduleLines([
        { position: 1, shareBps: 3_000, amountCents: null },
        { position: 2, shareBps: 3_000, amountCents: null },
        { position: 3, shareBps: 3_000, amountCents: null },
      ]);
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).code).toBe("SCHEDULE_SHARE_SUM");
    expect((attrape as PricingError).details.somme_bps).toBe(9_000);
    expect((attrape as PricingError).details.attendu).toBe(10_000);

    // Un point de trop refuse **aussi** : `9 999` et `10 001` ne sont pas « à peu près » une échéance.
    expect(() =>
      assertScheduleLines([
        { position: 1, shareBps: 9_999, amountCents: null },
        { position: 2, shareBps: 2, amountCents: null },
      ]),
    ).toThrow(/SCHEDULE_SHARE_SUM/);

    // Les deux à la fois : refus nommé, avec la contrainte de base citée.
    expect(() =>
      assertScheduleLines([
        { position: 1, shareBps: 5_000, amountCents: 50_000 },
        { position: 2, shareBps: 5_000, amountCents: null },
      ]),
    ).toThrow(/SCHEDULE_LINE_KIND/);
    // Ni l'une ni l'autre : une échéance qui n'existe pas.
    expect(() => assertScheduleLines([{ position: 1, shareBps: null, amountCents: null }])).toThrow(
      /SCHEDULE_LINE_KIND/,
    );
    // Deux lignes à la position `1` : l'ordre d'échéance n'est pas une décoration.
    expect(() =>
      assertScheduleLines([
        { position: 1, shareBps: 5_000, amountCents: null },
        { position: 1, shareBps: 5_000, amountCents: null },
      ]),
    ).toThrow(/PRICING_INPUT_INVALID/);
  });

  it("découpe le total en montants entiers dont la somme **est** le total (la dernière ligne prend le solde)", () => {
    expect(scheduleAmounts({ totalCents: 1_000_000, lines: [{ shareBps: 3_000 }, { shareBps: 3_000 }, { shareBps: 4_000 }] })).toEqual(
      [300_000, 300_000, 400_000],
    );

    // Total impair : l'arithmétique entière ne peut pas rendre trois parts exactes. Le solde va à la
    // dernière ligne, et la somme retrouve le centime manquant.
    const montant = scheduleAmounts({
      totalCents: 100_001,
      lines: [{ shareBps: 3_334 }, { shareBps: 3_333 }, { shareBps: 3_333 }],
    });
    expect(montant).toEqual([33_340, 33_330, 33_331]);
    expect(montant.reduce((a, b) => a + b, 0)).toBe(100_001);

    // Une échéance **en montant** ne se re-découpe pas : elle s'additionne, et le total doit suivre.
    expect(
      scheduleAmounts({ totalCents: 200_000, lines: [{ amountCents: 60_000 }, { amountCents: 140_000 }] }),
    ).toEqual([60_000, 140_000]);
    expect(() => scheduleAmounts({ totalCents: 100_000, lines: [{ amountCents: 140_000 }] })).toThrow(
      /SCHEDULE_SHARE_SUM/,
    );
  });
});

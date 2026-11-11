import { describe, expect, it } from "vitest";

import { internalCostLine, minutesToHundredths } from "./internal-cost";
import type { RateCardLike } from "./rate-card";
import { PricingError } from "./refs";

/**
 * specs/043 T012 — famille 3 de FR-004 : le **coût interne réalisé**. La matière est déjà en base
 * (`prd_time_entries.minutes_int`, mesurée : 173 lignes > 0 et bornées à une journée, migration
 * `0019`) ; ce qui manquait était **le taux qui la convertit en argent** (D11).
 *
 * Le taux vient d'une carte `rate_kind = 'cost'` — pas d'une saisie : un coût tapé à la main n'est
 * pas un coût, c'est une intention. Et la conversion minutes → centièmes d'unité se fait par
 * **le même primitive d'arrondi** (`roundHalfUp`, `money.ts`), pas par une seconde règle (D-1).
 */
describe("043 T012 — coût interne réalisé (minutes × taux de coût)", () => {
  const CARTE_COUT: RateCardLike = {
    id: "k-cost-dev",
    rateKind: "cost",
    familyId: "web_build",
    roleCode: "dev",
    rateCents: 21_000,
    currency: "EUR",
    unit: "hour",
    validFrom: "2026-01-01",
    validTo: null,
  };

  it("convertit les minutes en centièmes d'heure par la demi-supériorité et rend le coût exact", () => {
    expect(minutesToHundredths(90, "hour")).toBe(150);
    expect(minutesToHundredths(60, "hour")).toBe(100);
    // 7 minutes = 0,1167 h → 12 centièmes (demi-supériorité), **pas** 11 (perte) ni 0,11666… (flottant).
    expect(minutesToHundredths(7, "hour")).toBe(12);
    // Journée de travail : `minutes_int` est borné à une journée en base — ici 8 h = 480 min.
    expect(minutesToHundredths(480, "day")).toBe(100);
    expect(minutesToHundredths(240, "day")).toBe(50);

    const ligne = internalCostLine({ minutes: 90, card: CARTE_COUT, description: "Développement (coût)" });
    expect(ligne).toMatchObject({
      quantityHundredths: 150,
      rateCents: 21_000,
      rateUnit: "hour",
      rateCardId: "k-cost-dev",
      lineTotalCents: 31_500,
    });
    expect(ligne!.resolvedFrom).toMatchObject({ rateKind: "cost", roleCode: "dev" });
  });

  it("refuse une carte de **facturation** comme coût, et refuse les minutes nulles ou négatives", () => {
    let attrape: unknown = null;
    try {
      internalCostLine({ minutes: 90, card: { ...CARTE_COUT, rateKind: "bill" } });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).code).toBe("PRICING_INPUT_INVALID");
    expect((attrape as PricingError).details.recu).toBe("bill");
    expect((attrape as PricingError).details.attendu).toBe("cost");

    expect(() => internalCostLine({ minutes: 0, card: CARTE_COUT })).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => internalCostLine({ minutes: -30, card: CARTE_COUT })).toThrow(/PRICING_INPUT_INVALID/);
    // Une carte en `flat` ne dit pas ce que coûte une heure : refus, pas une division silencieuse.
    expect(() => internalCostLine({ minutes: 60, card: { ...CARTE_COUT, unit: "flat" } })).toThrow(
      /PRICING_INPUT_INVALID/,
    );
  });
});

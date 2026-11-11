import { describe, expect, it } from "vitest";

import { annualMaintenanceLine, yearHundredthsBetween } from "./recurring";
import type { RateCardLike } from "./rate-card";
import { PricingError } from "./refs";

/**
 * specs/043 T013 — famille 7 de FR-004 : la **maintenance annuelle récurrente**, avec son prorata.
 *
 * La carte est en `unit = 'year'` (liste fermée `erp_rate_cards_unit_chk`) ; un abonnement de
 * **deux** ans est 200 centièmes d'année, pas une ligne doublée à l'écran. Le prorata se calcule
 * en **jours réels** (inclus des deux bords) convertis par `roundHalfUp` — la règle unique (D-1).
 * La **récurrence elle-même** (émettre l'échéance chaque année) est `specs/044` : ici, seul le
 * montant est calculé. C'est la frontière écrite au § 5 de `plan.md`, pas un silence.
 */
describe("043 T013 — maintenance annuelle (périodicité, prorata)", () => {
  const CARTE: RateCardLike = {
    id: "k-maint",
    rateKind: "bill",
    familyId: "web_maintenance",
    roleCode: null,
    rateCents: 1_200_000,
    currency: "EUR",
    unit: "year",
    validFrom: "2026-01-01",
    validTo: null,
  };

  it("rend une année pleine, deux années, et un prorata de 184 jours en centièmes d'année", () => {
    expect(yearHundredthsBetween("2026-01-01", "2026-12-31")).toBe(100);
    expect(yearHundredthsBetween("2028-01-01", "2028-12-31")).toBe(100); // année bissextile : 366 j → 100,77 → 100
    expect(yearHundredthsBetween("2026-07-01", "2026-12-31")).toBe(50); // 184 j / 365 = 50,4 → 50
    expect(yearHundredthsBetween("2026-01-01", "2026-01-31")).toBe(8); // 31 j / 365 = 8,49 → 8 (la demi-supériorité ne relève pas .49)

    const pleine = annualMaintenanceLine({ card: CARTE, description: "Maintenance annuelle" });
    expect(pleine).toMatchObject({ quantityHundredths: 100, rateCents: 1_200_000, lineTotalCents: 1_200_000 });

    const deuxAns = annualMaintenanceLine({ card: CARTE, years: 2 });
    expect(deuxAns.quantityHundredths).toBe(200);
    expect(deuxAns.lineTotalCents).toBe(2_400_000);

    const prorata = annualMaintenanceLine({ card: CARTE, from: "2026-07-01", to: "2026-12-31" });
    expect(prorata.quantityHundredths).toBe(50);
    expect(prorata.lineTotalCents).toBe(600_000);
  });

  it("refuse une période inversée, un nombre d'années hors la colonne `recurrence_years`, et une carte qui n'est pas annuelle", () => {
    expect(() => annualMaintenanceLine({ card: CARTE, from: "2026-12-31", to: "2026-07-01" })).toThrow(
      /PRICING_INPUT_INVALID/,
    );
    // `erp_services_recurrence_chk` borne la récurrence à 1…10 : le moteur refuse avant l'écriture.
    let attrape: unknown = null;
    try {
      annualMaintenanceLine({ card: CARTE, years: 11 });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).details.contrainte).toBe("erp_services_recurrence_chk");

    expect(() => annualMaintenanceLine({ card: { ...CARTE, unit: "day" } })).toThrow(/PRICING_INPUT_INVALID/);
  });
});

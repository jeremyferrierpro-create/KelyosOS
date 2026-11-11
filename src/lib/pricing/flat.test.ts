import { describe, expect, it } from "vitest";

import { forfaitLine } from "./flat";
import type { RateCardLike } from "./rate-card";
import { PricingError } from "./refs";

/**
 * specs/043 T012 — famille 1 de FR-004 : le **forfait**. Une prestation à prix fixé par carte,
 * quantity = un multiple de centièmes d'unité `flat`, total = **la** règle du dépôt (`money.ts`).
 */
describe("043 T012 — forfait", () => {
  const CARTE: RateCardLike = {
    id: "k1",
    rateKind: "bill",
    familyId: "web_build",
    roleCode: null,
    rateCents: 4_500_000,
    currency: "EUR",
    unit: "flat",
    validFrom: "2026-01-01",
    validTo: null,
  };
  const PRESTATION = { id: "s1", code: "site-vitrine", title: "Site vitrine", unit: "flat" };

  it("gèle taux, unité, carte et prestation sur un forfait simple, et ne laisse pas une unité différente passer", () => {
    const ligne = forfaitLine({ service: PRESTATION, card: CARTE });
    expect(ligne).toMatchObject({
      position: 1,
      description: "Site vitrine",
      serviceId: "s1",
      rateCardId: "k1",
      cardValidFrom: "2026-01-01",
      quantityHundredths: 100,
      rateCents: 4_500_000,
      rateUnit: "flat",
      lineTotalCents: 4_500_000,
    });
    expect(ligne.resolvedFrom).toMatchObject({ rateKind: "bill", currency: "EUR", familyCode: "web_build" });

    // Deux forfaits sur la même ligne : 100 → 200 centièmes, et le total suit **la règle entière**.
    expect(forfaitLine({ service: PRESTATION, card: CARTE, unitsHundredths: 250 }).lineTotalCents).toBe(11_250_000);

    // Une carte `day` sur une prestation `flat` n'est **pas** le même objet : refus nommé, pas un
    // silencieuse conversion jour ↔ forfait.
    let attrape: unknown = null;
    try {
      forfaitLine({ service: PRESTATION, card: { ...CARTE, unit: "day" } });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).code).toBe("PRICING_INPUT_INVALID");
    expect((attrape as PricingError).details.unite_prestation).toBe("flat");
    expect((attrape as PricingError).details.unite_carte).toBe("day");
  });
});

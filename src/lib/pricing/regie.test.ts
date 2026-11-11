import { describe, expect, it } from "vitest";

import { regieLines } from "./regie";
import type { RateCardLike } from "./rate-card";

/**
 * specs/043 T012 — famille 2 de FR-004 : la **régie**, « un prix par homme et par jour » (D11),
 * c'est-à-dire jours × TJM **par rôle**, chaque jour résolu sur **la carte de la date jouée**.
 */
describe("043 T012 — régie (jours × TJM par rôle)", () => {
  const CARTE_DEV: RateCardLike = {
    id: "k-dev",
    rateKind: "bill",
    familyId: "web_build",
    roleCode: "dev",
    rateCents: 85_000,
    currency: "EUR",
    unit: "day",
    validFrom: "2026-01-01",
    validTo: "2026-07-01",
  };
  const CARTE_DEV_S2: RateCardLike = { ...CARTE_DEV, id: "k-dev-2", validFrom: "2026-07-01", validTo: null, rateCents: 90_000 };
  const CARTE_PM: RateCardLike = { ...CARTE_DEV, id: "k-pm", roleCode: "pm", rateCents: 70_000 };
  const cartes = [CARTE_DEV, CARTE_DEV_S2, CARTE_PM];

  it("compte chaque rôle à son TJM de la date, et 12,50 jours ne deviennent pas 12 ou 13", () => {
    const lignes = regieLines({
      at: "2026-03-02",
      familyId: "web_build",
      cards: cartes,
      assignments: [
        { roleCode: "dev", daysHundredths: 1_250, description: "Développement — mars" },
        { roleCode: "pm", daysHundredths: 300, description: "Pilotage — mars" },
      ],
    });
    expect(lignes).toHaveLength(2);
    // 12,50 × 850 € = 10 625 € → 1 062 500 centimes, par la règle `FLOOR((q·p+50)/100)`.
    expect(lignes[0]).toMatchObject({
      quantityHundredths: 1_250,
      rateCents: 85_000,
      rateUnit: "day",
      rateCardId: "k-dev",
      cardValidFrom: "2026-01-01",
      lineTotalCents: 1_062_500,
    });
    expect(lignes[0]!.resolvedFrom).toMatchObject({ roleCode: "dev", at: "2026-03-02" });
    // 3,00 × 700 € = 2 100 €.
    expect(lignes[1]).toMatchObject({ rateCents: 70_000, rateCardId: "k-pm", lineTotalCents: 210_000 });
    expect(lignes.map((l) => l.position)).toEqual([1, 2]);
  });

  it("la même régie jouée en juillet utilise la carte **remplacée à date**, pas celle de janvier", () => {
    const [ligne] = regieLines({
      at: "2026-08-03",
      familyId: "web_build",
      cards: cartes,
      assignments: [{ roleCode: "dev", daysHundredths: 500 }],
    });
    expect(ligne!.rateCardId).toBe("k-dev-2");
    expect(ligne!.rateCents).toBe(90_000);
    expect(ligne!.lineTotalCents).toBe(450_000);
    // Et une date **antérieure** à toute carte est un refus, pas un prix implicite.
    expect(() =>
      regieLines({
        at: "2025-12-01",
        familyId: "web_build",
        cards: cartes,
        assignments: [{ roleCode: "dev", daysHundredths: 100 }],
      }),
    ).toThrow(/RATE_CARD_ABSENT/);
  });
});

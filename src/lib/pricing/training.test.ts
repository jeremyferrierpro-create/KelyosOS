import { describe, expect, it } from "vitest";

import { trainingLines } from "./training";
import type { RateCardLike } from "./rate-card";
import { PricingError } from "./refs";

/**
 * specs/043 T014 — famille 8 de FR-004 : la **formation** (stagiaire × jour × session) et son
 * déplacement. L'unité `attendee_day` est dans la liste fermée (`erp_rate_cards_unit_chk`) parce
 * que le produit des trois facteurs **est** l'unité facturée : une carte en `day` ne chiffrerait
 * pas la même chose, et le moteur ne convertit pas silencieusement l'une en l'autre.
 */
describe("043 T014 — formation (stagiaire × jour × session, déplacement)", () => {
  const CARTE: RateCardLike = {
    id: "k-formation",
    rateKind: "bill",
    familyId: "training",
    roleCode: "trainer",
    rateCents: 350_000,
    currency: "EUR",
    unit: "attendee_day",
    validFrom: "2026-01-01",
    validTo: null,
  };

  it("multiplie les trois facteurs en centièmes d'unité, puis applique la règle d'argent du dépôt", () => {
    const lignes = trainingLines({
      card: CARTE,
      attendees: 8,
      days: 2,
      sessions: 1,
      description: "Formation ERP — groupe A",
    });
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({
      quantityHundredths: 1_600, // 8 × 2 × 1, en centièmes d'« attendee-day »
      rateCents: 350_000,
      rateUnit: "attendee_day",
      lineTotalCents: 5_600_000,
    });

    // Deux sessions du même programme = deux fois la matière, pas deux fois le taux.
    const deuxSessions = trainingLines({ card: CARTE, attendees: 8, days: 2, sessions: 2 });
    expect(deuxSessions[0]!.quantityHundredths).toBe(3_200);
    expect(deuxSessions[0]!.lineTotalCents).toBe(11_200_000);

    // Le déplacement est une **ligne distincte** en `flat`, pas un taux gonflé à la main : la trace
    // dit d'où vient chaque centime.
    const avecDeplacement = trainingLines({
      card: CARTE,
      attendees: 4,
      days: 1,
      sessions: 1,
      travelCents: 85_000,
      travelDescription: "Déplacement — train A/R",
    });
    expect(avecDeplacement).toHaveLength(2);
    expect(avecDeplacement[1]).toMatchObject({
      position: 2,
      quantityHundredths: 100,
      rateUnit: "flat",
      rateCents: 85_000,
      lineTotalCents: 85_000,
      rateCardId: null,
    });
    expect(avecDeplacement[0]!.lineTotalCents).toBe(1_400_000);
  });

  it("refuse un groupe vide, une journée vide, et un déplacement sans contournement par zéro", () => {
    for (const f of [{ attendees: 0 }, { days: 0 }, { sessions: 0 }]) {
      let attrape: unknown = null;
      try {
        trainingLines({ card: CARTE, attendees: 8, days: 2, sessions: 1, ...f });
      } catch (e) {
        attrape = e;
      }
      expect(attrape, JSON.stringify(f)).toBeInstanceOf(PricingError);
      expect((attrape as PricingError).code).toBe("PRICING_INPUT_INVALID");
    }
    // Une carte qui n'est pas en `attendee_day` n'est pas une carte de formation : refus nommé.
    expect(() => trainingLines({ card: { ...CARTE, unit: "day" }, attendees: 8, days: 2, sessions: 1 })).toThrow(
      /PRICING_INPUT_INVALID/,
    );
    // Un produit qui déborde la colonne `integer` est refusé, pas rendu en flottant
    // (999 stagiaires-journées × 9 jours × 3 500 € = 31,4 millions d'€ : hors `integer`).
    expect(() => trainingLines({ card: CARTE, attendees: 999, days: 9, sessions: 1 })).toThrow(
      /PRICING_TOTAL_OVERFLOW/,
    );
  });
});

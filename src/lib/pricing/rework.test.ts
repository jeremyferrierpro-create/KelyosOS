import { describe, expect, it } from "vitest";

import { reworkLine } from "./rework";
import { PricingError } from "./refs";

/**
 * specs/043 T013 — famille 6 de FR-004 : la **reprise / refonte**, un pourcentage de l'existant.
 *
 * Le pourcentage est un `bps` **entier** (convention mesurée : 57 occurrences de `*_bps` dans
 * `drizzle/`), et la part calculée se gèle dans la ligne comme **prix unitaire** avec quantité
 * `100` centièmes d'unité `flat`. Ce choix évite deux pièges à la fois : un `rate` en pourcentage
 * que la colonne `integer` ne sait pas stocker, et une **seconde règle d'arrondi** (D-1).
 *
 * Ce que la ligne **ne porte pas** : la base d'origine et le pourcentage qui l'ont produite. Ils
 * vivent dans `erp_pricing_traces.inputs_json` (la trace de la version, `engine.ts`) — la ligne gèle
 * le **montant**, la trace gèle le **calcul**. Une ligne qui répéterait sa matière en texte serait
 * une seconde vérité, et la première chose à dériver.
 */
describe("043 T013 — reprise / refonte (pourcentage de l'existant)", () => {
  const EXISTANT = 4_500_000; // 45 000 € déjà chiffrés (la « matière » mesurée d'un devis d'origine)

  it("rend la part exacte en bps ; la matière (base et pourcentage) reste dans la trace de la version", () => {
    const reprise = reworkLine({ baseTotalCents: EXISTANT, percentBps: 3_500, description: "Reprise du socle" });
    expect(reprise).toMatchObject({
      quantityHundredths: 100,
      rateCents: 1_575_000, // 35 % de 45 000 €
      rateUnit: "flat",
      lineTotalCents: 1_575_000,
      rateCardId: null,
      serviceId: null,
    });
    expect(reprise.description).toBe("Reprise du socle");
    // Une **refonte** (plus que l'existant) est un nombre, pas une absurdité : 150 % se calcule.
    expect(reworkLine({ baseTotalCents: EXISTANT, percentBps: 15_000, description: "Refonte" }).lineTotalCents).toBe(6_750_000);
    // Et le plus petit pourcentage qui existe — 1 bps sur une base de 45 000 € — garde la
    // demi-supériorité de la règle unique : FLOOR((4 500 000 × 1 + 5 000) / 10 000) = 450.
    expect(reworkLine({ baseTotalCents: EXISTANT, percentBps: 1, description: "Reprise" }).lineTotalCents).toBe(450);
  });

  it("refuse 0 bps, un pourcentage négatif, un pourcentage déraisonnable et une base hors colonne", () => {
    for (const mauvaise of [0, -100, 1_000_001]) {
      let attrape: unknown = null;
      try {
        reworkLine({ baseTotalCents: EXISTANT, percentBps: mauvaise, description: "Reprise" });
      } catch (e) {
        attrape = e;
      }
      expect(attrape, `percentBps=${mauvaise}`).toBeInstanceOf(PricingError);
      expect((attrape as PricingError).code).toBe("PRICING_INPUT_INVALID");
    }
    // Une base hors `integer` n'est pas une reprise : c'est un devis qui ne s'écrirait pas.
    expect(() => reworkLine({ baseTotalCents: 2_147_483_648, percentBps: 3_500, description: "Reprise" })).toThrow(/PRICING_INPUT_INVALID/);
    // Une part dont le **produit** déborde la colonne est refusée par le même vocabulaire (money.ts).
    expect(() => reworkLine({ baseTotalCents: 2_147_483_647, percentBps: 100_000, description: "Reprise" })).toThrow(
      /PRICING_TOTAL_OVERFLOW/,
    );
  });
});

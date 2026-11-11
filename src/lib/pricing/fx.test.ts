import { describe, expect, it } from "vitest";

import { convertCents, type FxRateRow } from "./fx";
import { PricingError } from "./refs";

/**
 * specs/043 T015 — famille 10 de FR-004 : le **multi-devises**, avec un change **apporté**
 * (décision **D-6** de l'unité).
 *
 * Le taux n'est **jamais** inventé : pas de `1` implicite, pas de connecteur, pas d'arrondi caché.
 * La colonne mesurée `erp_fx_rates.rate_millionths` (`integer`, `CHECK > 0`, migration `0031`)
 * porte six **décimales entières** — un change n'est pas un flottant binaire. Un couple de devises
 * absent, ou absent **à la date jouée**, est un refus nommé (`FX_RATE_ABSENT`) : un devis en XAF
 * converti au hasard serait une facture fausse, pas un devis approximatif.
 */
const TAUX_XAF: FxRateRow = {
  fromCurrency: "EUR",
  toCurrency: "XAF",
  rateMillionths: 655_957,
  validOn: "2026-10-01",
  source: "banque_de_france",
};

describe("043 T015 — change apporté, refus nommé", () => {
  it("convertit par le millionième apporté, à la date, et rend le taux utilisé dans la trace", () => {
    const rendu = convertCents({ amountCents: 100_000, from: "EUR", to: "XAF", at: "2026-10-15", rates: [TAUX_XAF] });
    // 100 000 × 655 957 / 1 000 000 = 65 595,7 → demi-supériorité de la règle unique → 65 596.
    expect(rendu.amountCents).toBe(65_596);
    expect(rendu.rateUsed).toMatchObject({ rateMillionths: 655_957, source: "banque_de_france", validOn: "2026-10-01" });

    // La **même** devise n'est pas un change inventé : c'est l'identité, et elle est **dite**.
    const identite = convertCents({ amountCents: 100_000, from: "EUR", to: "EUR", at: "2026-10-15", rates: [] });
    expect(identite).toEqual({ amountCents: 100_000, rateUsed: expect.objectContaining({ rateMillionths: 1_000_000, source: "même_devise" }) });

    // Un change **postérieur** à la date jouée n'est pas encore applicable : le taux en vigueur est
    // le plus récent **antérieur ou égal** à `at`.
    const rendu2 = convertCents({
      amountCents: 100_000,
      from: "EUR",
      to: "XAF",
      at: "2026-09-30",
      rates: [TAUX_XAF, { ...TAUX_XAF, rateMillionths: 655_000, validOn: "2026-01-01" }],
    });
    expect(rendu2.rateUsed.rateMillionths).toBe(655_000);
    expect(rendu2.amountCents).toBe(65_500);
  });

  it("refuse nommément un couple absent, un taux nul, et ne remonte jamais à 1 par confort", () => {
    let attrape: unknown = null;
    try {
      convertCents({ amountCents: 100_000, from: "EUR", to: "USD", at: "2026-10-15", rates: [TAUX_XAF] });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).code).toBe("FX_RATE_ABSENT");
    expect((attrape as PricingError).details.from).toBe("EUR");
    expect((attrape as PricingError).details.to).toBe("USD");
    expect((attrape as PricingError).message).not.toMatch(/1_000_000|1000000/); // jamais un taux de secours

    // Pas davantage le **sens inverse** s'il n'est pas apporté : `XAF → EUR` est un autre couple.
    expect(() => convertCents({ amountCents: 100_000, from: "XAF", to: "EUR", at: "2026-10-15", rates: [TAUX_XAF] })).toThrow(
      /FX_RATE_ABSENT/,
    );
    // Un taux à 0 (ou négatif) ne passe pas, même s'il est « en base » : c'est la colonne qui le dit.
    expect(() =>
      convertCents({ amountCents: 100_000, from: "EUR", to: "XAF", at: "2026-10-15", rates: [{ ...TAUX_XAF, rateMillionths: 0 }] }),
    ).toThrow(/PRICING_INPUT_INVALID/);
    // Une devise hors `^[A-Z]{3}$` (longueur mesurée en base) est une entrée invalide, pas une donnée.
    expect(() =>
      convertCents({ amountCents: 100_000, from: "euro", to: "XAF", at: "2026-10-15", rates: [TAUX_XAF] }),
    ).toThrow(/PRICING_INPUT_INVALID/);
  });
});

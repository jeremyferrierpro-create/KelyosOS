import { describe, expect, it } from "vitest";

import { applyVat, resolveTaxRate } from "./vat";
import type { CountryPackRow, TaxRateRow } from "./vat";
import { PricingError } from "./refs";

/**
 * specs/043 T014 — famille 9 de FR-004 : la **TVA par pack pays**.
 *
 * Ce module **n'invente aucun taux** et n'en redessine aucun : il **lit** les lignes de
 * `ref_tax_rates` et `ref_country_packs` que `specs/027` a déjà posées et sourcées
 * (`drizzle/0022_party_and_seller.sql:350` et `:276`), colonnes par colonnes. Trois faits mesurés
 * commandent le refus :
 *  - `ref_country_packs.status` est `complete | partial | absent`, et le commentaire de la migration
 *    dit de `partial` qu'il est **« émission interdite »** ;
 *  - `ref_tax_rates` porte `effective_from` / `effective_to` : une réforme crée une **nouvelle ligne**
 *    et ferme l'ancienne — le taux d'un document se relit **à sa date**, pas à la date du jour ;
 *  - `rate_bps` est un entier : 2 000 = 20 %, jamais `0.2` stocké ailleurs en flottant.
 */
const TAUX_FR_2026: TaxRateRow = {
  countryCode: "FR",
  kind: "standard",
  rateBps: 2_000,
  label: "Taux normal",
  effectiveFrom: "2025-01-01",
  effectiveTo: null,
  sourceUrl: "https://www.legifrance.gouv.fr/",
  verifiedOn: "2026-10-30",
};
// **Deux fixtures de date**, pas une affirmation sur la France : la seconde illustre la réforme
// (nouvelle ligne + ancienne fermée), exactement la forme que le commentaire de `0022` impose.
const TAUX_FR_2024: TaxRateRow = {
  ...TAUX_FR_2026,
  rateBps: 1_500,
  label: "Taux normal (2014)",
  effectiveFrom: "2014-01-01",
  effectiveTo: "2024-12-31",
};
const PACK_FR: CountryPackRow = { countryCode: "FR", currency: "EUR", status: "complete" };

describe("043 T014 — TVA : un taux lu, jamais un taux supposé", () => {
  it("résout le taux **à la date du document**, et l'applique par la règle d'argent du dépôt", () => {
    const present = resolveTaxRate({
      rates: [TAUX_FR_2024, TAUX_FR_2026],
      pack: PACK_FR,
      country: "FR",
      at: "2026-03-02",
    });
    expect(present).toMatchObject({ rateBps: 2_000, kind: "standard", label: "Taux normal" });
    expect(present.sourceUrl).toBe("https://www.legifrance.gouv.fr/");

    // Le même pays, une date **avant** 2025 : c'est l'autre ligne, pas la plus récente.
    expect(
      resolveTaxRate({ rates: [TAUX_FR_2024, TAUX_FR_2026], pack: PACK_FR, country: "FR", at: "2024-06-01" }).rateBps,
    ).toBe(1_500);

    expect(applyVat({ subtotalCents: 100_000, taxBps: 2_000 })).toEqual({ taxCents: 20_000, totalCents: 120_000 });
    // Une base qui ne se divise pas proprement : FLOOR((200 002 000 + 5 000) / 10 000) = 20 000
    // (la demi-supériorité de la règle unique, pas un arrondi « au-dessus » décidé à la volée).
    expect(applyVat({ subtotalCents: 100_001, taxBps: 2_000 }).taxCents).toBe(20_000);
    expect(applyVat({ subtotalCents: 100_000, taxBps: 0 })).toEqual({ taxCents: 0, totalCents: 100_000 });
  });

  it("refuse nommément : pays sans ligne, pack `partial` ou `absent`, date hors validité — jamais 2 000 par défaut", () => {
    let attrape: unknown = null;
    try {
      resolveTaxRate({ rates: [TAUX_FR_2026], pack: { countryCode: "BE", currency: "EUR", status: "complete" }, country: "BE", at: "2026-01-01" });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).code).toBe("TAX_RATE_ABSENT");
    expect((attrape as PricingError).details.country).toBe("BE");

    for (const statut of ["partial", "absent"] as const) {
      expect(
        () => resolveTaxRate({ rates: [TAUX_FR_2026], pack: { countryCode: "FR", currency: "EUR", status: statut }, country: "FR", at: "2026-01-01" }),
        `pack ${statut}`,
      ).toThrow(/TAX_PACK_INCOMPLETE/);
    }
    // 2027 : la ligne 2026 est fermée par une réforme qui n'est **pas** encore entrée → refus daté.
    expect(() =>
      resolveTaxRate({
        rates: [{ ...TAUX_FR_2026, effectiveTo: "2026-12-31" }],
        pack: PACK_FR,
        country: "FR",
        at: "2027-02-01",
      }),
    ).toThrow(/TAX_RATE_ABSENT/);
    // Et `applyVat` refuse un taux hors colonne (le moteur ne « corrige » pas un 12 000 en 2 000).
    expect(() => applyVat({ subtotalCents: 100_000, taxBps: 12_000 })).toThrow(/PRICING_INPUT_INVALID/);
  });
});

import { describe, expect, it } from "vitest";

import { BPS_FULL, MARGIN_BPS_REFUSED, PricingError } from "./refs";
import { marginBpsFromPrice, priceFromTargetMargin } from "./margin";

/**
 * specs/043 (P067 / C-122) T011 — la **marge**, dans les deux sens (FR-004, famille 4).
 *
 * La marge est **sur le prix de vente**, en points de base : `m = (prix − coût) × 10 000 / prix`.
 * C'est la convention mesurée du dépôt (`*_bps` en entier, 57 occurrences, TVA écrite
 * `tax_bps IN (0, 550, 1000, 2000)` dans `drizzle/0024`) — pas une marge « sur coût », qui
 * donnerait un autre nombre pour le même devis.
 *
 * Deux choix d'arrondi, **assumés dans un sens** et dits : le prix se **plafonne**
 * (`FLOOR((N + D − 1) / D)`, jamais en dessous de la cible — arrondir à la baisse serait perdre de
 * la marge silencieusement) et la marge constatée se **planchonne** (jamais revendiquer un point de
 * marge qui n'est pas là). La borne `10 000 bps` n'est pas une préférence : `margin_bps` est écrit
 * `BETWEEN 0 AND 9999` en base (`erp_price_versions_margin_chk`, `erp_service_families_margin_chk`),
 * donc un calcul qui y tombe produirait un `23514` à l'écran. Le moteur refuse **avant**.
 */
describe("043 T011 — marge cible → prix, prix → marge, et le refus de 10 000 bps", () => {
  it("cible → prix puis prix → marge se relit sans perdre de marge, et la borne est refusée des deux côtés", () => {
    expect(BPS_FULL).toBe(10_000);
    expect(MARGIN_BPS_REFUSED).toBe(10_000);

    // 42 000 € de coût, marge cible 3 400 bps → 42 000 × 10 000 / 6 600 = 6 363 636,36… → plafonné.
    const prix = priceFromTargetMargin(4_200_000, 3_400);
    expect(prix).toBe(6_363_637);
    expect(marginBpsFromPrice(prix, 4_200_000)).toBe(3_400);

    for (const cible of [0, 500, 3_000, 5_000, 9_000]) {
      const p = priceFromTargetMargin(1_000_000, cible);
      const realisee = marginBpsFromPrice(p, 1_000_000);
      expect(realisee, `cible ${cible} bps`).not.toBeNull();
      expect(realisee!, `la marge réalisée ne descend jamais sous la cible (${cible})`).toBeGreaterThanOrEqual(cible);
      expect(realisee! - cible).toBeLessThanOrEqual(1);
    }

    // La marge **demandée** à 10 000 bps (et au-delà, et négative) est refusée avant tout calcul.
    for (const mauvaise of [10_000, 12_000, -1]) {
      let attrape: unknown = null;
      try {
        priceFromTargetMargin(1_000_000, mauvaise);
      } catch (e) {
        attrape = e;
      }
      expect(attrape, `cible ${mauvaise} bps`).toBeInstanceOf(PricingError);
      expect((attrape as PricingError).code).toBe("MARGIN_FULL_REFUSED");
    }
    // Un prix **légitime mais hors colonne `integer`** est refusé, pas approximé.
    expect(() => priceFromTargetMargin(1_000_000, 9_999)).toThrow(/PRICING_TOTAL_OVERFLOW/);
    // Et le **prix nul** ne se laisse pas diviser : c'est une marge infinie déguisée.
    expect(() => marginBpsFromPrice(0, 1_000)).toThrow(/MARGIN_FULL_REFUSED/);
  });

  it("un calcul qui **tombe** sur 10 000 bps est refusé ; une vente à perte n'a pas de marge portée", () => {
    // coût = 0 ⟹ marge = 10 000 exactement : la colonne bornée refuserait l'écriture (`23514`).
    expect(() => marginBpsFromPrice(500_00, 0)).toThrow(/MARGIN_FULL_REFUSED/);
    // Le **négatif** en coût est une entrée invalide, pas une marge de plus de 100 %.
    expect(() => marginBpsFromPrice(500_00, -1)).toThrow(/PRICING_INPUT_INVALID/);
    // Une vente à perte : `margin_bps` est **nullable** en base, et le moteur la rend `null` —
    // il n'invente ni 0 (une marge de 0 prétendrait un prix = coût) ni un négatif hors borne.
    expect(marginBpsFromPrice(100, 200)).toBeNull();
    // Entrées hors colonne / non entières : refusées par le vocabulaire commun du moteur.
    expect(() => priceFromTargetMargin(2_147_483_648, 3_000)).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => marginBpsFromPrice(1.5, 1)).toThrow(/PRICING_INPUT_INVALID/);
  });
});

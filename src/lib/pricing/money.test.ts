import { describe, expect, it } from "vitest";

import { DB_INTEGER_MAX, ROUNDING_RULE_SQL, lineTotalCents, sumCents } from "./money";
import { PricingError } from "./refs";

/**
 * specs/043 (P067 / C-122) T009 — **la** règle d'arrondi du dépôt (décision **D-1**).
 *
 * La règle n'est pas inventée ici : elle est **mesurée** deux fois, en base.
 * `drizzle/0025_en16931_full.sql` écrit `erp_document_lines_rounding_chk` et `drizzle/0031` recopie
 * la **même** expression pour `erp_price_version_lines`. Un second arrondi dans ce dépôt serait un
 * second moteur que personne ne regarde tourner — d'où un seul endroit qui arrondit, et des tests
 * qui **cassent** si on y touche (SC-002).
 */
describe("043 T009 — lineTotalCents applique FLOOR((q·p + 50) / 100), à l'octet près la règle de la base", () => {
  it("rend exactement ce que rend la contrainte SQL sur les cas mesurés (demi-supériorité incluse)", () => {
    expect(ROUNDING_RULE_SQL).toBe('FLOOR(("quantity_hundredths"::bigint * "unit_price_cents" + 50) / 100)::integer');

    const cas: Array<[quantite: number, prix: number, attendu: number, motif: string]> = [
      // `q` est en **centièmes d'unité** : 150 = 1,50 jour, 12 500 = 125,00 jours.
      [150, 85_000, 127_500, "1,5 jour à 850 €"],
      [12_500, 85_000, 10_625_000, "125 jours à 850 €"],
      // Le cas qui **mord** : `FLOOR(q·p/100)` sec (un arrondi « vers le bas ») rendrait 0 ici.
      [1, 50, 1, "un centième d'unité à 0,50 € : le +50 est la moitié, pas un bruit"],
      [3, 50, 2, "3 × 0,50 = 1,5 → 2 (demi-supériorité, pas d'aller-retour flottant)"],
      // Le cas qui mord dans l'autre sens : un `Math.round` naïf sur un négatif arrondit vers +∞.
      [1, 1, 0, "un centième à 0,01 € → 0, mais par la règle entière"],
      [100, 0, 0, "quantité réelle, taux à zéro : 0, pas un refus (une carte à 0 se lit 0)"],
      [1, 10_000_000, 100_000, "1 centième × 100 000 € = 1 000 €"],
    ];
    for (const [q, p, attendu, motif] of cas) {
      expect(lineTotalCents(q, p), motif).toBe(attendu);
    }
  });

  it("refuse nommément ce que la base refuserait aussi (quantité ≤ 0, taux < 0, entrées non entières)", () => {
    const refusables: Array<[number, number, string]> = [
      [0, 85_000, "PRICING_INPUT_INVALID"],
      [-150, 85_000, "PRICING_INPUT_INVALID"],
      [150, -1, "PRICING_INPUT_INVALID"],
      [1.5, 85_000, "PRICING_INPUT_INVALID"],
      [150, 2.25, "PRICING_INPUT_INVALID"],
      [Number.NaN, 85_000, "PRICING_INPUT_INVALID"],
      [Number.POSITIVE_INFINITY, 85_000, "PRICING_INPUT_INVALID"],
    ];
    for (const [q, p, code] of refusables) {
      let attrape: unknown = null;
      try {
        lineTotalCents(q, p);
      } catch (e) {
        attrape = e;
      }
      expect(attrape, `q=${q} p=${p} aurait dû être refusé`).toBeInstanceOf(PricingError);
      expect((attrape as PricingError).code).toBe(code);
    }
    // Le taux à zéro **est** admis (une carte à 0 centime est une donnée, pas une absurdité) :
    // ce que la base refuse, c'est une quantité nulle ou négative (`erp_document_lines_quantity_chk`).
    expect(lineTotalCents(150, 0)).toBe(0);
  });

  it("refuse PRICING_TOTAL_OVERFLOW au lieu de rendre un flottant approximatant un entier de `integer`", () => {
    // Un produit au-dessus de 2⁵³ n'est **plus** exactement représentable en double : un implémentation
    // « Math.round(q * p / 100) » rendrait silencieusement une valeur approximative dans une colonne
    // `integer`. La règle du dépôt borne aussi la sortie : `line_total_cents` est `integer`.
    expect(DB_INTEGER_MAX).toBe(2_147_483_647);
    expect(() => lineTotalCents(2_147_483_647, 2_147_483_647)).toThrow(/PRICING_TOTAL_OVERFLOW/);
    expect(() => lineTotalCents(2_147_483_647, 2_147_483_647)).toThrow(PricingError);

    // La limite est **tendue** : le plus grand couple dont la sortie tient dans `integer`.
    // 2 147 483 647 = FLOOR((q·p + 50)/100) ⟹ q·p ≤ 214 748 364 650.
    expect(lineTotalCents(2_147_483_647, 100)).toBe(2_147_483_647);
    let attrape: unknown = null;
    try {
      lineTotalCents(2_147_483_647, 101);
    } catch (e) {
      attrape = e;
    }
    expect((attrape as PricingError).code).toBe("PRICING_TOTAL_OVERFLOW");
  });

  it("sumCents refuse un total de lignes qui déborde la colonne (une addition ne s'évapore pas)", () => {
    expect(sumCents([1, 2, 3])).toBe(6);
    expect(sumCents([])).toBe(0);
    expect(() => sumCents([DB_INTEGER_MAX, 1])).toThrow(/PRICING_TOTAL_OVERFLOW/);
    expect(() => sumCents([DB_INTEGER_MAX + 1])).toThrow(/PRICING_INPUT_INVALID/);
  });
});

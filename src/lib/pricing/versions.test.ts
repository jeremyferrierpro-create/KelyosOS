import { describe, expect, it } from "vitest";

import { assertEditable, assertTarget, nextVersionNumber, assertCurrencyCode } from "./versions";

/**
 * specs/043 T015 — famille 5 de FR-004 : les **versions de prix**.
 *
 * La table est dessinée pour deux règles écrites dans `0031` :
 *  - `number >= 1` et les index partiels `…_deal_number_unique` / `…_document_number_unique` :
 *    une version se **suit**, elle ne se remplace pas dans le numéro ;
 *  - `status IN ('draft','issued')` : une version **émise** est une copie gelée (invariant 6), donc
 *    elle n'est plus réécrivable — c'est la ligne de démarcation entre « chiffrer » et « facturer ».
 *
 * `deal_id` et `document_id` sont ***nullables** en base (une version naît avant d'être rattachée) ;
 * les **deux à la fois** est refusé par le moteur, comme écrit dans l'en-tête de la table, parce que
 * deux parents veulent dire deux historiques de numérotation pour une même copie.
 */
describe("043 T015 — versions : numéro, cible, gel", () => {
  it("poursuit la numérotation par max+1, y compris après un trou", () => {
    expect(nextVersionNumber([])).toBe(1);
    expect(nextVersionNumber([1, 2, 3])).toBe(4);
    // Un trou (version retirée en brouillon) ne se rebouche **pas** : le numéro est une trace.
    expect(nextVersionNumber([1, 2, 5])).toBe(6);
    // `expect(…)()` et non `expect(…)` : l'appel **dans** l'argument jetterait avant l'assertion.
    expect(() => nextVersionNumber([2_147_483_647])).toThrow(/PRICING_TOTAL_OVERFLOW/);
  });

  it("refuse une cible double, accepte une cible unique ou aucune, et refuse un brouillon émis", () => {
    expect(assertTarget({ dealId: "d1", documentId: null })).toEqual({ ok: true });
    expect(assertTarget({ dealId: null, documentId: "doc1" })).toEqual({ ok: true });
    expect(assertTarget({ dealId: null, documentId: null })).toEqual({ ok: true });

    let attrape: unknown = null;
    try {
      assertTarget({ dealId: "d1", documentId: "doc1" });
    } catch (e) {
      attrape = e;
    }
    expect((attrape as Error).message).toMatch(/PRICE_VERSION_TARGET_AMBIGUOUS/);

    expect(assertEditable({ status: "draft" })).toEqual({ ok: true });
    expect(() => assertEditable({ status: "issued" })).toThrow(/PRICE_VERSION_ISSUED/);
    // Le statut est une liste fermée (D-7) : « sent » n'existe pas, et ne doit pas passer.
    expect(() => assertEditable({ status: "sent" })).toThrow(/PRICING_INPUT_INVALID/);
  });

  it("exige une monnaie au format de la base (`^[A-Z]{3}$`), pas un label humain", () => {
    expect(assertCurrencyCode("EUR")).toBe("EUR");
    expect(assertCurrencyCode("XAF")).toBe("XAF");
    expect(() => assertCurrencyCode("eur")).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => assertCurrencyCode("EURO")).toThrow(/PRICING_INPUT_INVALID/);
    expect(() => assertCurrencyCode("EU")).toThrow(/PRICING_INPUT_INVALID/);
  });
});

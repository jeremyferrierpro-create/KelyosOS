import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { PRICE_ENGINE_VERSION, canonicalJson, computePriceVersion } from "./engine";
import { lineTotalCents } from "./money";
import type { PricingLine } from "./refs";
import type { RateCardLike } from "./rate-card";
import { PricingError } from "./refs";

/**
 * specs/043 T016 (FR-003) — l'assemblage **déterministe**, et sa **trace re-calculable**.
 *
 * Un prix n'est pas seulement un nombre : c'est un nombre **rejouable**. D'où trois exigences
 * tenues par ce test :
 *  1. **même entrée → même sortie** (aucune horloge, aucun aléa, aucun ordre de map) ;
 *  2. la trace **nomme** les cartes utilisées, avec leur `valid_from` (D14 : une carte se remplace
 *     à compter d'une date, donc « le prix du jour » n'a pas de sens sans cette date) ;
 *  3. l'**empreinte** est une SHA-256 du contenu canonique — la colonne `erp_pricing_traces.digest`
 *     est `char(64) NOT NULL` avec `CHECK digest ~ '^[0-9a-f]{64}$'` (mesuré dans `0031`).
 *
 * Le hash arrive **par injection** : le module ne importe aucun `node:` (la garde
 * `absence-io.test.ts` le vérifie fichier par fichier), et c'est le serveur qui apporte
 * `createHash`. C'est le patron déjà validé des modules purs de ce dépôt (résolveur injecté,
 * `src/lib/settings/write-keys.ts`).
 */
const sha256 = (payload: string) => createHash("sha256").update(payload, "utf8").digest("hex");

const CARTE_DEV: RateCardLike = {
  id: "k-dev",
  rateKind: "bill",
  familyId: "web_build",
  roleCode: "dev",
  rateCents: 85_000,
  currency: "EUR",
  unit: "day",
  validFrom: "2026-01-01",
  validTo: null,
};
const CARTE_DEV_COUT: RateCardLike = { ...CARTE_DEV, id: "k-dev-cost", rateKind: "cost", rateCents: 42_000 };

function ligne(card: RateCardLike, daysHundredths = 1_250, position = 1): PricingLine {
  return {
    position,
    description: `Développement — ${card.rateKind}`,
    serviceId: "s1",
    rateCardId: card.id,
    cardValidFrom: card.validFrom,
    quantityHundredths: daysHundredths,
    rateCents: card.rateCents,
    rateUnit: card.unit,
    lineTotalCents: lineTotalCents(daysHundredths, card.rateCents),
  };
}

describe("043 T016 — engine.ts est déterministe et laisse une trace rejouable", () => {
  it("même entrée → même empreinte ; une carte changée → empreinte changée ; les totaux se recomposent", () => {
    expect(PRICE_ENGINE_VERSION).toBe("pricing-1");

    const entree = {
      lines: [ligne(CARTE_DEV)],
      currency: "EUR",
      taxBps: 2_000,
      costLines: [ligne(CARTE_DEV_COUT, 1_250, 1)],
      cards: [CARTE_DEV, CARTE_DEV_COUT],
      inputs: { at: "2026-03-02", familyCode: "web_build", items: [{ roleCode: "dev", daysHundredths: 1_250 }] },
      hash: sha256,
    };

    const premier = computePriceVersion(entree);
    const second = computePriceVersion(entree);

    expect(premier.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(second.digest).toBe(premier.digest);
    expect(premier.totals).toEqual(second.totals);

    // Les totaux : 12,5 j × 850 € = 10 625 € HT ; TVA 20 % = 2 125 € ; TTC 12 750 €.
    expect(premier.lines[0]!.lineTotalCents).toBe(1_062_500);
    expect(premier.totals).toMatchObject({
      subtotalCents: 1_062_500,
      taxBps: 2_000,
      taxCents: 212_500,
      totalCents: 1_275_000,
      currency: "EUR",
    });
    // Coût interne 12,5 j × 420 € = 5 250 € → marge (10 625 − 5 250) / 10 625 = 50 588 bps (planchonnée).
    expect(premier.totals.costCents).toBe(525_000);
    expect(premier.totals.marginBps).toBe(5_058);

    // **Une seule** unité changée dans la carte utilisée change l'empreinte : la trace est une
    // empreinte du **calcul**, pas un compteur de lignes.
    const carteChangee = { ...entree, lines: [ligne({ ...CARTE_DEV, rateCents: 85_001 })] };
    expect(computePriceVersion(carteChangee).digest).not.toBe(premier.digest);

    // Et l'ordre des **clés** de l'entrée ne change pas l'empreinte (le JSON est canonisé).
    expect(
      computePriceVersion({
        ...entree,
        inputs: { items: [{ daysHundredths: 1_250, roleCode: "dev" }], familyCode: "web_build", at: "2026-03-02" },
      } as typeof entree).digest,
    ).toBe(premier.digest);

    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
    expect(canonicalJson([1, [2, 3]])).toBe("[1,[2,3]]");

    // La trace porte ce que FR-003 exige : prestation, carte **avec sa `valid_from`**, version du
    // moteur, règle d'arrondi.
    expect(premier.trace.engineVersion).toBe(PRICE_ENGINE_VERSION);
    expect(premier.trace.roundingRule).toContain("FLOOR((");
    expect(premier.trace.cards.map((c) => c.id)).toEqual(["k-dev", "k-dev-cost"]);
    expect(premier.trace.lines[0]).toMatchObject({ serviceId: "s1", cardValidFrom: "2026-01-01" });

    // Un hash qui ne rend pas une empreinte de 64 hex est **refusé** (la colonne le refuserait) : le
    // refus porte le **nom de la contrainte**, dans le champ que la route rend à l'écran.
    let attrape: unknown = null;
    try {
      computePriceVersion({ ...entree, hash: () => "zz" });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(PricingError);
    expect((attrape as PricingError).code).toBe("PRICING_INPUT_INVALID");
    expect((attrape as PricingError).details.contrainte).toBe("erp_pricing_traces_digest_chk");
    expect((attrape as PricingError).details.champ).toBe("digest");
    // Une ligne vide n'est pas un devis à 0 € : c'est une entrée incomplète, refusée nommément.
    expect(() => computePriceVersion({ ...entree, lines: [] })).toThrow(/PRICING_INPUT_INVALID/);
  });
});

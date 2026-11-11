import { describe, expect, it } from "vitest";

import { PricingError } from "./refs";
import {
  assertCardMutation,
  cardScopeKey,
  findCardOverlap,
  replaceCardAsOf,
  resolveCardAt,
  rangesOverlap,
  type RateCardLike,
} from "./rate-card";

/**
 * specs/043 (P067 / C-122) T010 — les cartes de taux **versionnées par date de départ**
 * (décisions **D14** du propriétaire, **D-3** et **D-3bis** de l'unité).
 *
 * La forme de la garde est **mesurée**, pas supposée : `log/v6-probe-exclusion.log` a rendu que
 * `btree_gist 1.8` s'installe et que l'`EXCLUDE USING gist` scopé mord (`23P01`), **mais** que
 * l'index partiel `WHERE valid_to IS NULL` **accepte deux périodes fermées qui se chevauchent**.
 * D'où **deux** gardes : la contrainte en base, et ce module, qui voit ce que la base ne voit pas
 * (précédent tenu : `isLegalRate()`, feature 027 — « un `CHECK` ne voit pas les autres lignes »).
 * `valid_to` est **exclusif** : la période est `daterange(valid_from, valid_to, '[)')`, mesuré dans
 * le `CHECK` de `0031`.
 */

const CARTE_DEV_2026: RateCardLike = {
  id: "c1",
  rateKind: "bill",
  familyId: "web_build",
  roleCode: "dev",
  rateCents: 85_000,
  currency: "EUR",
  unit: "day",
  validFrom: "2026-01-01",
  validTo: null,
};

const CARTE_DEV_2026_COUT: RateCardLike = { ...CARTE_DEV_2026, id: "c2", rateKind: "cost", rateCents: 42_000 };
const CARTE_PMB: RateCardLike = { ...CARTE_DEV_2026, id: "c3", roleCode: "pm", rateCents: 70_000 };

describe("043 T010 — une carte ne se modifie pas, elle se remplace à compter d'une date", () => {
  it("deux cartes actives au même (kind, famille, rôle) sur une période qui se chevauche sont REFUSÉES, nommément", () => {
    const chevauchee: RateCardLike = {
      ...CARTE_DEV_2026,
      id: "c9",
      validFrom: "2026-06-01",
      validTo: "2026-09-01",
    };
    const conflit = findCardOverlap([CARTE_DEV_2026], chevauchee);
    expect(conflit).not.toBeNull();
    expect(conflit!.carte.id).toBe("c9");

    let attrape: unknown = null;
    try {
      resolveCardAt(
        [
          CARTE_DEV_2026,
          { ...CARTE_DEV_2026, id: "c10", validFrom: "2026-01-01", validTo: null, rateCents: 90_000 },
        ],
        { at: "2026-05-01", rateKind: "bill", familyId: "web_build", roleCode: "dev" },
      );
    } catch (e) {
      attrape = e;
    }
    expect(attrape, "deux cartes ouvertes du même scope = le moteur ne choisit pas tout seul").toBeInstanceOf(
      PricingError,
    );
    expect((attrape as PricingError).code).toBe("RATE_CARD_OVERLAP");
    expect((attrape as PricingError).message).toMatch(/2026-01-01/);

    // Ce qui **n'est pas** le même scope ne chevauche pas : un autre rôle, une autre famille,
    // un autre `kind` — la mesure du `cardScopeKey` est ce que la contrainte SQL compare aussi.
    expect(findCardOverlap([CARTE_DEV_2026], CARTE_PMB)).toBeNull();
    expect(findCardOverlap([CARTE_DEV_2026], CARTE_DEV_2026_COUT)).toBeNull();
    // Un **taux** différent n'est pas un scope différent : seule la triplette (kind, famille, rôle)
    // entre en clé — exactement les colonnes que l'index partiel de `0031` compare.
    const carteMemeScopeAutreTaux: RateCardLike = { ...CARTE_DEV_2026, rateCents: 1 };
    expect(cardScopeKey(carteMemeScopeAutreTaux)).toBe(cardScopeKey(CARTE_DEV_2026));
  });

  it("le remplacement À COMPTER D'UNE date est accepté (bord `[)` : l'exclusion porte sur la frontière)", () => {
    const suivante: RateCardLike = { ...CARTE_DEV_2026, id: "c4", validFrom: "2026-07-01", rateCents: 90_000 };
    // Sans clôture, l'ancienne carte est encore ouverte le 2026-07-01 : le **remplacement** la ferme
    // exactement à la date de départ de la nouvelle — et ne touche à rien d'autre (D-3bis).
    expect(findCardOverlap([CARTE_DEV_2026], suivante)).not.toBeNull();
    const apres = replaceCardAsOf([CARTE_DEV_2026], CARTE_DEV_2026.id, suivante);
    expect(apres.close.validTo).toBe("2026-07-01");
    expect(apres.close.rateCents).toBe(85_000);
    expect(apres.cartes).toHaveLength(2);
    expect(findCardOverlap(apres.cartes, suivante)).toBeNull();

    // Adjacentes bord-à-bord : aucune intersection.
    expect(
      rangesOverlap({ validFrom: "2026-01-01", validTo: "2026-07-01" }, { validFrom: "2026-07-01", validTo: null }),
    ).toBe(false);
    expect(
      resolveCardAt(apres.cartes, { at: "2026-08-01", rateKind: "bill", familyId: "web_build", roleCode: "dev" })
        .rateCents,
    ).toBe(90_000);
    expect(
      resolveCardAt(apres.cartes, { at: "2026-03-01", rateKind: "bill", familyId: "web_build", roleCode: "dev" })
        .rateCents,
    ).toBe(85_000);
  });

  it("modifier le taux, la monnaie, l'unité ou la date de départ d'une carte existante est REFUSÉ (D-3bis)", () => {
    const champs: Array<[Partial<RateCardLike>, string]> = [
      [{ rateCents: 86_000 }, "rateCents"],
      [{ currency: "USD" }, "currency"],
      [{ unit: "hour" }, "unit"],
      [{ validFrom: "2026-02-01" }, "validFrom"],
      [{ rateKind: "cost" }, "rateKind"],
      [{ familyId: "consulting" }, "familyId"],
      [{ roleCode: "pm" }, "roleCode"],
    ];
    for (const [patch, champ] of champs) {
      let attrape: unknown = null;
      try {
        assertCardMutation(CARTE_DEV_2026, patch);
      } catch (e) {
        attrape = e;
      }
      expect(attrape, `${champ} ne doit pas être modifiable`).toBeInstanceOf(PricingError);
      expect((attrape as PricingError).code).toBe("RATE_CARD_IMMUTABLE");
      expect((attrape as PricingError).details.champ).toBe(champ);
    }

    // **Seule** écriture admise sur une carte existante : fermer la période ouverte.
    expect(assertCardMutation(CARTE_DEV_2026, { validTo: "2026-07-01" })).toEqual({
      carte: { ...CARTE_DEV_2026, validTo: "2026-07-01" },
      cloture: true,
    });
    // Fermer **une carte déjà fermée**, ou la fermer avant son départ : refusé.
    expect(() => assertCardMutation({ ...CARTE_DEV_2026, validTo: "2026-06-01" }, { validTo: "2026-07-01" })).toThrow(
      /RATE_CARD_IMMUTABLE/,
    );
    expect(() => assertCardMutation(CARTE_DEV_2026, { validTo: "2025-12-31" })).toThrow(/RATE_CARD_IMMUTABLE/);
    // Un patch vide n'est pas une écriture.
    expect(() => assertCardMutation(CARTE_DEV_2026, {})).not.toThrow();
  });

  it("résoudre à une date antérieure à toute carte, ou sans carte du scope, est un REFUS — jamais un prix implicite", () => {
    const cartes = [CARTE_DEV_2026, CARTE_DEV_2026_COUT, CARTE_PMB];
    expect(() =>
      resolveCardAt(cartes, { at: "2025-12-31", rateKind: "bill", familyId: "web_build", roleCode: "dev" }),
    ).toThrow(/RATE_CARD_ABSENT/);
    expect(() =>
      resolveCardAt(cartes, { at: "2026-05-01", rateKind: "bill", familyId: "training", roleCode: "trainer" }),
    ).toThrow(/RATE_CARD_ABSENT/);
    // Le `code` du refus **nomme** le scope cherché et la date : l'écran affiche une question résoluble.
    let attrape: unknown = null;
    try {
      resolveCardAt(cartes, { at: "2026-05-01", rateKind: "bill", familyId: "training", roleCode: "trainer" });
    } catch (e) {
      attrape = e;
    }
    const details = (attrape as PricingError).details;
    expect(details.at).toBe("2026-05-01");
    expect(details.familyId).toBe("training");
    expect(details.roleCode).toBe("trainer");
    expect(details.rateKind).toBe("bill");
  });
});

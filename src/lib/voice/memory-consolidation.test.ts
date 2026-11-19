import { describe, it, expect } from "vitest";
import { findVariantDupes } from "./memory-consolidation";

// specs/068 FR-006 (T012) — la fusion ne doit révoquer que les VARIANTES
// contenues, jamais deux faits distincts, et garder la forme la plus
// informative (la plus longue).
describe("memory-consolidation — findVariantDupes", () => {
  it("révoque la forme courte contenue dans une forme longue", () => {
    const dupes = findVariantDupes([
      { id: "long", fact: "j'aime le café decaf" },
      { id: "short", fact: "j'aime le café" },
      { id: "other", fact: "mon projet s'appelle Phoenix" },
    ]);
    expect(dupes).toEqual(["short"]);
  });

  it("ne fusionne pas deux faits distincts", () => {
    const dupes = findVariantDupes([
      { id: "a", fact: "j'aime le café" },
      { id: "b", fact: "je déteste les épinards" },
    ]);
    expect(dupes).toEqual([]);
  });

  it("normalise casse/accents/espaces avant de comparer", () => {
    const dupes = findVariantDupes([
      { id: "a", fact: "J'aime   le Café" },
      { id: "b", fact: "j'aime le café noir" },
    ]);
    expect(dupes).toEqual(["a"]);
  });

  it("un texte très court dans un long sans rapport de longueur ≥0.6 n'est PAS une variante", () => {
    const dupes = findVariantDupes([
      { id: "long", fact: "le grand projet Phoenix avance bien cette semaine avec toute l'équipe" },
      { id: "tiny", fact: "projet" },
    ]);
    expect(dupes).toEqual([]);
  });

  it("doublon exact normalisé → un seul survivant", () => {
    const dupes = findVariantDupes([
      { id: "a", fact: "mon plat préféré est le tajine" },
      { id: "b", fact: "  Mon Plat Préféré est le Tajine  " },
    ]);
    expect(dupes).toHaveLength(1);
  });
});

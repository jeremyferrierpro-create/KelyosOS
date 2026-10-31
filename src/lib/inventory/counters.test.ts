/**
 * Unité des compteurs d'inventaire — tests du module PUR `counters`.
 *
 * Verrouille l'échappatoire VII : le widget affichait la somme du cache local comme si
 * c'était la vérité serveur. Deux propriétés : la RÉPARTITION (persisté vs local) et le
 * LIBELLÉ qui nomme l'unité, sans jamais présenter un chiffre local comme serveur.
 */
import { describe, it, expect } from "vitest";
import { splitByPersistence, counterLabel, type Persistable } from "./counters";

const withRemote = (n: number): Persistable[] => Array.from({ length: n }, (_, i) => ({ remoteId: `uuid-${i}` }));
const localOnly = (n: number): Persistable[] => Array.from({ length: n }, () => ({}));

describe("splitByPersistence — l'unité est la présence d'un remoteId noyau", () => {
  it("répartit persisté vs local et rend le total cohérent", () => {
    const split = splitByPersistence([...withRemote(3), ...localOnly(2)]);
    expect(split).toEqual({ persisted: 3, localOnly: 2, total: 5 });
  });

  it("remoteId vide ou whitespace = NON persisté (aucun placeholder compté serveur)", () => {
    const split = splitByPersistence([{ remoteId: "" }, { remoteId: "   " }]);
    expect(split.persisted).toBe(0);
    expect(split.localOnly).toBe(2);
  });

  it("inventaire vide → tous zéros (pas un total fantôme)", () => {
    expect(splitByPersistence([])).toEqual({ persisted: 0, localOnly: 0, total: 0 });
  });
});

describe("counterLabel — l'unité est dite, jamais une somme muette", () => {
  it("100 % persisté → le chiffre est présenté sans mention locale", () => {
    expect(counterLabel("missions", splitByPersistence(withRemote(4)))).toBe("4 missions");
  });

  it("mixte → le label NOMME les deux unités, la somme brute ne s'affiche pas", () => {
    const label = counterLabel("missions", splitByPersistence([...withRemote(3), ...localOnly(2)]));
    expect(label).toContain("3 missions");
    expect(label).toContain("serveur");
    expect(label).toContain("2 local");
    // Le total 5 n'apparaît JAMAIS comme une grandeur serveur.
    expect(label).not.toMatch(/^5 missions/);
  });

  it("100 % local → déclaré comme local, jamais comme serveur", () => {
    const label = counterLabel("missions", splitByPersistence(localOnly(2)));
    expect(label).toContain("local");
    expect(label).not.toContain("serveur");
  });

  it("vide → zéro explicite", () => {
    expect(counterLabel("artifacts", splitByPersistence([]))).toBe("0 artifacts");
  });
});

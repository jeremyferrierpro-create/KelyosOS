/**
 * `specs/032` T008 — **un seul contenu, trois largeurs** (FR-004 / FR-007 / SC-004).
 *
 * Trois largeurs fermées, alignées sur l'échelle mesurée du framework, et une correspondance
 * largeur → préfixe qui est une **constante testée** : l'aperçu et le préfixe émis signifient la même chose.
 * Le test croisé vérifie qu'une surcharge ne change **que** sa largeur — les deux autres restent identiques.
 */
import { describe, expect, it } from "vitest";

import type { MaquetteProject } from "./model";
import { effectiveOrder, emptyProject, setWidthOverride } from "./model";
import { WIDTHS, WIDTH_IDS, classFor, isWidthId, prefixFor, widthSpec } from "./widths";

function projetTrois(): MaquetteProject {
  return {
    ...emptyProject("p", "Trois largeurs"),
    definitions: [
      { id: "d", kind: "section", label: "Section", text: "Texte.", columns: 1, spacing: 4 },
    ],
    instances: [
      { id: "i1", definitionId: "d", overrides: {} },
      { id: "i2", definitionId: "d", overrides: {} },
      { id: "i3", definitionId: "d", overrides: {} },
    ],
  };
}

describe("032 T008 — trois largeurs fermées, un seul contenu", () => {
  it("déclare exactement trois largeurs : 390 / 768 / 1024", () => {
    expect(WIDTHS).toHaveLength(3);
    expect(WIDTHS.map((w) => w.px)).toEqual([390, 768, 1024]);
    expect(WIDTH_IDS).toEqual(["mobile", "tablet", "desktop"]);
  });

  it("aligne la correspondance largeur → préfixe sur l'échelle MESURÉE (sm 40rem · md 48rem · lg 64rem)", () => {
    expect(prefixFor("mobile")).toBe("");
    expect(prefixFor("tablet")).toBe("md:");
    expect(prefixFor("desktop")).toBe("lg:");
    // La valeur du point de rupture est écrite en clair, pour qu'un changement d'échelle se voie.
    expect(widthSpec("tablet")!.breakpoint).toContain("48rem");
    expect(widthSpec("desktop")!.breakpoint).toContain("64rem");
    expect(widthSpec("mobile")!.breakpoint).toContain("sm");
  });

  it("refuse une largeur inconnue sans inventer de préfixe", () => {
    for (const inconnue of ["watch", "", "MOBILE", 768]) {
      expect(isWidthId(inconnue), String(inconnue)).toBe(false);
      expect(prefixFor(inconnue), String(inconnue)).toBeNull();
      expect(widthSpec(inconnue), String(inconnue)).toBeNull();
    }
  });

  it("compose la classe : base mobile = pas de préfixe, sinon préfixe explicite", () => {
    expect(classFor("mobile", "mobile", "grid-cols-1")).toBe("grid-cols-1");
    expect(classFor("mobile", "tablet", "grid-cols-2")).toBe("md:grid-cols-2");
    expect(classFor("mobile", "desktop", "grid-cols-3")).toBe("lg:grid-cols-3");
    // Une utilité posée sur tablette en référence garde son préfixe, une utilité desktop le sien.
    expect(classFor("tablet", "desktop", "gap-6")).toBe("lg:gap-6");
  });

  it("TEST CROISÉ (SC-004) — une surcharge ne change QUE sa largeur", () => {
    const base = projetTrois();
    const avant = {
      mobile: effectiveOrder(base, "mobile"),
      tablet: effectiveOrder(base, "tablet"),
      desktop: effectiveOrder(base, "desktop"),
    };
    expect(avant.mobile).toEqual(avant.tablet);
    expect(avant.tablet).toEqual(avant.desktop);

    const r = setWidthOverride(base, "desktop", { order: ["i3", "i1", "i2"], columns: 3 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const apres = r.value;

    expect(effectiveOrder(apres, "desktop")).toEqual(["i3", "i1", "i2"]);
    // Les deux autres largeurs sont INTACTES : aucun arbre dupliqué, aucune fuite d'un point de rupture à l'autre.
    expect(effectiveOrder(apres, "mobile")).toEqual(avant.mobile);
    expect(effectiveOrder(apres, "tablet")).toEqual(avant.tablet);
  });

  it("un masquage sur une largeur ne masque rien sur les autres", () => {
    const base = projetTrois();
    const r = setWidthOverride(base, "mobile", { hidden: ["i2"] });
    if (!r.ok) throw new Error(r.reason);
    expect(effectiveOrder(r.value, "mobile")).toEqual(["i1", "i3"]);
    expect(effectiveOrder(r.value, "tablet")).toEqual(["i1", "i2", "i3"]);
    expect(effectiveOrder(r.value, "desktop")).toEqual(["i1", "i2", "i3"]);
  });

  it("le contenu de base est unique : les trois largeurs lisent le MÊME tableau d'instances", () => {
    const p = projetTrois();
    // Le modèle ne porte aucun arbre par largeur : `overrides` ne contient que des écarts.
    expect(p.overrides).toEqual({});
    for (const width of WIDTH_IDS) {
      expect(effectiveOrder(p, width)).toEqual(p.instances.map((i) => i.id));
    }
  });
});

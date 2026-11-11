/**
 * `specs/032` T006 — le modèle est **par référence** : une définition, N instances, et les écarts ne portent
 * jamais une copie d'arbre (FR-004 / FR-005 / SC-005).
 *
 * Ce que ce fichier prouve : éditer une définition change ses **N ≥ 2** instances sans les toucher ; supprimer
 * une définition référencée **refuse en nommant les instances** ; une instance orpheline est **impossible à
 * construire** ; et le modèle ne porte **aucun champ de mise en page propre à une vue** (test croisé, patron
 * `030` FR-011).
 */
import { describe, expect, it } from "vitest";

import type { BlockDefinition, MaquetteProject } from "./model";
import {
  addDefinition,
  addInstance,
  definitionOf,
  editDefinition,
  effectiveColumns,
  effectiveLabel,
  effectiveOrder,
  effectiveText,
  emptyProject,
  instancesOf,
  moveInstance,
  removeDefinition,
  removeInstance,
  setWidthOverride,
} from "./model";

const defSection: BlockDefinition = {
  id: "def-section",
  kind: "section",
  label: "Présentation",
  text: "Ce que fait le produit, en deux phrases.",
  columns: 1,
  spacing: 6,
};

const defHero: BlockDefinition = {
  id: "def-hero",
  kind: "hero",
  label: "Accroche",
  text: "Tout votre atelier, dans un navigateur.",
  columns: 1,
  spacing: 8,
};

function projetDeBase(): MaquetteProject {
  let p = emptyProject("p1", "Maquette de test");
  const a = addDefinition(p, defSection);
  if (!a.ok) throw new Error(a.reason);
  p = a.value;
  const b = addDefinition(p, defHero);
  if (!b.ok) throw new Error(b.reason);
  p = b.value;
  // Trois instances de la même définition : N = 3 ≥ 2, exigence de SC-005.
  for (const id of ["i1", "i2", "i3"]) {
    const r = addInstance(p, "def-section", id);
    if (!r.ok) throw new Error(r.reason);
    p = r.value;
  }
  return p;
}

describe("032 T006 — définitions et instances par référence", () => {
  it("pose trois instances d'une même définition, toutes présentes dans l'ordre", () => {
    const p = projetDeBase();
    expect(p.instances.map((i) => i.id)).toEqual(["i1", "i2", "i3"]);
    expect(instancesOf(p, "def-section").map((i) => i.id)).toEqual(["i1", "i2", "i3"]);
    expect(instancesOf(p, "def-hero")).toHaveLength(0);
  });

  it("éditer la définition change ses TROIS instances, sans les modifier une par une", () => {
    const p = projetDeBase();
    const edited = editDefinition(p, "def-section", { label: "Notre offre", text: "Texte réécrit." });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const next = edited.value;
    // Les instances n'ont pas bougé d'un octet…
    expect(next.instances).toEqual(p.instances);
    // …et pourtant les trois rendent le nouveau libellé : c'est la définition qui est lue.
    for (const id of ["i1", "i2", "i3"]) {
      const instance = next.instances.find((i) => i.id === id)!;
      expect(effectiveLabel(next, instance)).toBe("Notre offre");
      expect(effectiveText(next, instance)).toBe("Texte réécrit.");
    }
  });

  it("un écart d'instance l'emporte sur la définition, pour CETTE instance seulement", () => {
    const p = projetDeBase();
    const withOverride: MaquetteProject = {
      ...p,
      instances: p.instances.map((i) => (i.id === "i2" ? { ...i, overrides: { label: "Variante" } } : i)),
    };
    const i2 = withOverride.instances.find((i) => i.id === "i2")!;
    const i3 = withOverride.instances.find((i) => i.id === "i3")!;
    expect(effectiveLabel(withOverride, i2)).toBe("Variante");
    expect(effectiveLabel(withOverride, i3)).toBe("Présentation");
  });

  it("supprimer une définition RÉFÉRENCÉE refuse, et nomme les instances", () => {
    const p = projetDeBase();
    const r = removeDefinition(p, "def-section");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain("i1");
    expect(r.reason).toContain("i2");
    expect(r.reason).toContain("i3");
    expect(r.reason).toContain("encore référencée");
  });

  it("supprimer une définition NON référencée réussit", () => {
    const p = projetDeBase();
    const r = removeDefinition(p, "def-hero");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.definitions.map((d) => d.id)).toEqual(["def-section"]);
  });

  it("une instance orpheline est IMPOSSIBLE à construire : la définition absente est refusée à la source", () => {
    const p = projetDeBase();
    const r = addInstance(p, "def-fantome", "i9");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain("def-fantome");
    expect(definitionOf(p, { id: "i9", definitionId: "def-fantome", overrides: {} })).toBeNull();
  });

  it("refuse une définition en double et une instance en double", () => {
    const p = projetDeBase();
    const dupDef = addDefinition(p, defSection);
    expect(dupDef.ok).toBe(false);
    const dupInstance = addInstance(p, "def-hero", "i1");
    expect(dupInstance.ok).toBe(false);
    if (dupInstance.ok) return;
    expect(dupInstance.reason).toContain("i1");
  });

  it("éditer une définition absente est refusé : aucune création implicite", () => {
    const p = projetDeBase();
    const r = editDefinition(p, "def-inexistante", { label: "X" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain("def-inexistante");
  });

  it("retirer une instance emporte aussi ses écarts de largeur (aucune référence pendante)", () => {
    let p = projetDeBase();
    const withOverride = setWidthOverride(p, "tablet", { hidden: ["i2"], order: ["i1", "i3"] });
    expect(withOverride.ok).toBe(true);
    if (!withOverride.ok) return;
    p = withOverride.value;
    const r = removeInstance(p, "i2");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.overrides.tablet?.hidden).toEqual([]);
    expect(r.value.overrides.tablet?.order).toEqual(["i1", "i3"]);
  });

  it("déplace une instance, et refuse une position hors bornes", () => {
    const p = projetDeBase();
    const r = moveInstance(p, "i3", 0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.instances.map((i) => i.id)).toEqual(["i3", "i1", "i2"]);
    const hors = moveInstance(p, "i3", 5);
    expect(hors.ok).toBe(false);
    if (hors.ok) return;
    expect(hors.reason).toContain("hors bornes");
  });

  it("l'ordre effectif compose base + masquage + réordonnancement, sans perdre d'instance", () => {
    let p = projetDeBase();
    const r = setWidthOverride(p, "desktop", { hidden: ["i2"], order: ["i3", "i1"] });
    if (!r.ok) throw new Error(r.reason);
    p = r.value;
    expect(effectiveOrder(p, "mobile")).toEqual(["i1", "i2", "i3"]);
    expect(effectiveOrder(p, "desktop")).toEqual(["i3", "i1"]);
  });

  it("un id omis dans la surcharge d'ordre n'est pas perdu : il passe à la fin", () => {
    let p = projetDeBase();
    const r = setWidthOverride(p, "tablet", { order: ["i2"] });
    if (!r.ok) throw new Error(r.reason);
    p = r.value;
    expect(effectiveOrder(p, "tablet")).toEqual(["i2", "i1", "i3"]);
  });

  it("les colonnes effectives : la surcharge l'emporte, la définition sinon", () => {
    let p = projetDeBase();
    const def = p.definitions[0]!;
    expect(effectiveColumns(p, def, "mobile")).toBe(1);
    const r = setWidthOverride(p, "desktop", { columns: 3 });
    if (!r.ok) throw new Error(r.reason);
    p = r.value;
    expect(effectiveColumns(p, def, "desktop")).toBe(3);
    expect(effectiveColumns(p, def, "mobile")).toBe(1);
  });

  it("TEST CROISÉ (FR-004) — aucun champ de mise en page propre à une vue dans le modèle", () => {
    const p = projetDeBase();
    // Les seules clés autorisées à la racine du projet, sur une instance, sur une définition et sur une surcharge.
    expect(Object.keys(p).sort()).toEqual(["definitions", "id", "instances", "name", "overrides"]);
    for (const i of p.instances) expect(Object.keys(i).sort()).toEqual(["definitionId", "id", "overrides"]);
    for (const d of p.definitions) {
      expect(Object.keys(d).sort()).toEqual(["columns", "id", "kind", "label", "spacing", "text"]);
      // Aucun champ nommant une largeur : c'est la preuve qu'aucune vue n'a son propre arbre.
      for (const key of Object.keys(d)) expect(key).not.toMatch(/mobile|tablet|desktop|width|breakpoint/);
    }
    for (const o of Object.values(p.overrides)) {
      if (!o) continue;
      for (const key of Object.keys(o)) expect(["columns", "hidden", "order"]).toContain(key);
    }
  });

  it("est déterministe : deux constructions identiques rendent des structures égales", () => {
    expect(projetDeBase()).toEqual(projetDeBase());
    const a = JSON.stringify(projetDeBase());
    const b = JSON.stringify(projetDeBase());
    expect(a).toBe(b);
  });
});

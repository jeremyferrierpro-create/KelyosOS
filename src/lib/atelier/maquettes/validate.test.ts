/**
 * `specs/032` T007 — la validation refuse **douze familles** de défauts, nommément, sans rien corriger.
 *
 * Une garde sans test de refus n'existe pas (`CHANTIERS.md` § 1.3 règle 3) : chaque code de `VIOLATION_CODES`
 * est produit au moins une fois ici, avec l'identifiant fautif et le mot attendu vérifiés dans le message.
 */
import { describe, expect, it } from "vitest";

import type { BlockDefinition, MaquetteProject } from "./model";
import { emptyProject } from "./model";
import { VIOLATION_CODES, isProjectValid, validateProject } from "./validate";

function def(over: Partial<BlockDefinition> = {}): BlockDefinition {
  return {
    id: "def-a",
    kind: "section",
    label: "Section",
    text: "Un texte.",
    columns: 1,
    spacing: 4,
    ...over,
  };
}

function projet(over: Partial<MaquetteProject> = {}): MaquetteProject {
  return {
    ...emptyProject("p", "Projet"),
    definitions: [def()],
    instances: [{ id: "i1", definitionId: "def-a", overrides: {} }],
    ...over,
  };
}

function codes(p: MaquetteProject): string[] {
  return validateProject(p).violations.map((v) => v.code);
}

describe("032 T007 — validate : douze familles de refus nommés", () => {
  it("déclare exactement douze codes, et les produits tous dans ce fichier", () => {
    expect(VIOLATION_CODES).toHaveLength(12);
    expect(new Set(VIOLATION_CODES).size).toBe(12);
  });

  it("un projet sain est valide, sans aucune violation", () => {
    const r = validateProject(projet());
    expect(r.ok).toBe(true);
    expect(r.violations).toEqual([]);
    expect(isProjectValid(projet())).toBe(true);
  });

  it("1 — nature inconnue : refus qui nomme la nature ET la liste attendue", () => {
    const r = validateProject(projet({ definitions: [def({ kind: "carousel" as never })] }));
    expect(r.ok).toBe(false);
    const viol = r.violations.find((v) => v.code === "kind_unknown")!;
    expect(viol.subject).toBe("def-a");
    expect(viol.message).toContain("carousel");
    expect(viol.message).toContain("header");
  });

  it("2 — ordre dupliqué", () => {
    const r = validateProject(
      projet({
        instances: [
          { id: "i1", definitionId: "def-a", overrides: {} },
          { id: "i1", definitionId: "def-a", overrides: {} },
        ],
      }),
    );
    expect(codes(projet({ instances: [] }))).toEqual([]);
    expect(r.violations.some((v) => v.code === "order_duplicate")).toBe(true);
  });

  it("3 — ordre troué : le message nomme la position", () => {
    const troue = projet({ instances: [{ id: "i1", definitionId: "def-a", overrides: {} }] });
    // On force un trou en simulant un tableau creux (ce que rend un `delete` sur un tableau côté écran).
    const creux = [...troue.instances] as Array<(typeof troue.instances)[number]>;
    creux.length = 3;
    const r = validateProject({ ...troue, instances: creux as never });
    const gaps = r.violations.filter((v) => v.code === "order_gap");
    expect(gaps.length).toBe(2);
    expect(gaps[0]!.message).toContain("position 1");
  });

  it("4 — largeur inconnue : le message nomme les largeurs attendues", () => {
    const r = validateProject(
      projet({ overrides: { "watch": { columns: 2 } } as unknown as MaquetteProject["overrides"] }),
    );
    const viol = r.violations.find((v) => v.code === "width_unknown")!;
    expect(viol.subject).toBe("watch");
    expect(viol.message).toContain("mobile");
    expect(viol.message).toContain("desktop");
  });

  it("5 — définition absente : l'instance orpheline est refusée et nommée", () => {
    const r = validateProject(projet({ instances: [{ id: "i1", definitionId: "def-absente", overrides: {} }] }));
    const viol = r.violations.find((v) => v.code === "definition_missing")!;
    expect(viol.subject).toBe("i1");
    expect(viol.message).toContain("def-absente");
  });

  it("6 — texte vide : libellé ET texte, chacun nommé", () => {
    const r = validateProject(projet({ definitions: [def({ text: "   " })] }));
    const vides = r.violations.filter((v) => v.code === "text_empty");
    expect(vides.length).toBe(1);
    expect(vides[0]!.message).toContain("texte vide");
    const r2 = validateProject(projet({ definitions: [def({ label: "" })] }));
    expect(r2.violations.some((v) => v.code === "text_empty" && v.message.includes("libellé"))).toBe(true);
  });

  it("7 — définition en double", () => {
    const r = validateProject(projet({ definitions: [def(), def()] }));
    const viol = r.violations.find((v) => v.code === "definition_duplicate")!;
    expect(viol.subject).toBe("def-a");
  });

  it("8 — instance en double", () => {
    const r = validateProject(
      projet({
        instances: [
          { id: "i1", definitionId: "def-a", overrides: {} },
          { id: "i1", definitionId: "def-a", overrides: {} },
        ],
      }),
    );
    expect(r.violations.some((v) => v.code === "instance_duplicate")).toBe(true);
  });

  it("9 — colonnes hors bornes : définition ET surcharge, avec l'attendu", () => {
    const r = validateProject(projet({ definitions: [def({ columns: 5 as never })] }));
    const viol = r.violations.find((v) => v.code === "columns_out_of_range")!;
    expect(viol.message).toContain("attendu : 1..3");
    const r2 = validateProject(projet({ overrides: { mobile: { columns: 0 as never } } }));
    expect(r2.violations.some((v) => v.code === "columns_out_of_range")).toBe(true);
  });

  it("10 — espacement hors bornes", () => {
    const r = validateProject(projet({ definitions: [def({ spacing: 99 })] }));
    const viol = r.violations.find((v) => v.code === "spacing_out_of_range")!;
    expect(viol.message).toContain("99");
    expect(viol.message).toContain("--spacing");
  });

  it("11 — surcharge visant une instance absente (masquage ET ordre)", () => {
    const masque = validateProject(projet({ overrides: { tablet: { hidden: ["i9"] } } }));
    expect(masque.violations.some((v) => v.code === "override_unknown_instance")).toBe(true);
    const ordre = validateProject(projet({ overrides: { tablet: { order: ["i1", "i9"] } } }));
    expect(ordre.violations.some((v) => v.code === "override_unknown_instance")).toBe(true);
  });

  it("12 — l'ordre d'une surcharge doit être une permutation de l'ordre de base", () => {
    const r = validateProject(projet({ overrides: { desktop: { order: ["i1"] } } }));
    expect(r.ok).toBe(true); // une seule instance : ["i1"] est bien une permutation
    const deux = projet({
      instances: [
        { id: "i1", definitionId: "def-a", overrides: {} },
        { id: "i2", definitionId: "def-a", overrides: {} },
      ],
      overrides: { desktop: { order: ["i1"] } },
    });
    const viol = validateProject(deux).violations.find((v) => v.code === "override_not_permutation")!;
    expect(viol.subject).toBe("desktop");
    expect(viol.message).toContain("i1, i2");
  });

  it("le modèle fautif reste VISIBLE : la validation ne modifie rien et ne lève jamais", () => {
    const fautif = projet({ definitions: [def({ kind: "carousel" as never, text: "" })] });
    const copie = JSON.stringify(fautif);
    const r = validateProject(fautif);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(fautif)).toBe(copie);
    expect(() => validateProject(fautif)).not.toThrow();
  });

  it("est déterministe : deux passes rendent les mêmes violations, dans le même ordre", () => {
    const fautif = projet({ definitions: [def({ columns: 9 as never, spacing: -1 })], overrides: { tablet: { hidden: ["i9"] } } });
    expect(validateProject(fautif).violations).toEqual(validateProject(fautif).violations);
  });

  it("couvre les douze codes : chacun est produit par au moins un cas de ce fichier", () => {
    const produits = new Set<string>();
    const cas: MaquetteProject[] = [
      projet({ definitions: [def({ kind: "x" as never })] }),
      projet({
        instances: [
          { id: "i1", definitionId: "def-a", overrides: {} },
          { id: "i1", definitionId: "def-a", overrides: {} },
        ],
      }),
      projet({ overrides: { watch: { columns: 2 } } as unknown as MaquetteProject["overrides"] }),
      projet({ instances: [{ id: "i1", definitionId: "absente", overrides: {} }] }),
      projet({ definitions: [def({ text: "" })] }),
      projet({ definitions: [def(), def()] }),
      projet({ definitions: [def({ columns: 7 as never })] }),
      projet({ definitions: [def({ spacing: 40 })] }),
      projet({ overrides: { tablet: { hidden: ["i9"] } } }),
      projet({
        instances: [
          { id: "i1", definitionId: "def-a", overrides: {} },
          { id: "i2", definitionId: "def-a", overrides: {} },
        ],
        overrides: { desktop: { order: ["i1"] } },
      }),
    ];
    for (const p of cas) for (const code of codes(p)) produits.add(code);
    const creux = [...projet().instances] as Array<(typeof projet extends never ? never : { id: string; definitionId: string; overrides: object })>;
    creux.length = 2;
    for (const code of codes({ ...projet(), instances: creux as never })) produits.add(code);
    expect([...produits].sort()).toEqual([...VIOLATION_CODES].sort());
  });
});

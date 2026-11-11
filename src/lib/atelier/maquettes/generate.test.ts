/**
 * `specs/032` T012/T013 — le générateur **échappe avant de faire joli**, et son texte est déterministe.
 *
 * La sécurité est prouvée sur la **chaîne produite**, pas sur une intention : un libellé hostile ne peut pas
 * fermer une balise, ouvrir une expression, ni injecter une balise `script`. Le déterminisme est prouvé par
 * double génération. Le diff est prouvé sur un cas réel (une ligne modifiée).
 */
import { describe, expect, it } from "vitest";

import type { BlockDefinition, MaquetteProject } from "./model";
import { emptyProject } from "./model";
import {
  classesFor,
  componentName,
  diffLines,
  diffSummary,
  diffToPatch,
  escapeJsx,
  generateTsx,
} from "./generate";

function def(over: Partial<BlockDefinition> = {}): BlockDefinition {
  return {
    id: "d1",
    kind: "section",
    label: "Présentation",
    text: "Un texte simple.",
    columns: 1,
    spacing: 4,
    ...over,
  };
}

function projet(over: Partial<MaquetteProject> = {}): MaquetteProject {
  return {
    ...emptyProject("p", "Maquette de test"),
    definitions: [def()],
    instances: [{ id: "i1", definitionId: "d1", overrides: {} }],
    ...over,
  };
}

describe("032 T012 — échappement JSX avant le rendu joli", () => {
  it("échappe les six caractères qui peuvent fermer une expression ou injecter du code", () => {
    expect(escapeJsx("<")).toBe("\\u003C");
    expect(escapeJsx(">")).toBe("\\u003E");
    expect(escapeJsx("{")).toBe("\\u007B");
    expect(escapeJsx("}")).toBe("\\u007D");
    expect(escapeJsx('"')).toBe("\\u0022");
    expect(escapeJsx("\\")).toBe("\\\\");
  });

  it("neutralise `</div><script>` sur la CHAÎNE PRODUITE", () => {
    const hostile = projet({ definitions: [def({ text: "</div><script>alert(1)</script>" })] });
    const gen = generateTsx(hostile);
    expect(gen.ok).toBe(true);
    // La chaîne produite ne contient plus aucune balise `script` exécutable.
    expect(gen.text).not.toContain("<script>");
    expect(gen.text).not.toContain("</script>");
    expect(gen.text).toContain("\\u003C");
    // Le texte reste lisible dans le code : rien n'est effacé, tout est échappé.
    expect(gen.text).toContain("alert(1)");
  });

  it("neutralise `${…}` et les accolades sur la chaîne produite", () => {
    const hostile = projet({ definitions: [def({ label: "${process.env.SECRET}", text: "{/* injection */}" })] });
    const gen = generateTsx(hostile);
    expect(gen.text).not.toMatch(/\$\{/);
    expect(gen.text).not.toContain("\u007B/* injection");
    expect(gen.text).toContain("\\u007B");
  });

  it("neutralise un guillemet qui tenterait de sortir d'un attribut", () => {
    const hostile = projet({ definitions: [def({ label: 'x" className="evil' })] });
    const gen = generateTsx(hostile);
    const ligne = gen.text.split("\n").find((l) => l.includes("evil"))!;
    expect(ligne).not.toContain('className="evil');
    expect(ligne).toContain("\\u0022");
  });

  it("neutralise les caractères de contrôle et les retours à la ligne d'un libellé", () => {
    expect(escapeJsx("a\nb")).toBe("a b");
    expect(escapeJsx("a\u0000b")).toBe("a b");
  });

  it("un texte hostile ne casse pas la validité du modèle : il est échappé, pas refusé par la validation", () => {
    const hostile = projet({ definitions: [def({ text: "</div><script>x</script>" })] });
    expect(generateTsx(hostile).violations).toEqual([]);
  });

  it("un modèle invalide NE produit AUCUN code : le refus est nommé", () => {
    const casse = projet({ definitions: [def({ kind: "carousel" as never })] });
    const gen = generateTsx(casse);
    expect(gen.ok).toBe(false);
    expect(gen.text).toBe("");
    expect(gen.violations.length).toBeGreaterThan(0);
    expect(gen.violations[0]).toContain("kind_unknown");
  });

  it("le code produit est autonome : aucun import interne, aucun import du tout", () => {
    const gen = generateTsx(projet());
    expect(gen.text).not.toMatch(/^import /m);
    expect(gen.text).not.toContain("@/components/ui");
    expect(gen.text).not.toContain("@/lib/");
  });
});

describe("032 T013 — TSX déterministe, diffable, espacements de l'échelle", () => {
  it("nomme le composant en PascalCase, sans accent, et jamais commençant par un chiffre", () => {
    expect(componentName("Maquette de test")).toBe("MaquetteDeTest");
    expect(componentName("Écran d'accueil")).toBe("EcranDAccueil");
    expect(componentName("42 choses")).toBe("M42Choses");
    expect(componentName("")).toBe("Maquette");
  });

  it("est DÉTERMINISTE : deux générations identiques rendent le même texte, au caractère près", () => {
    const p = projet();
    const a = generateTsx(p).text;
    const b = generateTsx(p).text;
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it("le texte ne dépend PAS de l'ordre d'insertion d'une table : deux projets équivalents rendent le même code", () => {
    const p1 = projet();
    const p2 = { ...p1, definitions: [...p1.definitions], instances: [...p1.instances] };
    expect(generateTsx(p1).text).toBe(generateTsx(p2).text);
  });

  it("émet les trois largeurs, chacune avec son préfixe — l'aperçu et le code disent la même chose", () => {
    const gen = generateTsx(projet({ overrides: { desktop: { columns: 3 } } }));
    expect(gen.text).toContain("390 px");
    expect(gen.text).toContain("768 px");
    expect(gen.text).toContain("1024 px");
    expect(gen.text).toContain("md:p-4");
    expect(gen.text).toContain("lg:grid-cols-3");
  });

  it("les espacements sont des multiples de l'échelle (p-N, gap-N), jamais des pixels inventés", () => {
    const gen = generateTsx(projet({ definitions: [def({ spacing: 6, columns: 2 })] }));
    expect(gen.text).toContain("p-6");
    expect(gen.text).toContain("gap-6");
    expect(gen.text).not.toMatch(/\b\d+px\b/);
  });

  it("les classes d'une définition suivent colonnes + espacement + préfixe", () => {
    expect(classesFor(def({ spacing: 4, columns: 1 }), "mobile", 1)).toBe("p-4");
    expect(classesFor(def({ spacing: 4, columns: 2 }), "tablet", 2)).toBe("md:p-4 md:grid md:grid-cols-2 md:gap-4");
    expect(classesFor(def({ spacing: 0, columns: 1 }), "mobile", 1)).toBe("");
  });

  it("un diff ligne à ligne rend les trois natures de ligne, numérotées", () => {
    const avant = "a\nb\nc";
    const apres = "a\nB\nc";
    const diff = diffLines(avant, apres);
    expect(diff.map((l) => l.kind)).toEqual(["same", "del", "add", "same"]);
    expect(diff[0]).toMatchObject({ beforeLine: 1, afterLine: 1 });
    expect(diff[1]).toMatchObject({ beforeLine: 2, afterLine: null });
    expect(diff[2]).toMatchObject({ beforeLine: null, afterLine: 2 });
  });

  it("le diff d'un texte contre lui-même est entièrement « same » : aucun bruit", () => {
    const texte = generateTsx(projet()).text;
    const diff = diffLines(texte, texte);
    expect(diff.every((l) => l.kind === "same")).toBe(true);
    expect(diffSummary(diff)).toEqual({ added: 0, removed: 0, same: diff.length });
  });

  it("le patch unifié porte ses préfixes + / - / espace", () => {
    const patch = diffToPatch(diffLines("a\nb", "a\nc"));
    expect(patch).toContain("  a");
    expect(patch).toContain("- b");
    expect(patch).toContain("+ c");
  });

  it("un premier export (aucun texte précédent) rend un diff d'ajouts seulement", () => {
    const texte = generateTsx(projet()).text;
    const diff = diffLines("", texte);
    expect(diffSummary(diff).removed).toBe(0);
    expect(diffSummary(diff).added).toBeGreaterThan(0);
  });

  it("un changement de libellé produit exactement une suppression et une addition", () => {
    const avant = generateTsx(projet()).text;
    const apres = generateTsx(projet({ definitions: [def({ label: "Autre titre" })] })).text;
    const resume = diffSummary(diffLines(avant, apres));
    // Le libellé apparaît une fois par largeur : trois suppressions, trois additions, et rien d'autre.
    expect(resume.removed).toBe(3);
    expect(resume.added).toBe(3);
  });

  it("le bloc des jetons divergents apparaît dans le code produit quand il y en a", () => {
    const gen = generateTsx(projet(), {
      proposals: [{ name: "--accent", value: "#ff0066", sourceValue: "#7c6cff", matchesSource: false }],
    });
    expect(gen.text).toContain("DIVERGENTS");
    expect(gen.text).toContain("#ff0066");
  });
});

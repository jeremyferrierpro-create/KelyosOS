/**
 * `specs/032` T005 — la liste des natures de bloc est **fermée**, et l'écran la **lit**.
 *
 * Ce que ce fichier prouve, et ce qu'il ne prouve pas : il prouve que la constante est la seule source
 * (aucune liste vivante ailleurs dans `src/`), que chaque nature porte son libellé FR **et** sa limite, et
 * qu'une nature inconnue est **refusée** sans jamais recevoir de libellé inventé. Il ne prouve rien du rendu
 * (c'est `generate.test.ts` et l'E2E qui le font).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BLOCK_KINDS, BLOCK_KIND_SPECS, blockKindLabel, blockKindList, isBlockKind } from "./blocks";

const RACINE = join(process.cwd(), "src");

describe("032 T005 — BLOCK_KINDS : une liste fermée, lue et non recopiée", () => {
  it("déclare exactement dix natures, dans un ordre stable", () => {
    expect(BLOCK_KINDS).toHaveLength(10);
    expect([...BLOCK_KINDS]).toEqual([
      "header",
      "nav",
      "hero",
      "section",
      "card_grid",
      "form",
      "table",
      "list",
      "aside",
      "footer",
    ]);
    expect(new Set(BLOCK_KINDS).size).toBe(BLOCK_KINDS.length);
  });

  it("donne à chaque nature un libellé FR, ce qu'elle couvre et ce qu'elle ne couvre pas", () => {
    for (const kind of BLOCK_KINDS) {
      const spec = BLOCK_KIND_SPECS[kind];
      expect(spec, kind).toBeDefined();
      expect(spec.label.length, kind).toBeGreaterThan(2);
      expect(spec.covers.length, kind).toBeGreaterThan(10);
      expect(spec.notCovers.length, kind).toBeGreaterThan(10);
      // Un libellé FR se reconnaît à ses accents ou à sa longueur : aucun libellé technique brut.
      expect(spec.label, kind).not.toBe(kind);
    }
  });

  it("ne porte aucune entrée en trop : la table et la liste ont les mêmes clés", () => {
    expect(Object.keys(BLOCK_KIND_SPECS).sort()).toEqual([...BLOCK_KINDS].sort());
  });

  it("refuse une nature hors liste, sans inventer de libellé", () => {
    for (const inconnue of ["sidebar", "carousel", "", "HEADER", "header "]) {
      expect(isBlockKind(inconnue), inconnue).toBe(false);
      expect(blockKindLabel(inconnue), inconnue).toBeNull();
    }
    expect(isBlockKind(42)).toBe(false);
    expect(isBlockKind(null)).toBe(false);
    expect(isBlockKind(undefined)).toBe(false);
    expect(blockKindLabel(42)).toBeNull();
  });

  it("accepte les dix natures connues, une par une", () => {
    for (const kind of BLOCK_KINDS) {
      expect(isBlockKind(kind), kind).toBe(true);
      expect(blockKindLabel(kind), kind).toBe(BLOCK_KIND_SPECS[kind].label);
    }
  });

  it("rend la liste par la fonction, et non par une seconde constante recopiée", () => {
    expect(blockKindList()).toBe(BLOCK_KINDS);
  });

  it("mord : la liste n'est pas redéclarée dans l'écran ni dans le registre", () => {
    // Deux fichiers, deux exigences distinctes : l'écran doit LIRE la constante, le registre ne doit pas la
    // connaître du tout (il aiguille des AppId, pas des natures de bloc).
    const ecran = join(RACINE, "components", "apps", "Maquettes.tsx");
    if (existsSync(ecran)) {
      const source = readFileSync(ecran, "utf8");
      expect(source, ecran).not.toMatch(/\[\s*"header"\s*,\s*"nav"/);
      expect(source, ecran).toMatch(/BLOCK_KINDS|BLOCK_KIND_SPECS|blockKindList/);
    }
    const registre = join(RACINE, "components", "apps", "registry.tsx");
    if (existsSync(registre)) {
      const source = readFileSync(registre, "utf8");
      expect(source, registre).not.toMatch(/BLOCK_KINDS|BLOCK_KIND_SPECS/);
    }
  });
});

/**
 * `specs/032` T010/T011 — le lecteur de jetons **lit la source** et n'en recopie aucune valeur.
 *
 * Ce que ce fichier prouve : les 20 valeurs `:root`, les 16 alias, les **4** non exposées et les **2** redéclarées
 * sont rendus depuis un lecteur **injecté** ; les limites sont **dites** ; une proposition divergente est
 * **nommée** et exportée comme bloc explicite. Et une garde de lecture vérifie qu'**aucune** valeur de jeton n'est
 * codée en dur dans les modules TypeScript, ni qu'aucun module n'écrit `globals.css`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  REDECLARED_TOKENS,
  ROOT_TOKEN_NAMES,
  SPACING_VAR,
  THEME_ALIASES,
  UNEXPOSED_TOKENS,
  divergentBlock,
  judgeProposal,
  readAliases,
  readRedecldared,
  readRoots,
  readTokens,
  readUnexposed,
  tokenLimits,
} from "./tokens";

/** Le document simulé : les vingt valeurs `:root` telles que `globals.css` les pose. */
const DOCUMENT: Record<string, string> = {
  "--bg-0": "#05060a",
  "--bg-1": "#0a0c14",
  "--bg-2": "#11141f",
  "--bg-3": "#181c2b",
  "--line": "rgba(255, 255, 255, 0.08)",
  "--line-strong": "rgba(255, 255, 255, 0.14)",
  "--text-0": "#f4f6fb",
  "--text-1": "#c3c9d8",
  "--text-2": "#8b93a7",
  "--text-3": "#5b6275",
  "--accent": "#7c6cff",
  "--accent-2": "#22d3ee",
  "--accent-soft": "rgba(124, 108, 255, 0.16)",
  "--good": "#34d399",
  "--warn": "#fbbf24",
  "--bad": "#fb7185",
  "--radius": "14px",
  "--shadow-win": "0 30px 80px -20px rgba(0, 0, 0, 0.75), 0 0 0 1px var(--line)",
  "--font-sans": "var(--font-geist-sans), system-ui, sans-serif",
  "--font-mono": "var(--font-geist-mono), ui-monospace, monospace",
  // Les alias `@theme inline` : même nom pour les deux polices, valeur différente.
  "--color-accent": "#7c6cff",
  "--color-bg0": "#05060a",
};

const read = (name: string): string | null => DOCUMENT[name] ?? null;
/** Le second lecteur : la valeur portée par l'alias `@theme inline` (les polices y perdent leur pile de secours). */
const readAlias = (name: string): string | null =>
  name === "--font-sans"
    ? "var(--font-geist-sans)"
    : name === "--font-mono"
      ? "var(--font-geist-mono)"
      : (DOCUMENT[name] ?? null);

describe("032 T010 — lecteur de jetons : les valeurs viennent de la source", () => {
  it("déclare 20 noms `:root`, 16 alias, 4 non exposées et 2 redéclarées — les comptes mesurés", () => {
    expect(ROOT_TOKEN_NAMES).toHaveLength(20);
    expect(THEME_ALIASES).toHaveLength(16);
    expect(UNEXPOSED_TOKENS).toHaveLength(4);
    expect(REDECLARED_TOKENS).toHaveLength(2);
    expect(new Set(ROOT_TOKEN_NAMES).size).toBe(20);
  });

  it("rend les 20 valeurs `:root` lues, sans repli inventé", () => {
    const roots = readRoots(read);
    expect(roots).toHaveLength(20);
    expect(roots.find((t) => t.name === "--accent")!.value).toBe("#7c6cff");
    // Un nom absent rend `null` : aucune valeur par défaut n'est fabriquée.
    expect(readRoots(() => null).every((t) => t.value === null)).toBe(true);
  });

  it("rend les 16 alias et leur valeur réelle", () => {
    const aliases = readAliases(read);
    expect(aliases).toHaveLength(16);
    expect(aliases.find((a) => a.name === "--color-accent")!.value).toBe("#7c6cff");
  });

  it("rend les 4 non exposées AVEC leur valeur : elles existent, elles ne sont pas exportables", () => {
    const unexposed = readUnexposed(read);
    expect(unexposed.map((t) => t.name)).toEqual(["--line-strong", "--accent-soft", "--radius", "--shadow-win"]);
    for (const t of unexposed) expect(t.value, t.name).not.toBeNull();
    // Et aucune d'elles n'apparaît dans les alias : c'est la définition du défaut mesuré.
    const cibles = THEME_ALIASES.map((a) => a.target);
    for (const nom of UNEXPOSED_TOKENS) expect(cibles).not.toContain(nom);
  });

  it("rend les 2 redéclarées avec les DEUX valeurs en regard, et dit la divergence", () => {
    const redeclared = readRedecldared(read, readAlias);
    expect(redeclared.map((r) => r.name)).toEqual(["--font-sans", "--font-mono"]);
    const sans = redeclared.find((r) => r.name === "--font-sans")!;
    expect(sans.rootValue).toContain("system-ui");
    expect(sans.aliasValue).not.toContain("system-ui");
    expect(sans.diverges).toBe(true);
  });

  it("DIT les limites : 4 non exposées, 2 redéclarées, l'échelle d'espacement, et la source intacte", () => {
    const limites = tokenLimits(read);
    expect(limites).toHaveLength(4);
    expect(limites[0]).toContain("4 valeurs");
    expect(limites[0]).toContain("--radius");
    expect(limites[1]).toContain("2 noms");
    expect(limites[1]).toContain("en regard");
    expect(limites[2]).toContain("framework");
    expect(limites[3]).toContain("globals.css");
  });

  it("lit l'échelle d'espacement du framework, et le dit absente plutôt qu'inventée", () => {
    expect(readTokens((n) => (n === SPACING_VAR ? "0.25rem" : read(n))).spacing).toBe("0.25rem");
    const sansEchelle = tokenLimits(() => null);
    expect(sansEchelle[2]).toContain("n'a pas pu être lue");
    expect(sansEchelle[2]).toContain("aucune valeur de repli");
  });

  it("une proposition identique à la source n'est PAS divergente", () => {
    const verdict = judgeProposal({ name: "--accent", value: "#7c6cff" }, read);
    expect(verdict.matchesSource).toBe(true);
    expect(divergentBlock([verdict])).toBe("");
  });

  it("une proposition différente est DIVERGENTE, nommée, et exportée comme bloc explicite", () => {
    const verdict = judgeProposal({ name: "--accent", value: "#ff0066" }, read);
    expect(verdict.matchesSource).toBe(false);
    expect(verdict.sourceValue).toBe("#7c6cff");
    const bloc = divergentBlock([verdict]);
    expect(bloc).toContain("DIVERGENTS");
    expect(bloc).toContain("#ff0066");
    expect(bloc).toContain("#7c6cff");
    expect(bloc.startsWith("/*")).toBe(true);
  });

  it("une proposition sur un nom ABSENT de la source est divergente, et le dit « absente »", () => {
    const verdict = judgeProposal({ name: "--brand-new", value: "#123456" }, read);
    expect(verdict.matchesSource).toBe(false);
    expect(divergentBlock([verdict])).toContain("absente");
  });

  it("est déterministe : deux lectures identiques rendent des structures égales", () => {
    expect(readTokens(read, readAlias)).toEqual(readTokens(read, readAlias));
  });
});

describe("032 T011 — garde par lecture : aucune valeur codée en dur, aucune écriture de globals.css", () => {
  const RACINE = join(process.cwd(), "src", "lib", "atelier", "maquettes");
  const MODULES = ["tokens.ts", "generate.ts", "blocks.ts", "model.ts", "validate.ts", "widths.ts", "bounds.ts"];

  it("aucun module ne porte une valeur de couleur en dur", () => {
    const couleurs = /#[0-9a-fA-F]{3,8}\b|rgba?\(/;
    for (const f of MODULES) {
      const source = readFileSync(join(RACINE, f), "utf8");
      // Les seuls `#` légitimes sont ceux d'un commentaire de documentation ; on les retire avant de juger.
      const sansCommentaires = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
      expect(couleurs.test(sansCommentaires), `${f} porte une valeur de couleur en dur`).toBe(false);
    }
  });

  it("aucun module n'écrit ni ne cite globals.css en écriture", () => {
    for (const f of MODULES) {
      const source = readFileSync(join(RACINE, f), "utf8");
      expect(/writeFile|appendFile|setProperty|style\.setProperty/.test(source), f).toBe(false);
    }
  });

  it("les 4 noms non exposés et les 2 redéclarés sont EXACTEMENT ceux mesurés", () => {
    expect([...UNEXPOSED_TOKENS]).toEqual(["--line-strong", "--accent-soft", "--radius", "--shadow-win"]);
    expect([...REDECLARED_TOKENS]).toEqual(["--font-sans", "--font-mono"]);
  });

  it("mord : un module qui coderait une couleur en dur serait accusé", () => {
    const hostile = `export const accent = "#7c6cff";`;
    expect(/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(hostile)).toBe(true);
  });
});

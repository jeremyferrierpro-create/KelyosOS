import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * specs/043 T017 (FR-003) — la garde d'**absence**.
 *
 * FR-003 ne dit pas « le moteur ne doit pas appeler le réseau » : il dit qu'**aucun** appel réseau,
 * **aucun** disque, **aucun** LLM ne se trouve dans le chemin de calcul. Une promesse se relit une
 * fois et se brise sans bruit ; cette garde **passe au scalpel les fichiers**, donc une `fetch`
 * ajoutée demain dans `regie.ts` la fait rougir le jour même.
 *
 * Ce qui est **écrit** et ce qui est **utilisé** sont séparés : les en-têtes des modules citent
 * `process`, `fs` ou `fetch` pour dire qu'ils n'y ont pas droit. Le scan **ôte les commentaires**
 * avant de juger — il asserte sur le code exécutable, pas sur la prose.
 */
const DOSSIER = join(process.cwd(), "src", "lib", "pricing");

/** Les seize modules engagés par `plan.md` § 2.2. Un module de moins = garde rouge. */
const MODULES_ATTENDUS = [
  "refs.ts",
  "money.ts",
  "rate-card.ts",
  "margin.ts",
  "flat.ts",
  "regie.ts",
  "internal-cost.ts",
  "rework.ts",
  "recurring.ts",
  "training.ts",
  "vat.ts",
  "fx.ts",
  "schedule.ts",
  "lateness.ts",
  "versions.ts",
  "engine.ts",
] as const;

/** Interdits dans le chemin de calcul (FR-003), cherchés **hors commentaires et hors chaîne vide**. */
const INTERDITS: Array<[nom: string, motif: RegExp]> = [
  ["require(", /require\s*\(/],
  ["module node:", /from\s+["']node:/],
  ["module npm (hors ./)", /from\s+["'](?!\.)[^"']*["']/],
  ["process.", /\bprocess\s*\./],
  ["fetch(", /\bfetch\s*\(/],
  ["@/lib/db", /@\/lib\/db/],
  ["drizzle", /\bdrizzle\b/],
  ["neondatabase", /neondatabase/],
  ["llm", /\bllm\b/i],
  ["Date.now()", /Date\s*\.\s*now\s*\(/],
  ["new Date()", /new\s+Date\s*\(\s*\)/],
  ["Math.random", /Math\s*\.\s*random/],
  ["globalThis", /\bglobalThis\b/],
];

/** Ôte les commentaires (bloc puis ligne) : le scan juge le **code exécutable**, pas la prose. */
function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

/** Un module ne peut importer **que** ses voisins de `src/lib/pricing/` (closure du moteur). */
function importsLocaux(source: string): string[] {
  return [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
}

describe("043 T017 — le chemin de calcul ne touche ni disque, ni réseau, ni LLM (prouvé par structure)", () => {
  it("les seize modules existent, et aucun ne contient un seul des interdits", () => {
    const fichiers = readdirSync(DOSSIER).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    for (const attendu of MODULES_ATTENDUS) {
      expect(fichiers, `module de tarification absent : ${attendu}`).toContain(attendu);
    }
    expect(fichiers.length).toBeGreaterThanOrEqual(MODULES_ATTENDUS.length);

    const relevés: Array<{ fichier: string; motifs: string[] }> = [];
    for (const f of MODULES_ATTENDUS) {
      const nu = horsCommentaires(readFileSync(join(DOSSIER, f), "utf8"));
      const motifs = INTERDITS.filter(([, motif]) => motif.test(nu)).map(([nom]) => nom);
      if (motifs.length > 0) relevés.push({ fichier: f, motifs });
    }
    expect(relevés, JSON.stringify(relevés)).toEqual([]);
  });

  it("le graphe d'imports reste fermé sur le dossier : la donnée arrive par argument, jamais par appel", () => {
    const horsDossier: Array<{ fichier: string; import: string }> = [];
    for (const f of MODULES_ATTENDUS) {
      for (const specifier of importsLocaux(readFileSync(join(DOSSIER, f), "utf8"))) {
        if (!specifier.startsWith("./")) horsDossier.push({ fichier: f, import: specifier });
      }
    }
    expect(horsDossier, JSON.stringify(horsDossier)).toEqual([]);

    // Et cette garde **mord** : le même scan sur un faux module qui importe `node:fs` doit le désigner.
    const faux = 'import { readFileSync } from "node:fs";\n// process, fetch, llm : rien de tout ça.\n';
    const nu = horsCommentaires(faux);
    expect(INTERDITS.filter(([, motif]) => motif.test(nu)).map(([nom]) => nom)).toContain("module node:");
    expect(nu).not.toMatch(/\bprocess\s*\./); // le mot du commentaire n'est pas un appel
  });
});

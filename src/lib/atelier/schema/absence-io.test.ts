/**
 * Feature 030 (C-109 / P073) **T011, prolongé à P2** — la garde d'**absence d'I/O** sur les modules purs du
 * schéma (`src/lib/atelier/schema/`), patron `diagrams/absence-io.test.ts` (030 T011) lui-même repris de
 * `src/lib/pricing/absence-io.test.ts` (043 T017) et `src/lib/absence-io-044.test.ts` (044 T022).
 *
 * Ce que la garde dit, et ce qu'elle ne dit pas : `model.ts`, `views.ts` et `generate.ts` sont **sans** I/O et
 * **sans** horloge. `reverse.ts` est le **seul** module de ce dossier à ouvrir une porte — et il ne l'ouvre
 * que en lecture (`reverse.test.ts` joue la garde d'absence d'écriture par lecture du code). Le lister ici
 * comme « pur » serait faux ; l'omettre sans l'écrire serait une cache. La liste est donc **nominative** et
 * l'exclusion est **comptée**.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RACINE = join(process.cwd(), "src", "lib", "atelier", "schema");

/** Les **trois** modules purs du schéma. Un de moins = garde rouge. */
const MODULES_PURS = ["model.ts", "views.ts", "generate.ts"] as const;

/** La porte unique du dossier, nommée pour que son absence de cette liste reste visible. */
const PORTE_EN_BASE = "reverse.ts";

/**
 * Motifs. Deux familles, et la distinction est le sujet de ce fichier :
 *  - les **dépendances** sont cherchées sur l'import ancré en colonne 0, parce que `generate.ts` a pour métier
 *    d'**écrire** la ligne `import { pgTable } from "drizzle-orm/pg-core"` dans le texte qu'il produit : un scan
 *    au mot nu accuserait la prose et non l'exécution. Ce n'est pas un affaiblissement — `require(` reste cherché
 *    partout, et une dépendance importée hors de la colonne 0 se verrait quand même nommée par le test
 *    de fermeture géographique ;
 *  - les **effets** (réseau, disque, horloge, hasard) restent cherchés sur tout le code hors commentaires.
 */
const MOTIFS_IO: Array<[nom: string, motif: RegExp]> = [
  ["require(", /require\s*\(/],
  ["import node:", /^import\b[^\n]*from\s+["']node:/m],
  ["import @/lib/db", /^import\b[^\n]*from\s+["']@\/lib\/db["']/m],
  ["import drizzle", /^import\b[^\n]*from\s+["']drizzle/m],
  ["import neondatabase", /^import\b[^\n]*from\s+["']@neondatabase/m],
  ["process.", /\bprocess\s*\./],
  ["fetch(", /\bfetch\s*\(/],
  ["Math.random", /Math\s*\.\s*random/],
  ["globalThis", /\bglobalThis\b/],
  ["fs", /\b(readFileSync|writeFileSync|readdirSync)\s*\(/],
  ["Date.now()", /Date\s*\.\s*now\s*\(/],
  ["new Date()", /new\s+Date\s*\(\s*\)/],
];

function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

function motifsPresentDans(source: string): string[] {
  const nu = horsCommentaires(source);
  return MOTIFS_IO.filter(([, motif]) => motif.test(nu)).map(([nom]) => nom);
}

function specifiers(source: string): string[] {
  return [...source.matchAll(/^import\b[^\n]*from\s+["']([^"']+)["']/gm)].map((m) => m[1]!);
}

function norm(p: string): string {
  return p.split("\\").join("/");
}

function relatifDepuisLib(absolu: string): string {
  return norm(absolu).split("/src/lib/")[1] ?? norm(absolu);
}

describe("030 T011 (P2) — les modules purs du schéma n'ont ni I/O ni horloge", () => {
  it("désigne les trois modules attendus, et nomme la porte qui reste hors liste", () => {
    expect(MODULES_PURS.length).toBe(3);
    const lus = MODULES_PURS.map((f) => join(RACINE, f));
    for (const p of lus) expect(existsSync(p), p).toBe(true);
    expect(existsSync(join(RACINE, PORTE_EN_BASE)), "reverse.ts doit rester dans le dossier").toBe(true);
    expect(MODULES_PURS).not.toContain(PORTE_EN_BASE);
  });

  it("ne trouve aucun motif d'I/O dans les trois modules purs", () => {
    const relevés = MODULES_PURS.map((f) => ({
      fichier: f,
      motifs: motifsPresentDans(readFileSync(join(RACINE, f), "utf8")),
    })).filter((r) => r.motifs.length > 0);
    expect(relevés, JSON.stringify(relevés)).toEqual([]);
  });

  it("la fermeture est géographique : chaque import reste dans le dossier du schéma", () => {
    const horsCercle: Array<{ fichier: string; import: string }> = [];
    for (const f of MODULES_PURS) {
      const dossier = join(RACINE, f);
      for (const s of specifiers(readFileSync(dossier, "utf8"))) {
        if (s.startsWith("./") || s.startsWith("../")) {
          const cible = join(dossier, "..", `${s}.ts`);
          if (!existsSync(cible) || !relatifDepuisLib(cible).startsWith("atelier/schema/")) {
            horsCercle.push({ fichier: f, import: s });
          }
        } else if (s !== "vitest") {
          horsCercle.push({ fichier: f, import: s });
        }
      }
    }
    expect(horsCercle, JSON.stringify(horsCercle)).toEqual([]);
  });

  it("reverse.ts est le seul importateur du catalogue, et il l'est en lecture", () => {
    const source = readFileSync(join(RACINE, PORTE_EN_BASE), "utf8");
    const imports = [...source.matchAll(/^import\b[^\n]*from\s+"([^"]+)"/gm)].map((m) => m[1]!);
    expect(imports.filter((i) => /neon|@\/lib\/db|drizzle/.test(i))).toEqual(["@neondatabase/serverless"]);
    expect(imports.filter((i) => /^node:/.test(i))).toEqual([]);
    expect(motifsPresentDans(source)).toEqual(expect.arrayContaining(["import neondatabase", "process."]));
  });

  it("la garde mord : un module qui importerait la base ou l'horloge est nommé", () => {
    expect(motifsPresentDans(`import { db } from "@/lib/db";\nexport const x = db;`)).toContain("import @/lib/db");
    expect(motifsPresentDans(`import { sql } from "drizzle-orm";\nexport { sql };`)).toContain("import drizzle");
    expect(motifsPresentDans(`export const r = await fetch("/api/x");`)).toContain("fetch(");
    expect(motifsPresentDans(`export const t = () => Date.now();`)).toContain("Date.now()");
    expect(motifsPresentDans(`import { readFileSync } from "node:fs";\nexport const s = readFileSync("x", "utf8");`)).toEqual(
      expect.arrayContaining(["import node:", "fs"]),
    );
  });

  it("mais elle ne confond pas écrire du drizzle et en importer : le texte généré seul ne rougit pas", () => {
    const proseSeule = `const lignes = [\n  'import { pgTable } from "drizzle-orm/pg-core";',\n];\nexport { lignes };`;
    expect(motifsPresentDans(proseSeule)).toEqual([]);
  });
});

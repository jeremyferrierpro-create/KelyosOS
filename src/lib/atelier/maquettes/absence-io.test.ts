/**
 * Atelier maquettage — **garde d'absence d'I/O** sur les modules purs (`specs/032`, T009).
 *
 * Patron `src/lib/atelier/schema/absence-io.test.ts` (030 T011), lui-même repris de
 * `src/lib/pricing/absence-io.test.ts` (043) et `src/lib/absence-io-044.test.ts` (044).
 *
 * Ce que la garde dit, et ce qu'elle ne dit pas : `blocks.ts`, `model.ts`, `validate.ts`, `widths.ts`,
 * `tokens.ts`, `generate.ts` et `bounds.ts` sont **sans** I/O, **sans** horloge, **sans** hasard. Le lecteur de
 * jetons reçoit son **lecteur injecté** — il ne touche pas `document` lui-même. La liste est **nominative** et
 * l'exclusion est **comptée** : un module oublié ne passe pas inaperçu.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RACINE = join(process.cwd(), "src", "lib", "atelier", "maquettes");

/** Les modules **purs** de l'unité. Un de moins, ou un de plus, met la garde en rouge. */
const MODULES_PURS = [
  "blocks.ts",
  "model.ts",
  "validate.ts",
  "widths.ts",
  "tokens.ts",
  "generate.ts",
  "bounds.ts",
] as const;

/**
 * Motifs d'**effet** : réseau, disque, base, horloge, hasard, DOM, React. Cherchés sur le code **hors
 * commentaires** — une phrase qui *parle* de `fetch` n'est pas un `fetch`.
 */
const MOTIFS_IO: Array<[string, RegExp]> = [
  ["require(", /require\s*\(/],
  ["import node:", /^import\b[^\n]*from\s+["']node:/m],
  ["import @/lib/db", /^import\b[^\n]*from\s+["']@\/lib\/db["']/m],
  ["import drizzle", /^import\b[^\n]*from\s+["']drizzle/m],
  ["import neondatabase", /^import\b[^\n]*from\s+["']@neondatabase/m],
  ["import react", /^import\b[^\n]*from\s+["']react["']/m],
  ["process.", /\bprocess\s*\./],
  ["fetch(", /\bfetch\s*\(/],
  ["Math.random", /Math\s*\.\s*random/],
  ["globalThis", /\bglobalThis\b/],
  ["fs", /\b(readFileSync|writeFileSync|readdirSync|writeFile|readFile)\s*\(/],
  ["Date.now()", /Date\s*\.\s*now\s*\(/],
  ["new Date()", /new\s+Date\s*\(\s*\)/],
  ["document.", /\bdocument\s*\./],
  ["window.", /\bwindow\s*\./],
  ["localStorage", /\blocalStorage\b/],
  ["eval(", /\beval\s*\(/],
];

function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

function motifsPresentsDans(source: string): string[] {
  const nu = horsCommentaires(source);
  return MOTIFS_IO.filter(([, motif]) => motif.test(nu)).map(([nom]) => nom);
}

describe("032 T009 — les modules de l'atelier maquettage n'ont ni I/O, ni horloge, ni DOM", () => {
  it("désigne les sept modules purs, et ils existent tous", () => {
    expect(MODULES_PURS).toHaveLength(7);
    for (const f of MODULES_PURS) expect(existsSync(join(RACINE, f)), f).toBe(true);
  });

  it("n'oublie aucun module du dossier : chaque fichier non-test est déclaré ou nommé", () => {
    const fichiers = readdirSync(RACINE).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const nonDeclares = fichiers.filter((f) => !(MODULES_PURS as readonly string[]).includes(f));
    // Aucun module n'est hors liste sans le dire : la liste est exhaustive par construction.
    expect(nonDeclares).toEqual([]);
  });

  it("ne trouve aucun motif d'I/O dans les sept modules", () => {
    for (const f of MODULES_PURS) {
      const source = readFileSync(join(RACINE, f), "utf8");
      expect(motifsPresentsDans(source), `${f} → ${motifsPresentsDans(source).join(", ")}`).toEqual([]);
    }
  });

  it("la garde MORDE : un cas de contrôle qui contient un `fetch` est accusé", () => {
    const hostile = `export function x() { return fetch("/api"); }`;
    expect(motifsPresentsDans(hostile)).toContain("fetch(");
    const horloge = `export const t = () => Date.now();`;
    expect(motifsPresentsDans(horloge)).toContain("Date.now()");
    const dom = `export const r = () => document.documentElement;`;
    expect(motifsPresentsDans(dom)).toContain("document.");
  });

  it("la garde ne mord PAS sur un commentaire qui parle d'un `fetch`", () => {
    const prose = `/** Ce module ne fait aucun fetch et ne lit aucun document. */\nexport const x = 1;`;
    expect(motifsPresentsDans(prose)).toEqual([]);
  });

  it("aucun module n'importe un composant React ni un module interne du dépôt, sauf la source des bornes", () => {
    // `bounds.ts` lit `@/lib/devtools/limits` : c'est **voulu** (FR-014 : une seule source des bornes, aucune
    // recopie). L'exception est donc **nominative et comptée** — un second import interne ferait échouer la garde.
    const EXCEPTIONS: ReadonlyArray<{ file: string; specifier: string }> = [
      { file: "bounds.ts", specifier: "@/lib/devtools/limits" },
    ];
    for (const f of MODULES_PURS) {
      const source = readFileSync(join(RACINE, f), "utf8");
      const imports = [...source.matchAll(/^import\b[^\n]*from\s+["']([^"']+)["']/gm)].map((m) => m[1]!);
      for (const spec of imports) {
        const autorise = spec.startsWith(".") || EXCEPTIONS.some((e) => e.file === f && e.specifier === spec);
        expect(autorise, `${f} importe ${spec}`).toBe(true);
      }
    }
    expect(EXCEPTIONS).toHaveLength(1);
  });
});

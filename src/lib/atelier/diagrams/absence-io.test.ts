/**
 * Feature 030 (C-109 / P073) **T011** — la garde d'**absence d'I/O** sur les modules purs du moteur de rendu.
 *
 * LE PATRON VIENT DE `src/lib/pricing/absence-io.test.ts` (043 T017) puis de `src/lib/absence-io-044.test.ts`
 * (044 T022), relus sur leur objet avant copiage. Ce qui change ici : l'atelier **n'a aucune** porte d'entrée
 * réseau à franchir — le moteur de rendu est écrit dans le dépôt parce qu'aucune dépendance de rendu n'existe
 * (`spec.md` § 1 ligne 1, mesure `30` dépendances). La fermeture est donc **géographique** (tous les imports
 * se résolvent dans `src/lib/atelier/diagrams/`) **et** thématique (aucun motif d'I/O, aucune horloge).
 *
 * L'horloge est interdite ICI sans exception : un rendu dont la sortie dépend de l'heure ne peut plus être
 * prouvé re-jouable (`SC-001`). Ce n'est pas une économie, c'est la condition de la preuve live de T024.
 *
 * PROLONGÉE EN T022 (`specs/030`, écran) : la liste passe de **sept** à **huit** modules avec `png.ts`,
 * l'export par Canvas. La fermeture gagne donc le **DOM** (`document`, `window`, `new Image(`, `toBlob(`,
 * `createElement(`) : la couture navigateur est la porte du **seul** module qui n'a pas à l'être. Ce n'est
 * pas un élargissement de ce qui est permis — c'est la seconde moitié de ce qui est défendu, écrite au
 * moment précis où un module de rendu aurait pu, sans bruit, commencer à dessiner dans une fenêtre.
 *
 * La garde **mord** : le dernier test lui jette sous les yeux un fichier qui appelle `fetch` et un qui lit
 * `Date.now()`, et exige qu'elle les nomme. Une garde qui n'a jamais rougi n'a pas montré qu'elle le pouvait.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RACINE = join(process.cwd(), "src", "lib", "atelier", "diagrams");

/** Les **huit** modules purs engagés (`plan.md` § 2, plus `png.ts` de T022). Un de moins = garde rouge. */
const MODULES_ENGAGES = [
  "kinds.ts",
  "model.ts",
  "parse.ts",
  "layout.ts",
  "svg.ts",
  "templates.ts",
  "render.ts",
  "png.ts",
] as const;

/** Motifs interdits — repris de `043`/`044`, plus l'horloge **sans exception** ici (voir l'en-tête). */
const MOTIFS_IO: Array<[nom: string, motif: RegExp]> = [
  ["require(", /require\s*\(/],
  ["node:", /from\s+["']node:/],
  ["process.", /\bprocess\s*\./],
  ["fetch(", /\bfetch\s*\(/],
  ["@/lib/db", /@\/lib\/db/],
  ["drizzle", /\bdrizzle\b/],
  ["neondatabase", /neondatabase/],
  ["Math.random", /Math\s*\.\s*random/],
  ["globalThis", /\bglobalThis\b/],
  ["fs", /\b(readFileSync|writeFileSync|readdirSync)\s*\(/],
  ["Date.now()", /Date\s*\.\s*now\s*\(/],
  ["new Date()", /new\s+Date\s*\(\s*\)/],
  // T022 : le **DOM** est une porte, pas un détail. La couture `new Image()` → `toBlob` vit dans
  // l'écran (`Diagrammes.tsx`) ; un module de rendu qui la prendrait cesserait d'être rejouable en
  // node, donc prouvable hors navigateur. `getContext("2d")` n'est **pas** un motif : c'est une
  // signature d'interface, et le module qui la déclare ne l'appelle pas.
  //
  // Chaque motif désigne une **forme d'utilisation**, pas un mot : `document` seul rougeait sur la
  // prose de `svg.ts` (« un document SVG imbriqué », mesure du lot T020–T023). Le mot n'ouvre aucune
  // porte ; `document.` en ouvre une. Un motif qui rougit sur la langue se finit par être retiré,
  // donc la porte est jugée par sa forme et non par son nom.
  ["document", /\bdocument\s*[.\[]/],
  ["window", /\bwindow\s*\./],
  ["new Image()", /new\s+Image\s*\(/],
  ["toBlob(", /\.toBlob\s*\(/],
  ["createElement(", /createElement\s*\(/],
];

/** Ôte les commentaires (bloc puis ligne) : le scan juge le **code exécutable**, pas la prose. */
function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

function motifsPresentDans(source: string): string[] {
  const nu = horsCommentaires(source);
  return MOTIFS_IO.filter(([, motif]) => motif.test(nu)).map(([nom]) => nom);
}

function specifiers(source: string): string[] {
  return [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
}

/** Séparateurs `/` : Windows rend des `\` et une comparaison de chemin doit rester lisible. */
function norm(p: string): string {
  return p.split("\\").join("/");
}

describe("030 T011 — le moteur de rendu ne touche ni réseau, ni disque, ni base, ni horloge", () => {
  it("les huit modules existent et ne portent aucun motif interdit", () => {
    const manquants = MODULES_ENGAGES.filter((f) => !existsSync(join(RACINE, f)));
    expect(manquants, JSON.stringify(manquants)).toEqual([]);
    expect(MODULES_ENGAGES).toHaveLength(8);

    const relevés = MODULES_ENGAGES.map((f) => ({
      fichier: f,
      motifs: motifsPresentDans(readFileSync(join(RACINE, f), "utf8")),
    })).filter((r) => r.motifs.length > 0);
    expect(relevés, JSON.stringify(relevés)).toEqual([]);
  });

  it("la fermeture est géographique : chaque import reste dans le dossier du moteur", () => {
    const horsCercle: Array<{ fichier: string; import: string }> = [];
    for (const f of MODULES_ENGAGES) {
      const dossier = join(RACINE, f);
      for (const s of specifiers(readFileSync(dossier, "utf8"))) {
        if (s.startsWith("./") || s.startsWith("../")) {
          const cible = norm(join(dossier, "..", `${s}.ts`));
          if (!existsSync(cible) || !cible.startsWith(`${norm(RACINE)}/`)) {
            horsCercle.push({ fichier: f, import: s });
          }
        } else {
          horsCercle.push({ fichier: f, import: s });
        }
      }
    }
    expect(horsCercle, JSON.stringify(horsCercle)).toEqual([]);
  });

  it("la liste des motifs couvre réseau, disque, base, exécution, temps et DOM", () => {
    const noms = MOTIFS_IO.map(([nom]) => nom);
    expect(noms.filter((n) => /fetch|node:|require|process/.test(n)).length).toBeGreaterThanOrEqual(3);
    expect(noms.filter((n) => /db|drizzle|neon/.test(n)).length).toBeGreaterThanOrEqual(2);
    expect(noms.filter((n) => /horloge|Date|random/.test(n)).length).toBeGreaterThanOrEqual(2);
    expect(noms.filter((n) => /document|window|Image|toBlob|createElement/.test(n))).toHaveLength(5);
  });
});

describe("030 T011 — la garde mord", () => {
  it("désigne un module qui appellerait le réseau", () => {
    expect(motifsPresentDans(`const r = await fetch("/api/x");\nexport { r };`)).toContain("fetch(");
  });

  it("désigne un module qui lirait l'horloge", () => {
    expect(motifsPresentDans(`export const t = () => Date.now();`)).toContain("Date.now()");
    expect(motifsPresentDans(`export const d = new Date();`)).toContain("new Date()");
  });

  it("désigne un module qui importerait la base", () => {
    expect(motifsPresentDans(`import { db } from "@/lib/db";\nexport { db };`)).toContain("@/lib/db");
    expect(motifsPresentDans(`import { sql } from "drizzle-orm";\nexport { sql };`)).toContain("drizzle");
  });

  it("ne juge pas la prose : un commentaire qui nomme un interdit reste vert", () => {
    expect(motifsPresentDans("// ce module n'appelle jamais fetch( ni ne lit Date.now()\nexport const a = 1;")).toEqual([]);
    expect(horsCommentaires("/* fetch( */\n// Date.now()\nconst x = 1;")).not.toMatch(/fetch\s*\(|Date\.now/);
  });

  it("désigne un module qui prendrait la porte du DOM (T022, `png.ts`)", () => {
    const quiDessine =
      'const support = document.createElement("canvas");\nconst img = new Image();\nexport { support, img };';
    const releves = motifsPresentDans(quiDessine);
    expect(releves).toContain("document");
    expect(releves).toContain("createElement(");
    expect(releves).toContain("new Image()");
    expect(motifsPresentDans("c.toBlob((b) => b);")).toContain("toBlob(");
    // La prose de `png.ts` NOMME la porte sans la franchir : elle ne doit pas rougir la garde.
    expect(motifsPresentDans("/* fenêtre : new Image(), document, toBlob */\nexport const a = 1;")).toEqual([]);
    // Idem pour une chaîne de texte : `svg.ts` décrit « un document SVG imbriqué » dans un libellé.
    expect(motifsPresentDans('export const refus = { motif: "un document SVG imbriqué" };')).toEqual([]);
  });
});

// specs/032 (C-111 / P074) — relecture de la spec AVANT l'inscription au registre (FR-004).
// Deux questions, toutes deux mesurées : (1) les compteurs que l'admission va citer sont-ils ceux du fichier ?
// (2) chaque référence `chemin:ligne` citée pointe-t-elle un fichier réel, une ligne réelle, et le motif attendu ?
// Lecture seule : aucun fichier modifié, aucune base touchée, aucune valeur d'environnement lue.
import { readFileSync, existsSync, statSync } from "node:fs";

const SPEC = "specs/032-atelier-maquettage/spec.md";
const s = readFileSync(SPEC, "utf8");
const lignes = s.split("\n");
let rouge = 0;
const ok = (m) => console.log("  [OK]", m);
const non = (m) => { console.log("  [ROUGE]", m); rouge++; };

console.log("=== 1. Compteurs de la spec (dérivés du fichier, pas déclarés) ===");
const compte = (re) => (s.match(re) || []).length;
// Le tableau des courses de sonde (en tête) porte aussi des lignes `| 1 |` : le compte de §1 est
// SCOPÉ entre `## 1.` et `## 2.`, sinon il rend 17 pour 13 (première course de cette relecture, corrigé).
const section1 = s.split(/^## 1\./m)[1].split(/^## 2\./m)[0];
const attending = [
  ["sections `## N.`", compte(/^## \d+\./gm), 10],
  ["lignes de mesure (§1)", section1.split("\n").filter((l) => /^\| \d+ \|/.test(l)).length, 13],
  ["FR-", compte(/^- \*\*FR-\d+\*\*/gm), 21],
  ["décisions D-", compte(/^\| \*\*D-\d+\*\*/gm), 10],
  ["écarts E-", compte(/^\| \*\*E\d+\*\*/gm), 10],
  ["SC-", compte(/^\| \*\*SC-\d+\*\*/gm), 11],
  ["parcours P-", compte(/^\| \*\*P\d+\*\*/gm), 6],
  ["puces hors périmètre (§10)", s.split("## 10.")[1].split("\n").filter((l) => l.startsWith("- ")).length, 7],
];
for (const [nom, rendu, attendu] of attending) {
  if (rendu === attendu) ok(`${nom} : ${rendu}`);
  else non(`${nom} : rendu ${rendu}, attendu ${attendu}`);
}
// Les identifiants sont-ils continus et sans doublon ? (un trou ou un doublon = une consigne qui se perd)
for (const [prefixe, re] of [["FR", /^- \*\*FR-(\d+)\*\*/gm], ["SC", /^\| \*\*SC-(\d+)\*\*/gm], ["D", /^\| \*\*D-(\d+)\*\*/gm]]) {
  const ids = [...s.matchAll(re)].map((m) => Number(m[1]));
  const attendu = ids.map((_, i) => i + 1);
  if (JSON.stringify(ids) === JSON.stringify(attendu)) ok(`${prefixe} continus 1..${ids.length}, aucun doublon`);
  else non(`${prefixe} : suite rendue ${ids.join(",")}`);
}
console.log(`  taille : ${statSync(SPEC).size} octets · ${lignes.length} lignes`);

console.log("\n=== 2. Références `chemin:ligne` citées par la spec ===");
// Motifs attendus : la référence ne doit pas seulement EXISTER, elle doit dire ce que la spec prétend.
const motifs = [
  ["src/lib/validators/index.ts", 49, /z\.enum\(\["spec", "code", "design", "test", "doc", "dwwm_deliverable", "diagram", "schema_model"\]\)/],
  ["src/lib/validators/index.test.ts", 60, /valeurs\.length\)\.toBe\(8\)/],
  ["src/app/api/artifacts/route.ts", 42, /case "design":/],
  ["src/lib/persistenceClient.ts", 274, /case "design":/],
  ["src/lib/types.ts", 111, /"md" \| "code" \| "data" \| "note" \| "image"/],
  ["src/components/apps/ecran-diagrammes-surface.test.ts", 79, /toHaveLength\(12\)/],
  ["src/components/apps/ecran-diagrammes-surface.test.ts", 105, /case "/],
  ["src/lib/voice/commands.ts", 123, /diagrammes:.*"atelier"/],
  ["src/lib/voice/commands.ts", 279, /Ouvrir \$\{APP_MAP\[appId\]\.name\}/],
  ["src/lib/voice/commands.test.ts", 246, /affiche l'atelier/],
  ["src/lib/voice/commands.test.ts", 263, /Object\.keys\(VOICE_APP_ALIASES\)/],
  ["src/lib/kernel/tools-dev.ts", 321, /subpath: z\.string\(\)\.min\(1\)\.max\(200\)/],
  ["src/lib/kernel/tools-dev.ts", 323, /500_000/],
  ["src/lib/devtools/limits.ts", 37, /fileWrite:/],
  ["src/lib/devtools/commands.ts", 421, /createOnly: !bareOverwrite/],
  ["src/store/useKelyos.ts", 1299, /runGovernedTool: async/],
  ["src/components/apps/Terminal.tsx", 123, /out\.kind === "tool"/],
  ["src/lib/kernel/execution.ts", 141, /high-risk/],
  ["src/app/globals.css", 3, /design tokens/i],
  ["node_modules/tailwindcss/theme.css", 325, /--spacing: 0\.25rem/],
  ["node_modules/tailwindcss/theme.css", 327, /--breakpoint-sm: 40rem/],
  ["node_modules/tailwindcss/theme.css", 329, /--breakpoint-lg: 64rem/],
  ["specs/030-atelier-diagrammes/spec.md", 21, /APPS\.length/],
  ["src/lib/catalogue/gaps.ts", 39, /maquette/],
  ["src/lib/catalogue/skills.ts", 338, /ui-ux-designer/],
  ["src/lib/workspace/service.test.ts", 55, /mkdtempSync/],
  ["src/lib/db/migrations/journal.test.ts", 38, /breakpoints/],
  ["src/lib/db/migrations/fk-set-null.test.ts", 61, /statement-breakpoint/],
  ["src/lib/db/migrations/apply-all-plan.test.ts", 91, /statement-breakpoint/],
];
for (const [f, n, re] of motifs) {
  if (!existsSync(f)) { non(`${f} ABSENT`); continue; }
  const src = readFileSync(f, "utf8").split("\n");
  if (n > src.length) { non(`${f}:${n} — le fichier n'a que ${src.length} lignes`); continue; }
  const ligne = src[n - 1];
  if (re.test(ligne)) ok(`${f}:${n} — motif trouvé`);
  else non(`${f}:${n} — motif ${re} INTROUVABLE : « ${ligne.trim().slice(0, 110)} »`);
}

// Toutes les références `chemin.ext:ligne` du texte. Une forme COURTE (`voice/commands.ts:279`) est
// résolue par suffixe contre les chemins pleins cités : si plusieurs fichiers portent le même suffixe,
// la référence est AMBIGUË et c'est un défaut de la spec, pas de la relecture.
const pleins = [...new Set([
  ...[...s.matchAll(/((?:src|specs|docs|log|node_modules|drizzle|scripts|e2e)\/[A-Za-z0-9_./@-]+\.(?:ts|tsx|css|md|mjs)):\d+/g)].map((m) => m[1]),
  ...motifs.map(([f]) => f),
])];
const citees = [...s.matchAll(/([A-Za-z0-9_./@-]+\.(?:ts|tsx|css|md|mjs)):(\d+)/g)].map((m) => [m[1], Number(m[2])]);
const uniques = [...new Map(citees.map((c) => [`${c[0]}:${c[1]}`, c])).values()];
let resolues = 0;
for (const [f, n] of uniques) {
  let chemin = f.startsWith("@/") ? `src/${f.slice(2)}` : f;
  if (!existsSync(chemin)) {
    const candidats = pleins.filter((p) => p === chemin || p.endsWith(`/${chemin}`));
    if (candidats.length === 1) chemin = candidats[0];
    else { non(`référence ${f}:${n} → ${candidats.length === 0 ? "aucun chemin plein cité ne se termine ainsi" : `AMBIGUË (${candidats.length}) : ${candidats.join(" | ")}`}`); continue; }
  }
  const src = readFileSync(chemin, "utf8").split("\n");
  if (n > src.length) non(`référence ${f}:${n} → ${chemin} n'a que ${src.length} lignes`);
  else resolues++;
}
ok(`${uniques.length} références distinctes chemin:ligne · ${resolues} résolues (fichier + ligne réels)`);

console.log("\n=== 3. Les logs nommés par la spec existent-ils, et que rendent-ils ? ===");
for (const f of ["log/v10-probe-maquettage.log", "log/v10-probe-maquettage2.log", "log/v10-probe-maquettage3.log", "log/v10-probe-maquettage4.log", "log/v10-mesures-tailwind.log"]) {
  if (!existsSync(f)) { non(`${f} ABSENT`); continue; }
  const t = readFileSync(f, "utf8");
  const exit = (t.match(/PROBE_EXIT=(\d+)/) || [])[1];
  const ecarts = (t.match(/SONDE OK — (\d+) écart/) || [])[1];
  ok(`${f} · ${statSync(f).size} octets${exit !== undefined ? ` · PROBE_EXIT=${exit} · écarts=${ecarts}` : ""}`);
}
const q = readFileSync("log/v10-probe-maquettage4.log", "utf8");
for (const [nom, re, attendu] of [
  ["AppId union", /union `export type AppId` : (\d+)/, "12"],
  ["APPS tableau", /DANS le tableau APPS : (\d+)/, "12"],
  ["WALLPAPERS", /famille DISTINCTE — ce ne sont pas des applications\) : (\d+)/, "5"],
  ["enum artefact", /valeurs de `type` : (\d+)/, "8"],
  ["atelier modules", /(\d+) module\(s\) et/, "12"],
  ["exports PascalCase", /exports en casse composant \(PascalCase\) : (\d+)/, "0"],
  ["natures tenues", /tenues \(held: true\) : (\d+)/, "5"],
  ["non tenues", /non tenues \(held: false\) : (\d+)/, "1"],
  [":root valeurs", /:root = (\d+) valeur/, "20"],
  ["@theme alias", /@theme = (\d+) alias/, "16"],
  ["sans exposition", /SANS exposition Tailwind : (\d+)/, "4"],
  ["redéclarés", /REDÉCLARÉS dans @theme avec une autre valeur : (\d+)/, "2"],
  ["routes", /voies API sur disque : (\d+)/, "78"],
  ["tables", /tables publiques : (\d+)/, "57"],
  ["colonnes artifacts", /artifacts : (\d+) colonnes/, "14"],
  ["CHECK type", /CHECK portant sur `type` : (\w+)/, "AUCUN"],
  ["kernel_projects", /kernel_projects : (\d+)/, "11"],
  ["dépendances", /dépendances déclarées : (\d+)/, "30"],
]) {
  const rendu = (q.match(re) || [])[1];
  if (rendu === attendu) ok(`sonde §${nom} = ${rendu}`);
  else non(`sonde §${nom} : rendu « ${rendu} », la spec cite « ${attendu} »`);
}

console.log(`\nRELECTURE ${rouge === 0 ? "VERTE" : "ROUGE"} — ${rouge} point(s) en défaut.`);
process.exit(rouge ? 1 : 0);
// Vague 0.3 — conversion au format à cases des tasks.md de specs/010, 011, 012.
// Ces trois fichiers écrivaient leurs étapes `- **T0xx** — ...` sans case : rien ne
// pouvait donc se mesurer. On ajoute la case, cochée seulement si la preuve du jour
// existe ; T051 (lancement de la preuve live) reste ouverte — cause mesurée :
// `DATABASE_URL` absent de `.env.local`, les scripts se refusent eux-mêmes.
import { readFileSync, writeFileSync } from "node:fs";

const OPEN = new Set(["T051"]);
const FILES = [
  "specs/010-decision-explicabilite-tracabilite/tasks.md",
  "specs/011-memoire-semantique-second-cerveau/tasks.md",
  "specs/012-context-engine-assemblage-fidele/tasks.md",
];

for (const file of FILES) {
  const raw = readFileSync(file, "utf8");
  const crlf = raw.includes("\r\n");
  const lines = raw.split(/\r?\n/);
  let converted = 0;
  const out = lines.map((line) => {
    const m = line.match(/^- \*\*(T\d+[a-z]?)\*\*(.*)$/);
    if (!m) return line;
    converted += 1;
    return `- ${OPEN.has(m[1]) ? "[ ]" : "[x]"} ${m[1]}${m[2]}`;
  });
  writeFileSync(file, out.join(crlf ? "\r\n" : "\n"), "utf8");
  console.log(`${file} : ${converted} cases écrites`);
}

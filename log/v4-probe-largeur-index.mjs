// Sonde lecture seule : largeur des lignes du **tableau d'index des features** uniquement
// (entre l'en-tête et la première ligne non-`P`), + localisation des pipes nus qui coupent une cellule.
import { readFileSync } from "node:fs";

const lignes = readFileSync("specs/REGISTRE.md", "utf8").replace(/\r\n/g, "\n").split("\n");
const debut = lignes.findIndex((l) => l.startsWith("| P060-"));
let fin = debut;
while (fin < lignes.length && (/^\| P\d{3}-/.test(lignes[fin]) || lignes[fin].trim() === "")) fin++;
const largeur = lignes[debut].split("|").length - 2;
console.log(`plage d'index : L${debut + 1}…L${fin} · largeur de référence (P060) = ${largeur} colonnes`);

const hors = [];
for (let i = debut; i < fin; i++) {
  const l = lignes[i];
  if (!/^\| P\d{3}-/.test(l)) continue;
  const n = l.split("|").length - 2;
  if (n === largeur) continue;
  const cellules = l.split("|").map((s) => s.trim());
  const coupures = cellules
    .map((c, j) => ({ c, j }))
    .filter(({ c }) => c.length > 0 && c.length < 40)
    .map(({ c, j }) => `#${j} ${JSON.stringify(c)}`);
  hors.push(`L${i + 1} ${cellules[1].slice(0, 40)} → ${n} colonnes · cellules courtes (pipe nu probable) : ${coupures.join(" , ")}`);
}
console.log("lignes hors largeur :", hors.length === 0 ? "aucune" : "\n  " + hors.join("\n  "));

import { readFileSync, writeFileSync } from "node:fs";

const p = process.argv[2];
const lignes = readFileSync(p, "utf8").split("\n");
const debut = lignes.findIndex((l) => l.startsWith("async function main("));
const fin = lignes.findIndex((l) => l.startsWith("void main()"));
if (debut === -1 || fin === -1) throw new Error("repères introuvables");
for (let i = debut + 1; i < fin - 2; i += 1) {
  if (lignes[i].trim() !== "") lignes[i] = "  " + lignes[i];
}
writeFileSync(p, lignes.join("\n"));
console.log(`re-indent de ${fin - 2 - debut - 1} lignes (${debut + 2} → ${fin - 2})`);

import { readFileSync, writeFileSync } from "node:fs";
const TARGET = "D:/ALL_JARVIS/aria/specs/CHANTIERS.md";
const raw = readFileSync(TARGET, "utf8");
const lines = raw.split("\n").map((l) => l.replace(/\r+$/, ""));
const clotureIdx = lines.findIndex((l) => l.startsWith("| 02/11/2026 | C-102 · `specs/046` | **CLÔTURE"));
console.log("apres cloture :", JSON.stringify(lines.slice(clotureIdx + 1, clotureIdx + 6)));
const sep1 = lines.indexOf("---", clotureIdx);
const sep2 = lines.indexOf("---", sep1 + 1);
if (sep1 !== -1 && sep2 === sep1 + 1) {
  lines.splice(sep2, 1);
  console.log("separateur doublon retire a la ligne", sep2 + 1);
}
const out = lines.join("\r\n");
writeFileSync(TARGET, out, "utf8");
const check = readFileSync(TARGET, "utf8").split("\n").map((l) => l.replace(/\r+$/, ""));
console.log("total lignes", check.length);
for (let i = clotureIdx - 2; i < clotureIdx + 6; i++) console.log(i + 1, JSON.stringify(check[i].slice(0, 60)));
console.log("CR restants hors fin de ligne :", out.replace(/\r\n/g, "\n").includes("\r"));

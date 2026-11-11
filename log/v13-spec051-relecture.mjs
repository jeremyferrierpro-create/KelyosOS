// specs/051 — relecture scriptée de la spec à l'admission (lecture seule).
// Compte les sections, FR, SC, décisions, stories ; traque les marqueurs non résolus
// et les caractères parasites. Un total recopié à la main est une affirmation.
import { readFileSync } from "node:fs";

const raw = readFileSync("specs/051-voix-jarvis-gouvernee/spec.md", "utf8");
const lines = raw.split("\n");
const count = (re) => (raw.match(re) ?? []).length;

const checks = [];
const ok = (label, n, attendu) => {
  const vert = attendu === undefined ? n > 0 : n === attendu;
  checks.push(`${vert ? "[OK]" : "[ROUGE]"} ${label} : ${n}${attendu !== undefined ? ` (attendu ${attendu})` : ""}`);
  return vert;
};

let toutes = true;
toutes = ok("sections ## numérotées", count(/^## \d+\./gm), 8) && toutes;
toutes = ok("user stories", count(/^### User Story \d+/gm), 5) && toutes;
toutes = ok("FR", count(/^- \*\*FR-\d{3}\*\*/gm), 15) && toutes;
toutes = ok("SC", count(/^- \*\*SC-\d{3}\*\*/gm), 7) && toutes;
toutes = ok("décisions D-", count(/^- \*\*D-\d+\*\*/gm), 8) && toutes;
toutes = ok(" NEEDS CLARIFICATION", count(/NEEDS CLARIFICATION/g), 0) && toutes;
toutes = ok("caractères CJK parasites", count(/[\u4e00-\u9fff]/g), 0) && toutes;
toutes = ok("logs nommés cités", count(/log\/v1[23]-[a-z0-9-]+\.log/g)) && toutes;
toutes = ok("octets", raw.length) && toutes;
toutes = ok("lignes", lines.length) && toutes;

// Numérotation continue des FR et SC (pas de trou, pas de doublon).
const nums = (prefixe) => [...raw.matchAll(new RegExp(`\\*\\*${prefixe}-(\\d{3})\\*\\*`, "g"))].map((m) => Number(m[1]));
for (const p of ["FR", "SC"]) {
  const n = nums(p);
  const attendu = n.map((_, i) => i + 1);
  const continu = JSON.stringify(n) === JSON.stringify(attendu);
  checks.push(`${continu ? "[OK]" : "[ROUGE]"} ${p} numérotation continue 1..${n.length}`);
  toutes = toutes && continu;
}

console.log(checks.join("\n"));
console.log(toutes ? "RELECTURE OK" : "RELECTURE ROUGE");
process.exit(toutes ? 0 : 1);
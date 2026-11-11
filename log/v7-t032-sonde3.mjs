// Sonde T032 (3) — les trois écrans 044 lisent-ils l'horloge, et que font les cinq autres motifs
// qu'on voudrait mettre dans la garde ? Mesure avant écriture, pour que la liste fermée soit la réelle.
import { readFileSync } from "node:fs";

const horsCommentaires = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");

const MOTIFS = [
  ["Date.now(", /Date\s*\.\s*now\s*\(/],
  ["new Date(", /new\s+Date\s*\(/],
  ["toISOString(", /\.toISOString\s*\(/],
  ["toLocale(", /toLocale\w*\(/],
  ["localStorage", /localStorage/],
  ["sessionStorage", /sessionStorage/],
  ["document.cookie", /document\s*\.\s*cookie/],
  ["window.open(", /window\s*\.\s*open\s*\(/],
  ["sendBeacon", /sendBeacon/],
  ['type="submit"', /type\s*=\s*["']submit["']/],
  ["mailto:", /mailto:/],
  ["href=", /href\s*=/g],
];

for (const f of [
  "src/components/apps/CrmRelances.tsx",
  "src/components/apps/ErpEcheancier.tsx",
  "src/components/os/ServerNotifications.tsx",
]) {
  const t = horsCommentaires(readFileSync(f, "utf8"));
  const pres = MOTIFS.map(([n, m]) => [n, (t.match(m) || []).length]).filter(([, c]) => c > 0);
  console.log(`${f} -> ${JSON.stringify(pres)}`);
}

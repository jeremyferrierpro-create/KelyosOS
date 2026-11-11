// Sonde T035 — isolo le bloc #30 du rapport d'audit et compte ses classes de preuve.
import { readFileSync } from "node:fs";

const a = readFileSync("log/v7-t035-audit.log", "utf8").split(/\r?\n/);
const i = a.findIndex((x) => x.includes("pipeline-suivi-echeances"));
let j = i + 1;
while (j < a.length && a[j].startsWith("      ")) j += 1;
const bloc = a.slice(i + 1, j);
console.log(a[i]);
console.log("lignes du bloc :", bloc.length);
console.log("exact     :", bloc.filter((x) => x.includes("exact")).length);
console.log("ABSENT    :", bloc.filter((x) => x.includes("ABSENT")).length);
console.log("IMPRECIS  :", bloc.filter((x) => x.includes("IMPRECIS")).length);
console.log("hors dépôt:", bloc.filter((x) => x.includes("hors dépôt")).length);
console.log("prose     :", bloc.filter((x) => x.includes("prose")).length);

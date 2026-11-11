/**
 * Réparation des deux accidents de T024 (REGISTRE.md) :
 *  (a) une ligne blanche perdue à la ligne 3 (ma un-liner avait une faute de précédence JS) ;
 *  (b) la ligne d'index P071 coupée en deux par un `@@END` fui du parseur de paires.
 * Vérifie chaque cible avant d'écrire ; sinon **n'écrit pas**.
 */
import { readFileSync, writeFileSync } from "node:fs";

const f = "specs/REGISTRE.md";
const ls = readFileSync(f, "utf8").split("\r\n");
const erreurs = [];

// (b) recollage : la ligne 2 de la paire doit commencer par "@@END " et suivre la ligne d'index P071
const idxRow = ls.findIndex((l) => l.startsWith("| P071-fk-set-null-par-colonne |"));
const idxSuite = idxRow >= 0 ? idxRow + 1 : -1;
if (idxRow < 0) erreurs.push("ligne d'index P071 introuvable");
else if (idxSuite >= ls.length || !ls[idxSuite].startsWith("@@END "))
  erreurs.push(`ligne suivante de l'index P071 ne commence pas par "@@END " : ${String(ls[idxSuite]).slice(0, 40)}`);

// (a) restauration de la ligne blanche perdue (ligne 3)
const ligne3 = ls[2];
const doitRestaurer = ligne3 !== "";

if (erreurs.length > 0) {
  console.error("ÉCRITURE ANNULÉE :\n  " + erreurs.join("\n  "));
  process.exit(1);
}

// « @@END » injecté collé devant le reste de la ligne d'origine : on retire la balise **sans**
// manger l'espace qui séparait la cellule 4 de la cellule 5.
ls[idxSuite] = ls[idxSuite].slice("@@END".length);
ls[idxRow] = ls[idxRow] + ls[idxSuite];
ls.splice(idxSuite, 1);
console.log(`recollé : ligne d'index P071 (${idxRow + 1}) + queue (${idxSuite + 1}) → une seule ligne`);

if (doitRestaurer) {
  ls.splice(2, 0, "");
  console.log("restauré : ligne blanche à la position 3");
} else {
  console.log("ligne blanche à la position 3 : déjà présente, rien restauré");
}

if (ls.some((l) => l.includes("@@"))) console.error("ATTENTION : des balises @@ subsistent");
writeFileSync(f, ls.join("\r\n"), "utf8");
console.log(`écrit : ${f} · lignes ${ls.length}`);

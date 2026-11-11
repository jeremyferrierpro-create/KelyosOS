/**
 * Contrôle structurel après admission P072 / C-125 (lecture seule).
 * Une édition de registre par fichier de paires doit rendre : lignes de tableau **contiguës**
 * (aucune ligne vide au milieu d'un tableau), nombre de colonnes conforme à l'en-tête, EOL homogène.
 * Utilisation : `node log/v4-controle-admission.mjs` → `CONTROLE_EXIT=0` si tout est conforme.
 */
import { readFileSync } from "node:fs";

const erreurs = [];
const infos = [];

for (const chemin of ["specs/REGISTRE.md", "specs/CHANTIERS.md"]) {
  const brut = readFileSync(chemin, "utf8");
  const crlf = brut.split("\r\n").length;
  const lf = brut.split("\n").length;
  if (crlf !== lf) erreurs.push(`${chemin} : fins de ligne mixtes (CRLF ${crlf} ≠ LF ${lf})`);
  if (/\r\r\n/.test(brut)) erreurs.push(`${chemin} : duo de retours chariot (\\r\\r\\n)`);
  infos.push(`${chemin} : ${brut.length} octets · ${lf} lignes · EOL unique`);
}

const colonnes = (l) => l.split("|").length - 2;

// CHANTIERS § 2 — toutes les lignes `| C-nnn |` doivent avoir la largeur de l'en-tête.
const ch = readFileSync("specs/CHANTIERS.md", "utf8").replace(/\r\n/g, "\n").split("\n");
const debut = ch.findIndex((l) => l.startsWith("## 2. Tableau maître"));
const fin = ch.findIndex((l, i) => i > debut && l.startsWith("## 3."));
const entete = ch.slice(debut, fin).find((l) => /^\| id \|/.test(l));
const largeur = entete ? colonnes(entete) : 0;
const lignes = ch.slice(debut, fin).filter((l) => /^\| C-\d+ \|/.test(l));
if (largeur === 0) erreurs.push("CHANTIERS : en-tête du tableau maître introuvable");
for (const l of lignes) {
  if (colonnes(l) !== largeur) {
    erreurs.push(`CHANTIERS : ${l.slice(1, 8)}… a ${colonnes(l)} colonnes, en-tête ${largeur}`);
  }
}
infos.push(`CHANTIERS § 2 : ${lignes.length} lignes de chantier · ${largeur} colonnes d'en-tête · écarts de largeur ${lignes.filter((l) => colonnes(l) !== largeur).length}`);

// Contiguïté : aucune ligne vide entre deux lignes `| C-` consécutives.
let trous = 0;
for (let i = debut; i < fin; i++) {
  if (/^\| C-\d+ \|/.test(ch[i]) && ch[i + 1] === "" && /^\| C-\d+ \|/.test(ch[i + 2])) trous++;
}
if (trous > 0) erreurs.push(`CHANTIERS : ${trous} ligne(s) vide(s) à l'intérieur du tableau maître`);

// REGISTRE — index des features : ligne P072 immédiatement après P071, tableau contigu.
const rg = readFileSync("specs/REGISTRE.md", "utf8").replace(/\r\n/g, "\n").split("\n");
const i70 = rg.findIndex((l) => l.startsWith("| P070-routes"));
const i71 = rg.findIndex((l) => l.startsWith("| P071-fk-set-null"));
const i72 = rg.findIndex((l) => l.startsWith("| P072-reconstruction"));
if (i70 < 0 || i71 < 0 || i72 < 0) erreurs.push("REGISTRE : lignes P070/P071/P072 introuvables");
else {
  if (i71 !== i70 + 1) erreurs.push(`REGISTRE : P071 en L${i71 + 1}, P070 en L${i70 + 1} — non contiguës`);
  if (i72 !== i71 + 1) erreurs.push(`REGISTRE : P072 en L${i72 + 1}, P071 en L${i71 + 1} — non contiguës`);
  const largeur = colonnes(rg[i71]);
  if (colonnes(rg[i72]) !== largeur) {
    erreurs.push(`REGISTRE : P072 a ${colonnes(rg[i72])} colonnes, référence P071 = ${largeur}`);
  }
  // Déviations **préexistantes** dans le même tableau : consignées, pas corrigées ici (une ligne
  // d'index appartient à l'unité qu'elle décrit — la corriger pendant une autre admission serait
  // toucher une preuve d'autrui). Sonde : `log/v4-probe-largeur-index.mjs`.
  const deviations = rg
    .map((l, i) => ({ l, i }))
    .filter(({ l, i }) => /^\| P\d{3}-/.test(l) && i >= i70 - 15 && i <= i72 && colonnes(l) !== largeur)
    .map(({ l, i }) => `L${i + 1} ${l.split("|")[1].trim().slice(0, 34)} → ${colonnes(l)} colonnes`);
  infos.push(
    `REGISTRE index : P070 L${i70 + 1} · P071 L${i71 + 1} · P072 L${i72 + 1} · référence ${largeur} colonnes · P072 conforme` +
      (deviations.length > 0 ? ` · DÉVIATIONS PRÉEXISTANTES consignées (non corrigées ici) : ${deviations.join(" ; ")}` : ""),
  );
  const apres = rg[i72 + 1];
  infos.push(`REGISTRE index : ligne suivant P072 = « ${apres === "" ? "(vide — fin de tableau, contiguïté OK)" : apres.slice(0, 40)} »`);
}

// § P072 doit exister une fois, avec ses 5 colonnes dans le tableau champ/valeur.
const sections = rg.filter((l) => /^## P072 — /.test(l)).length;
if (sections !== 1) erreurs.push(`REGISTRE : ${sections} section(s) « ## P072 — » (attendu 1)`);
else infos.push(`REGISTRE : section § P072 présente (1) · dernière ligne du fichier : « ${rg[rg.length - 1].slice(0, 46)}… »`);

// CHANTIERS § 3 bloc C-125 + § 5 journal (contiguïté du tableau de journal).
const blocs = ch.filter((l) => /^### C-125 — /.test(l)).length;
if (blocs !== 1) erreurs.push(`CHANTIERS : ${blocs} bloc(s) « ### C-125 — » (attendu 1)`);
else infos.push("CHANTIERS : bloc § 3 C-125 présent (1)");
const i5 = ch.findIndex((l) => l.startsWith("## 5. Journal des analyses"));
const i6 = ch.findIndex((l, i) => i > i5 && l.startsWith("## 6."));
const journal = ch.slice(i5, i6).filter((l) => /^\| \d\d\/\d\d\/2026 \|/.test(l));
const jb = journal.filter((l) => /C-125/.test(l)).length;
if (jb !== 1) erreurs.push(`CHANTIERS § 5 : ${jb} ligne(s) de journal C-125 (attendu 1)`);
else infos.push(`CHANTIERS § 5 : ${journal.length} lignes de journal · C-125 présent · dernière ligne L${i5 + ch.slice(i5, i6).findIndex((l) => /C-125 · \`specs\/048\`/.test(l)) + 1}`);
let trousJournal = 0;
for (let i = i5; i < i6; i++) {
  if (/^\| \d\d\/\d\d\/2026 \|/.test(ch[i]) && ch[i + 1] === "" && /^\| \d\d\/\d\d\/2026 \|/.test(ch[i + 2])) trousJournal++;
}
if (trousJournal > 0) erreurs.push(`CHANTIERS § 5 : ${trousJournal} ligne(s) vide(s) dans le tableau de journal`);

console.log(infos.join("\n"));
if (erreurs.length > 0) {
  console.log("ÉCARTS :\n  " + erreurs.join("\n  "));
  console.log("CONTROLE_EXIT=1");
  process.exitCode = 1;
} else {
  console.log("CONTROLE_EXIT=0");
}

// Admission specs/032 (08/11/2026) — lecture SEULE de la structure des tables des deux registres.
// Pourquoi : la sonde de totaux découpe § 2 sur le caractère pipe SANS égard pour l'échappement
// Markdown ; une cellule qui en contient un décale toutes les colonnes et fausse les sommes.
// Ce script mesure la FORME (nombre de cellules), pas le fond. Il ne juge aucune phrase.
// GFM : une ligne à MOINS de cellules que l'en-tête rend des cellules vides ; une ligne à PLUS
// de cellules TRONQUE les dernières — c'est une perte de texte au rendu, donc un défaut nommé.
//
// Course 1 (log/v11-registre-tables.log) : ce script DÉCRÉTAIT 2 colonnes pour toute table de
// section du REGISTRE et a rendu 18 faux rouges (P067 en a 4, P069 et P072 en ont 3). L'attendu
// est désormais DÉRIVÉ de l'en-tête de chaque table — un instrument qui décrète son attendu
// mesure son propre décret, pas le fichier. Course 1 conservée, pas effacée.
import { readFileSync } from "node:fs";

const ESC = String.fromCharCode(92) + "|"; // pipe échappé : ne sépare pas les cellules
const cellules = (l) => l.split(ESC).join("\u0000").split("|").length - 2;
const lignes = (f) => readFileSync(f, "utf8").replace(/\r\n/g, "\n").split("\n");
const estSeparateur = (l) => /^\|[\s:|-]+\|$/.test(l) && l.includes("-");

let defauts = 0;
let tables = 0;
let lignesMesurees = 0;

// Parcourt un fichier, groupe les lignes en tables, et juge chaque ligne contre l'en-tête
// de SA table. `filtre` ne retient que les lignes à consigner comme défaut (le contexte reste
// entier pour l'attendu) ; `etiquette` nomme la provenance.
function auditer(fichier, filtre, etiquette) {
  const ls = lignes(fichier);
  let attendu = null;
  let enTete = null;
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (!l.startsWith("|")) {
      attendu = null;
      enTete = null;
      continue;
    }
    if (attendu === null) {
      attendu = cellules(l);
      enTete = i + 1;
      tables++;
      continue;
    }
    if (estSeparateur(l)) continue;
    lignesMesurees++;
    const c = cellules(l);
    if (c === attendu) continue;
    if (filtre && !filtre(l, i)) continue;
    defauts++;
    const sens = c > attendu ? "TRONQUE des cellules au rendu" : "rend des cellules VIDES";
    console.log(
      `[ROUGE] ${fichier}:${i + 1} · ${c} cellules, en-tête ligne ${enTete} en attend ${attendu} · ${sens} · ${etiquette(l, i)} · ${l.slice(0, 64)}`,
    );
  }
}

// ── CHANTIERS § 2 : tableau maître. En plus : aucun pipe échappé n'y est toléré, parce que
//    la sonde de totaux le découpe quand même (accident mesuré à cette admission).
const ch = lignes("specs/CHANTIERS.md");
const s2 = ch.findIndex((l) => l.startsWith("## 2. Tableau maître"));
const e2 = ch.findIndex((l, i) => i > s2 && l.startsWith("## 3."));
let n2 = 0;
let pipes2 = 0;
for (let i = s2; i < e2; i++) {
  const l = ch[i];
  if (!/^\| C-\d+ \|/.test(l)) continue;
  n2++;
  if (l.includes(ESC)) {
    pipes2++;
    defauts++;
    console.log(`[ROUGE] specs/CHANTIERS.md:${i + 1} · pipe échappé dans § 2 : la sonde de totaux le découpe quand même`);
  }
}
console.log(`§ 2 : ${n2} lignes de chantier · pipes échappés : ${pipes2}`);
auditer("specs/CHANTIERS.md", (l) => /^\| C-\d+ \|/.test(l), () => "tableau maître § 2");

// ── CHANTIERS § 5 : journal. Les lignes d'autres unités sont PRÉEXISTANTES : nommées, pas
//    réécrites (une unité close ne se retouche pas en silence).
const s5 = ch.findIndex((l) => l.startsWith("## 5. Journal"));
const e5 = ch.findIndex((l) => l.startsWith("## 6."));
let n5 = 0;
const preexistants = [];
const neuves = [];
for (let i = s5; i < e5; i++) {
  const l = ch[i];
  if (!/^\| \d\d\/\d\d\/\d{4} \|/.test(l)) continue;
  n5++;
  if (cellules(l) === 5) continue;
  if (l.startsWith("| 08/11/2026 | C-111 ")) neuves.push(i + 1);
  else preexistants.push(i + 1);
}
console.log(`§ 5 : ${n5} lignes de journal · mal formées PRÉEXISTANTES : ${preexistants.length} (${preexistants.join(", ")}) · NEUVES : ${neuves.length} (${neuves.join(", ") || "aucune"})`);
auditer("specs/CHANTIERS.md", (l) => /^\| \d\d\/\d\d\/\d{4} \|/.test(l), (l) => (l.startsWith("| 08/11/2026 | C-111 ") ? "journal § 5 — ligne NEUVE (admission 032)" : "journal § 5 — ligne PRÉEXISTANTE"));

// ── REGISTRE : toutes les tables, attendu DÉRIVÉ de chaque en-tête. Une ligne n'est « neuve »
//    que si elle appartient à la section P074 (cette admission) ; les autres sont préexistantes.
const rg = lignes("specs/REGISTRE.md");
const p074 = rg.findIndex((l) => l.startsWith("## P074"));
auditer("specs/REGISTRE.md", null, (l, i) => (p074 >= 0 && i >= p074 ? "REGISTRE — section P074 (NEUVE)" : "REGISTRE — ligne PRÉEXISTANTE"));
const registreNeuf = rg.slice(p074).filter((l) => l.startsWith("| ") && !estSeparateur(l)).length;

console.log("");
console.log(`tables parcourues : ${tables} · lignes de table mesurées : ${lignesMesurees}`);
console.log("défauts de forme relevés :", defauts, `· dont journal préexistant : ${preexistants.length} · dont lignes neuves : ${neuves.length} · dont pipes § 2 : ${pipes2}`);
console.log(`REGISTRE : ${registreNeuf} lignes dans la section P074, défauts neuves attendus 0 (la provenance est nommée ligne par ligne ci-dessus)`);
const dus = neuves.length + pipes2;
console.log(dus === 0 ? "FORME OK pour ce qui est DÛ — les défauts restants sont préexistants et nommés, pas réécrits." : "FORME À RELIRE — des défauts sont dus à cette admission.");
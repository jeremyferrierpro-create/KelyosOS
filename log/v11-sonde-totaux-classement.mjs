// Admission specs/032 (08/11/2026) — lecture SEULE du tableau maître § 2.
// Question : la sonde `log/v0-totaux.mjs` classe C-111 en « implémenté · preuve live suspendue »
// alors que sa cellule DÉCLARE « ADMIS · SPÉCIFIÉ » et ne fait que CITER la règle conditionnelle
// de l'invariant 15. Est-ce l'instrument qui juge trop large, ou la cellule qui est fausse ?
// On mesure les 26 têtes avant de trancher. Aucune écriture dans le registre.
import { readFileSync } from "node:fs";

const raw = readFileSync("specs/CHANTIERS.md", "utf8").replace(/\r\n/g, "\n");
const lines = raw.split("\n");
const start = lines.findIndex((l) => l.startsWith("## 2. Tableau maître"));
const end = lines.findIndex((l, i) => i > start && l.startsWith("## 3."));
const rows = lines.slice(start, end).filter((l) => /^\| C-\d+ \|/.test(l));

// Classificateur ACTUEL de la sonde (copié à l'identique, ordre compris).
function bucketActuel(statut) {
  return /IMPL.MENT/.test(statut) && /SUSPENDUE/.test(statut) ? "implémenté · preuve live suspendue"
    : /EN COURS/.test(statut) ? "en cours"
    : /LIVR/.test(statut) ? "livré"
    : /ADMIS|SPÉCIFIÉ|PLANIFIÉ|TÂCHES/.test(statut) ? "admis (écrit, non joué)"
    : /OUVERT/.test(statut) ? "ouvert"
    : /BLOQU/.test(statut) ? "bloqué"
    : /FUSION/.test(statut) ? "fusionné"
    : /À OUVRIR/.test(statut) ? "à ouvrir"
    : /À CADRER|Redéfinie|Admis/.test(statut) ? "à cadrer" : "autre";
}

// Variante mesurée : l'état est jugé sur ce que la cellule DÉCLARE (sa tête), pas sur une
// citation conditionnelle perdue dans la prose. Même chaîne, même ordre — seul le texte jugé
// change. La tête = premier segment en gras ; à défaut, la cellule entière (lignes non stylées).
function tete(statut) {
  const m = statut.match(/^\*\*(.+?)\*\*/);
  return m ? m[1] : statut;
}
function bucketTete(statut) {
  return bucketActuel(tete(statut));
}

let ecarts = 0;
let sansTete = 0;
const repartitionActuelle = {};
const repartitionTete = {};
for (const r of rows) {
  const c = r.split("|").map((x) => x.trim());
  const id = c[1];
  const statut = c[4];
  const cols = c.length - 2;
  const a = bucketActuel(statut);
  const b = bucketTete(statut);
  repartitionActuelle[a] = (repartitionActuelle[a] ?? 0) + 1;
  repartitionTete[b] = (repartitionTete[b] ?? 0) + 1;
  if (!/^\*\*/.test(statut)) sansTete++;
  const t = tete(statut);
  console.log(
    `${id} · colonnes=${cols} · actuel="${a}" · tête="${b}"${a === b ? "" : "  <-- ÉCART"}`,
  );
  console.log(`    tête : ${t.slice(0, 110)}`);
  if (a !== b) {
    ecarts++;
    // Où la mention suspendue apparaît-elle, et dans quel contexte ?
    for (const m of statut.matchAll(/IMPL.MENT|SUSPENDUE/g)) {
      const i = m.index;
      console.log(`    @${i} (tête finit @${t.length}) : …${statut.slice(Math.max(0, i - 80), i + 60)}…`);
    }
  }
}

console.log("");
console.log("lignes :", rows.length, "· sans tête en gras :", sansTete);
console.log("répartition ACTUELLE :", JSON.stringify(repartitionActuelle));
console.log("répartition TÊTE     :", JSON.stringify(repartitionTete));
console.log("écarts de classement :", ecarts);

// Contrôle de non-régression : une ligne VRAIMENT suspendue doit rester suspendue.
// Cellule synthétique, libellé exact de l'invariant 15 (état déclaré, pas cité).
const cas = [
  ["déclaré suspendu", "**IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte W1** — 27 tâches jouées, 10/10 tables absentes", "implémenté · preuve live suspendue"],
  ["déclaré livré après acte", "**IMPLÉMENTÉ le 03/11/2026 · LIVRÉ‑PROUVÉ le 04/11/2026** — l'acte W1 est accordé", "livré"],
  ["admis qui CITE la règle", "**ADMIS · SPÉCIFIÉ le 08/11/2026** — sans acte, l'état s'écrit « IMPLÉMENTÉ · preuve LIVE SUSPENDUE »", "admis (écrit, non joué)"],
  ["à ouvrir", "À OUVRIR", "à ouvrir"],
];
let casRouges = 0;
for (const [nom, cellule, attendu] of cas) {
  const rendu = bucketTete(cellule);
  const ok = rendu === attendu;
  if (!ok) casRouges++;
  console.log(`${ok ? "[OK]" : "[ROUGE]"} ${nom} → "${rendu}" (attendu "${attendu}")`);
}
console.log("cas de contrôle :", cas.length, "· rouges :", casRouges);
console.log(ecarts === 1 && casRouges === 0 ? "VERDICT : l'instrument juge trop large ; la cellule C-111 est honnête." : "VERDICT : à relire, le diagnostic n'est pas établi.");
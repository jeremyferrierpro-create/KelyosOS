// Vague 0.4 — recalcul des totaux du tableau maître (§ 2) par lecture des lignes.
// Un total recopié à la main est une affirmation ; ici il est dérivé des cellules.
import { readFileSync } from "node:fs";

const raw = readFileSync("specs/CHANTIERS.md", "utf8").replace(/\r\n/g, "\n");
const lines = raw.split("\n");
const start = lines.findIndex((l) => l.startsWith("## 2. Tableau maître"));
const end = lines.findIndex((l, i) => i > start && l.startsWith("## 3."));
const rows = lines.slice(start, end).filter((l) => /^\| C-\d+ \|/.test(l));

// Première séquence numérique de la cellule = l'engagement de la ligne (« 21 attendus · 2 exécutés »
// engage 21 ; « 3/3 » engage 3 ; « n/c » et « — » n'engagent rien et sortent de la somme).
const first = (s) => {
  const m = String(s).match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};

const cols = { etapes: 0, tests: 0, e2e: 0 };
const exclus = [];
const etats = {};
const detail = [];

for (const r of rows) {
  const c = r.split("|").map((x) => x.trim());
  const id = c[1];
  const statut = c[4];
  // L'état SUSPENDU se juge sur ce que la cellule DÉCLARE (premier segment en gras), pas sur
  // une citation de la règle perdue dans la prose : C-111 (admission specs/032, 08/11/2026)
  // écrivait « sans acte, l'état s'écrit "IMPLÉMENTÉ · preuve LIVE SUSPENDUE" » et se faisait
  // classer suspendue alors qu'elle est ADMISE. Mesure : log/v11-sonde-totaux-classement2.log
  // (25 lignes sur 26 inchangées, 4 cas de contrôle dont la forme déclarée de l'invariant 15).
  // Les autres tests gardent la cellule entière : aucun autre classement ne peut bouger.
  const declare = (statut.match(/^\*\*(.+?)\*\*/) ?? [, statut])[1];
  // Jugé AVANT « livré » : une ligne qui dit expressément suspendre sa preuve en base réelle
  // n'est pas une ligne close, même si sa cellule prononce le mot « livré » pour le refuser.
  const bucket = /IMPL.MENT/.test(declare) && /SUSPENDUE/.test(declare) ? "implémenté · preuve live suspendue"
    : /EN COURS/.test(statut) ? "en cours"
    : /LIVR/.test(statut) ? "livré"
    : /ADMIS|SPÉCIFIÉ|PLANIFIÉ|TÂCHES/.test(statut) ? "admis (écrit, non joué)"
    : /OUVERT/.test(statut) ? "ouvert"
    : /BLOQU/.test(statut) ? "bloqué"
    : /FUSION/.test(statut) ? "fusionné"
    : /À OUVRIR/.test(statut) ? "à ouvrir"
    : /À CADRER|Redéfinie|Admis/.test(statut) ? "à cadrer" : "autre";
  etats[bucket] = (etats[bucket] ?? 0) + 1;

  const cells = { etapes: c[5], tests: c[7], e2e: c[8] };
  const vals = {};
  for (const [key, cell] of Object.entries(cells)) {
    const n = first(cell);
    vals[key] = n;
    if (n === null) exclus.push(`${id}·${key}«${String(cell).slice(0, 22)}»`);
    else cols[key] += n;
  }
  detail.push(`${id} [${bucket}] étapes=${vals.etapes ?? "-"} tests=${vals.tests ?? "-"} e2e=${vals.e2e ?? "-"}`);
}

console.log("lignes de chantier :", rows.length, JSON.stringify(etats));
console.log("TOTAUX :", JSON.stringify(cols));
console.log("hors somme (cellules non chiffrées) :", exclus.join(" | "));
console.log(detail.join("\n"));

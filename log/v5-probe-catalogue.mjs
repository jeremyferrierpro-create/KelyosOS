// C-120 / P065 — sonde de fraîcheur du catalogue (lecture seule, aucune écriture).
// Mesure : (1) population et statuts, (2) limitations qui affirment « non committé / arbre de
// travail », (3) pour chacune, ce que git dit RÉELLEMENT du feature cité, (4) preuves nommées
// atteignables ou non.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";

const ROOT = process.cwd();
const git = (args) => {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
  } catch (e) {
    return `__ERR__ ${e.message}`;
  }
};

const src = readFileSync(`${ROOT}/src/lib/catalogue/engines.ts`, "utf8");

/* (1) population — les entrées sont identifiées par « id: "…" » en début d'objet */
const ids = [...src.matchAll(/^\s{4}id: "([^"]+)",$/gm)].map((m) => m[1]);
const validation = [...src.matchAll(/validationStatus: "([A-Z_-]+)"/g)].map((m) => m[1]);
const maturity = [...src.matchAll(/implementationStatus: "([A-Z_-]+)"/g)].map((m) => m[1]);
const tally = (arr) => {
  const t = {};
  for (const x of arr) t[x] = (t[x] || 0) + 1;
  return Object.entries(t).sort((a, b) => b[1] - a[1]);
};

console.log("=== 1. POPULATION ===");
console.log(`entrées (id à 4 espaces) : ${ids.length}`);
console.log(`implémentationStatus : ${JSON.stringify(tally(maturity))}`);
console.log(`validationStatus     : ${JSON.stringify(tally(validation))}`);
console.log(`legacyNumber: null   : ${(src.match(/legacyNumber: null/g) || []).length}`);
console.log(`familles             : ${JSON.stringify(tally([...src.matchAll(/family: "([A-Z-]+)"/g)].map((m) => m[1])))}`);

console.log("\n=== 2. MOTORIATION DEV (D12 demande un moteur de développement) ===");
const devIds = ids.filter((id) => /dev|deliver|web/i.test(id));
console.log(`ids contenant dev/deliver/web : ${JSON.stringify(devIds)}`);
console.log(`famille D-DEV déclarée         : ${(src.match(/family: "D-DEV"/g) || []).length}`);

/* (3) limitations périmées : elles affirment un état de committment que git peut démentir */
console.log("\n=== 3. LIMITATIONS QUI AFFIRMENT « NON COMMITTÉ / ARBRE DE TRAVAIL » ===");
const STALE = /non commit|arbre de travail|uncommitted|non pouss/i;
const lines = src.split(/\r?\n/);
let hits = 0;
for (let i = 0; i < lines.length; i++) {
  if (!STALE.test(lines[i])) continue;
  // moteur propriétaire = dernier « id: "…" » rencontré avant cette ligne
  let owner = "?";
  for (let j = i; j >= 0; j--) {
    const m = lines[j].match(/^\s{4}id: "([^"]+)"/);
    if (m) { owner = m[1]; break; }
  }
  hits++;
  const feats = [...lines[i].matchAll(/Feature (\d{3})/g)].map((m) => m[1]);
  console.log(`\n[L${i + 1}] moteur #${owner}`);
  console.log(`  texte : ${lines[i].trim().slice(0, 160)}…`);
  if (feats.length === 0) {
    console.log("  feature cité : AUCUN — la phrase ne nomme pas ce qui serait non committé");
    continue;
  }
  for (const f of feats) {
    const dir = readdirSync(`${ROOT}/specs`).filter((d) => d.startsWith(f + "-"));
    const trackedSpec = dir.length > 0 ? git(["ls-files", `specs/${dir[0]}`]).trim().split(/\r?\n/).filter(Boolean).length : 0;
    const inJournal = dir.length > 0 ? git(["log", "--all", "--oneline", "--diff-filter=A", "--", `specs/${dir[0]}`]).trim().split(/\r?\n/).filter(Boolean).length : 0;
    console.log(`  Feature ${f} → dossier specs/ : ${dir[0] ?? "ABSENT"}`);
    console.log(`    fichiers suivis par git (HEAD) : ${trackedSpec}`);
    console.log(`    commits qui AJOUTENT ce dossier : ${inJournal}`);
  }
}
console.log(`\ntotal limitations périmées candidate : ${hits}`);

/* (4) fraîcheur des preuves : les logs nommés dans les preuves existent-ils ? */
console.log("\n=== 4. PREUVES NOMMÉES (log/) ===");
const logs = new Set(readdirSync(`${ROOT}/log`));
const logRefs = [...new Set([...src.matchAll(/log\/([\w.\-]+)/g)].map((m) => m[1]))];
const found = logRefs.filter((l) => logs.has(l));
console.log(`références de log dans engines.ts : ${logRefs.length} · trouvées : ${found.length} · introuvables : ${logRefs.length - found.length}`);
for (const l of logRefs.filter((x) => !logs.has(x))) console.log(`  introuvable : ${l}`);
console.log(`\nverify-* scripts du dépôt : ${readdirSync(`${ROOT}/scripts`).filter((f) => f.startsWith("verify-")).length}`);
console.log(`HEAD : ${git(["rev-parse", "--short", "HEAD"]).trim()} · entrée de travail non suivies : ${git(["status", "--porcelain"]).trim().split(/\r?\n/).filter(Boolean).length}`);
console.log(`existe specs/041 : ${existsSync(`${ROOT}/specs/041-audit-catalogue-moteurs`)}`);

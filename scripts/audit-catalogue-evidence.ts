/**
 * Audit en LECTURE SEULE — vérifie les preuves déclarées par le catalogue des moteurs contre
 * le système de fichiers RÉEL du dépôt, et rend les dénominateurs exigés par le mandat
 * (§10 « moteurs fantômes », §11.4 « aucun pourcentage subjectif sans dénominateur documenté »).
 *
 * Une entrée d'inventaire n'est une preuve que si le fichier qu'elle cite existe. Cet outil ne
 * juge pas la maturité d'un moteur : il établit seulement si chaque chaîne d'`evidence` désigne
 * quelque chose de présent. La logique de résolution vit dans le module PUR
 * `src/lib/catalogue/evidence-index.ts` — partagé avec le garde d'invariant
 * `src/lib/catalogue/evidence.test.ts` (FR-008 : une seule source de vérité des compteurs).
 *
 * Aucun accès réseau, aucune écriture en base, aucun commit.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts
 */
import { ENGINES } from "../src/lib/catalogue/engines";
import { buildRepoIndex } from "../src/lib/catalogue/repo-index";
import { checkEvidenceInvariants, computeDenominators, reportEvidence } from "../src/lib/catalogue/evidence-index";
import path from "node:path";

const index = buildRepoIndex(path.resolve(__dirname, ".."));

interface Row {
  legacy: number;
  id: string;
  name: string;
  impl: string;
  valid: string;
  total: number;
  exact: string[];
  imprecise: string[];
  absent: string[];
  prose: number;
  external: number;
}

const rows: Row[] = ENGINES.map((e) => {
  const r = reportEvidence(index, e.evidence);
  return {
    legacy: e.legacyNumber ?? 0,
    id: e.id,
    name: e.name,
    impl: e.implementationStatus,
    valid: e.validationStatus,
    total: e.evidence.length,
    exact: r.proven.map((p) => p.detail),
    imprecise: r.rejected.filter((x) => x.state === "imprecise").map((x) => x.detail),
    absent: r.rejected.filter((x) => x.state === "absent").map((x) => x.detail),
    prose: r.prose,
    external: r.external,
  };
}).sort((a, b) => a.legacy - b.legacy);

/** Verdict calculé UNIQUEMENT sur les chemins exacts : un nom trouvé ailleurs ne prouve rien. */
function verdict(r: Row): string {
  if (r.exact.length === 0) return "AUCUN CHEMIN DE PREUVE EXACT";
  return r.imprecise.length + r.absent.length > 0 ? "PARTIELLE" : "COMPLETE";
}

console.log("=== PREUVES RÉELLES PAR MOTEUR ===");
for (const r of rows) {
  console.log(
    `#${String(r.legacy).padStart(2)} ${r.id.padEnd(26)} ${r.impl}/${r.valid}`.padEnd(74) + verdict(r),
  );
  for (const a of r.absent) console.log(`      ABSENT    : ${a}`);
  for (const i of r.imprecise) console.log(`      IMPRECIS  : ${i}`);
  for (const d of r.exact) console.log(`      exact     : ${d}`);
  if (r.external > 0) console.log(`      hors dépôt: ${r.external} entrée(s) déclarée(s) comme externes`);
  if (r.prose > 0) console.log(`      prose     : ${r.prose} entrée(s) non vérifiable(s) par le système de fichiers`);
}

const d = computeDenominators(index, ENGINES);
const violations = checkEvidenceInvariants(index, ENGINES);

console.log("\n=== DÉNOMINATEURS MESURÉS (§11.4) ===");
console.log(`moteurs recensés                     : ${d.engines}`);
console.log(`preuves déclarées                     : ${d.declared}`);
console.log(`  chemin exact résolu                : ${d.exact}`);
console.log(`  table de schéma committée          : ${d.table}`);
console.log(`  citation imprécise (nom seul)      : ${d.imprecise}`);
console.log(`  introuvable dans le dépôt          : ${d.absent}`);
console.log(`  prose non vérifiable               : ${d.prose}`);
console.log(`  marquée « hors dépôt »             : ${d.external}`);
console.log(`moteurs à preuve COMPLETE            : ${d.complete}`);
console.log(`moteurs à preuve PARTIELLE           : ${d.partial}`);
console.log(`moteurs SANS preuve exacte           : ${d.withoutExactProof.length}${d.withoutExactProof.length > 0 ? ` (${d.withoutExactProof.join(", ")})` : ""}`);

const claimLive = rows.filter((r) => r.valid === "PROVEN-LIVE");
const claimProven = rows.filter((r) => r.valid === "PROVEN");
const claimContract = rows.filter((r) => r.valid === "CONTRACT-PROVEN");
console.log(`\nstatuts déclarés                     : PROVEN-LIVE ${claimLive.length} | PROVEN ${claimProven.length} | CONTRACT-PROVEN ${claimContract.length}`);

const unfounded = [...claimLive, ...claimProven].filter((r) => r.exact.length === 0);
console.log(`annonces PROVEN/PROVEN-LIVE sans preuve exacte : ${unfounded.length}${unfounded.length > 0 ? ` (${unfounded.map((r) => `#${r.legacy} ${r.id}`).join(", ")})` : ""}`);

const maturityUnproven = rows.filter((r) => r.impl === "PROVEN" && r.exact.length === 0);
console.log(`maturité PROVEN sans preuve du dépôt : ${maturityUnproven.length}${maturityUnproven.length > 0 ? ` (${maturityUnproven.map((r) => `#${r.legacy} ${r.id}`).join(", ")})` : ""}`);

const scaffolder = rows.filter((r) => r.exact.length > 0 && r.impl === "SCAFFOLDED");
console.log(`déclarés SCAFFOLDED alors qu'une preuve existe : ${scaffolder.length}${scaffolder.length > 0 ? ` (${scaffolder.map((r) => `#${r.legacy} ${r.id}`).join(", ")})` : ""}`);

console.log(`\n=== VIOLATIONS D'INVARIANT (garde = src/lib/catalogue/evidence.test.ts) ===`);
console.log(`total : ${violations.length}`);
for (const v of violations) console.log(`  ${v.kind}  #${v.legacyNumber ?? "-"} ${v.engineId}  ${v.detail}`);

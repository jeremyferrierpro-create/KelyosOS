/** Outil d'une passe : réécriture propre de la ligne d'annexe P068 (échappements shell évités). */
import { readFileSync, writeFileSync } from "node:fs";

const p = "specs/REGISTRE.md";
const L = readFileSync(p, "utf8").split("\n");
const i = L.findIndex((l) => l.startsWith("| **Re-mesure du 03/11/2026 (specs/043 T002 annexe"));
if (i < 0) {
  console.error("LIGNE INTROUVABLE");
  process.exit(1);
}
const bt = "`";
L[i] =
  "| **Re-mesure du 03/11/2026 (specs/043 T002 annexe, " +
  bt + "log/v6-probe-stage-check.log" + bt + ")** | La ligne « Fait mesuré » ci-dessus est " +
  "**corrigée en place, pas effacée** (invariant 14) : " + bt + "crm_deals.stage" + bt + " est bien " +
  bt + "varchar(30) DEFAULT 'new'" + bt + ", mais **un " + bt + "CHECK" + bt + " existe et est vivant** — " +
  bt + "crm_deals_stage_chk" + bt + ", écrit dans " + bt + "drizzle/0017_crm_governed.sql:73" + bt +
  " et relue **en base** (" + bt + "pg_constraint" + bt + " : **17** contraintes sur " + bt + "crm_deals" + bt +
  ", liste " + bt + "new" + bt + ", " + bt + "qualified" + bt + ", " + bt + "proposal" + bt + ", " +
  bt + "negotiation" + bt + ", " + bt + "won" + bt + ", " + bt + "lost" + bt + ". Ce que C-123 aura à faire " +
  "**change de nature** : il ne **crée** pas une borne qui manque, il en **remplace une qui existe** — " +
  bt + "relance_1..3" + bt + " et " + bt + "dead" + bt + " ne passent pas la liste actuelle, et deux " +
  "contraintes " + bt + "CHECK" + bt + " se cumulent en ET, donc la contrainte étroite doit être **droppée puis " +
  "recréée** : écriture **non purement additive**, à dire au P1 et à jouer en preuve live. Le reste de la " +
  "ligne est **tenu** : " + bt + "erp_documents" + bt + " n'a qu'une " + bt + "due_on" + bt + ", " +
  bt + "erp_payments" + bt + " n'est rattaché à **aucune** échéance, " + bt + "kernel_mail_outbox.state" + bt +
  " DEFAULT " + bt + "approval_required" + bt + " gouverne toujours la sortie de mail. **Même leçon que " +
  bt + "D-FK-07" + bt + "** : un fait d'admission se **rejoue** contre le dépôt **et** contre la base, il ne " +
  "se recopie pas. |";
writeFileSync(p, L.join("\n"));
console.log("réécrite ligne", i + 1, "· longueur", L[i].length);

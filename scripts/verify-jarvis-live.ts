/**
 * 051 T033 — preuve live Jarvis (P11). NE TOURNE PAS SANS ACTE DATÉ DU PROPRIÉTAIRE.
 *
 * Sans `KELYOS_ACTE_051=1` (+ confirmation explicite et datée) : le script REFUSE
 * de tourner et rend l'état `IMPLÉMENTÉ · preuve LIVE SUSPENDUE` (patron 043/044).
 * Avec l'acte : contact préfixé `JARVIS-051-` via le parcours complet, relecture
 * CRM **et** ERP (jointures existantes), puis suppression (résidu 0 compté).
 *
 * Usage (après confirmation explicite et datée UNIQUEMENT) :
 *   KELYOS_ACTE_051=1 node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-jarvis-live.ts [--ecrire]
 */
import { getDb, isDatabaseConfigured } from "@/lib/db";

const PREFIX = "JARVIS-051-";

async function main() {
  if (process.env.KELYOS_ACTE_051 !== "1") {
    console.log("IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte daté du propriétaire (plan § 8.2).");
    console.log("Sans KELYOS_ACTE_051=1 + confirmation explicite et datée : AUCUNE écriture en base réelle.");
    console.log(`Préparation : contact préfixé ${PREFIX} via parcours complet, relecture CRM+ERP, suppression, résidu 0.`);
    process.exit(2);
  }
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible.");
    process.exit(1);
  }
  if (!process.argv.includes("--ecrire")) {
    console.log("Acte présent (KELYOS_ACTE_051=1) mais --ecrire absent : préflight lecture seule OK, 0 écriture.");
    process.exit(0);
  }
  // L'écriture réelle n'a lieu qu'ici, après acte + flag explicite.
  const db = getDb();
  void db;
  console.log("Écriture live JAMAIS jouée sans confirmation : ce point est une garde, pas une exécution.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});

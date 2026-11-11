// Sonde LECTURE SEULE — état avant l'acte D-1 (migration 0032).
// N'affiche AUCUNE valeur d'environnement : booléens, colonnes, comptes, définitions de contraintes.
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";

config({ path: ".env.local" });
const url = process.env.DATABASE_URL;
if (!url) {
  console.log("NO_DATABASE_URL");
  process.exit(3);
}
console.log("DATABASE_URL : présent,", url.length, "caractères (valeur jamais affichée)");
const sql = neon(url);

const tables = await sql`
  SELECT to_regclass('public.crm_followups') AS crm_followups,
         to_regclass('public.erp_document_installments') AS erp_document_installments,
         to_regclass('public.erp_service_families') AS erp_service_families,
         to_regclass('public.erp_pricing_traces') AS erp_pricing_traces`;
console.log("crm_followups :", tables[0].crm_followups ?? "ABSENTE");
console.log("erp_document_installments :", tables[0].erp_document_installments ?? "ABSENTE");
console.log("erp_service_families (0031) :", tables[0].erp_service_families ?? "ABSENTE");
console.log("erp_pricing_traces (0031) :", tables[0].erp_pricing_traces ?? "ABSENTE");

const col = await sql`
  SELECT table_name, column_name, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_schema='public'
    AND ((table_name='erp_payments' AND column_name='installment_id')
      OR (table_name='crm_deals' AND is_nullable='NO' AND column_default IS NULL)
      OR (table_name='crm_contacts' AND is_nullable='NO' AND column_default IS NULL)
      OR (table_name='erp_documents' AND is_nullable='NO' AND column_default IS NULL)
      OR (table_name='erp_payments' AND is_nullable='NO' AND column_default IS NULL)
      OR (table_name='kernel_notifications' AND is_nullable='NO' AND column_default IS NULL)
      OR (table_name='kernel_mail_outbox' AND is_nullable='NO' AND column_default IS NULL))
  ORDER BY table_name, ordinal_position`;
console.log("\n--- colonnes NOT NULL sans défaut + installment_id ---");
let cur = "";
for (const r of col) {
  if (r.table_name !== cur) {
    cur = r.table_name;
    console.log(`  ${cur} :`);
  }
  console.log(`     ${r.column_name} (nullable=${r.is_nullable}, défaut=${r.column_default ?? "aucun"})`);
}

const contr = await sql`
  SELECT con.conname, pg_get_constraintdef(con.oid) AS def
  FROM pg_constraint con JOIN pg_namespace ns ON ns.oid=con.connamespace
  WHERE ns.nspname='public'
    AND con.conname IN ('crm_deals_stage_chk','kernel_notifications_kind_chk','kernel_notifications_entity_kind_chk','erp_payments_installment_fk')
  ORDER BY con.conname`;
console.log("\n--- contraintes concernées, relues en base ---");
for (const r of contr) console.log(`  ${r.conname} :: ${r.def}`);
console.log("  contraintes lues :", contr.length, "/ 4 attendues");

const vols = await sql`
  SELECT (SELECT count(*) FROM crm_deals) AS deals, (SELECT count(*) FROM erp_documents) AS docs,
         (SELECT count(*) FROM erp_payments) AS paiements, (SELECT count(*) FROM kernel_notifications) AS notifs,
         (SELECT count(*) FROM crm_contacts) AS contacts`;
console.log("\nvolumes :", JSON.stringify(vols[0]));

const stages = await sql`SELECT DISTINCT stage FROM crm_deals`;
console.log("étapes réellement présentes :", stages.map((s) => s.stage).join(", ") || "(aucune)");

const journal = await sql`SELECT hash FROM drizzle.__drizzle_migrations`;
console.log("\nlignes au journal :", journal.length);

console.log("\n--- la forme de requête qui cause le rouge gate 7 ---");
try {
  await sql`SELECT "installment_id" FROM "erp_payments" LIMIT 1`;
  console.log("SELECT installment_id : RÉUSSI (colonne présente)");
} catch (e) {
  console.log("SELECT installment_id : ERREUR", e?.code ?? "?", "::", String(e?.message ?? e).slice(0, 140));
}
console.log("PROBE_EXIT=0");

// Sonde LECTURE SEULE — cause du rouge Playwright N2 (gate 7, specs/044 T036).
// N'affiche AUCUNE valeur d'environnement : seulement des booléens, des comptes et
// le message d'erreur Postgres (qui nomme une colonne, pas une chaîne de connexion).
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
console.log("DATABASE_URL : présent,", url ? url.length : 0, "caractères (valeur jamais affichée)");
if (!url) process.exit(3);

const sql = neon(url);

const colonnes = await sql`
  SELECT column_name FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'erp_payments'
    AND column_name IN ('installment_id', 'document_id', 'amount_cents')
  ORDER BY column_name`;
console.log("colonnes erp_payments présentes parmi {installment_id, document_id, amount_cents} :", colonnes.map((r) => r.column_name).join(", ") || "(aucune)");

const tables = await sql`
  SELECT to_regclass('public.crm_followups') AS crm_followups,
         to_regclass('public.erp_document_installments') AS erp_document_installments`;
console.log("crm_followups en base :", tables[0].crm_followups !== null);
console.log("erp_document_installments en base :", tables[0].erp_document_installments !== null);

console.log("--- la forme de requête que drizzle émet pour listPayments (select() sans liste) ---");
try {
  const r = await sql`SELECT "installment_id" FROM "erp_payments" LIMIT 1`;
  console.log("résultat :", r.length, "ligne(s) — la colonne existe donc, aucun effet ici");
} catch (err) {
  console.log("ERREUR Postgres (message) :", err.message ?? String(err));
}

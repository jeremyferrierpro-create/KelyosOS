/** Sonde de pré-écriture pour 0022 : que contient réellement le schéma aujourd'hui ? */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
config({ path: ".env.local" });

const sql = neon(process.env.DATABASE_URL);

const tenants = await sql.query(
  `SELECT t.id, t.slug, t.name, t.is_demo,
          (SELECT count(*)::int FROM kernel_identities i WHERE i.tenant_id = t.id) AS identities
     FROM kernel_tenants t ORDER BY t.created_at`,
);
console.log("TENANTS:");
for (const t of tenants) {
  console.log(`  ${t.slug} | ${t.name} | demo=${t.is_demo} | ${t.identities} identité(s) | ${t.id}`);
}

const cols = await sql.query(
  `SELECT table_name, column_name, data_type, is_nullable
     FROM information_schema.columns
    WHERE table_schema='public'
      AND table_name IN ('crm_contacts','erp_documents','erp_document_lines','kernel_tenants','settings')
    ORDER BY table_name, ordinal_position`,
);
let table = null;
for (const c of cols) {
  if (c.table_name !== table) {
    table = c.table_name;
    console.log(`\n${table}:`);
  }
  console.log(`  ${c.column_name} ${c.data_type} ${c.is_nullable === "NO" ? "NOT NULL" : "null"}`);
}

const counts = await sql.query(
  `SELECT (SELECT count(*)::int FROM crm_contacts) AS contacts,
          (SELECT count(*)::int FROM erp_documents) AS documents,
          (SELECT count(*)::int FROM erp_document_lines) AS lines,
          (SELECT count(*)::int FROM settings) AS settings_rows`,
);
console.log("\nVOLUMES:", JSON.stringify(counts[0]));

const tables = await sql.query(
  `SELECT table_name FROM information_schema.tables
    WHERE table_schema='public' AND table_name ~ '^(ref_|crm_party|erp_document_parties|erp_inbound)'
    ORDER BY table_name`,
);
console.log("TABLES CIBLES DÉJÀ PRÉSENTES:", tables.length === 0 ? "aucune" : tables.map((t) => t.table_name).join(", "));

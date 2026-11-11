import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";

config({ path: ".env.local" });
const sql = neon(process.env.DATABASE_URL);
console.log("DATABASE_URL longueur", String(process.env.DATABASE_URL.length), "(valeur jamais affichée)");

for (const t of ["prd_deliverables", "erp_documents", "erp_document_attachments", "artifacts", "kernel_tenants"]) {
  const tot = await sql.query(`SELECT count(*)::int AS n FROM "${t}"`);
  if (t === "kernel_tenants") {
    const demos = await sql.query(`SELECT is_demo, count(*)::int AS n FROM kernel_tenants GROUP BY is_demo`);
    console.log(`${t} : ${tot[0].n} ligne(s) au total · par is_demo ${JSON.stringify(demos)}`);
    continue;
  }
  const parTenant = await sql.query(
    `SELECT tenant_id, count(*)::int AS n FROM "${t}" GROUP BY tenant_id ORDER BY n DESC LIMIT 5`,
  );
  console.log(`${t} : ${tot[0].n} ligne(s) au total · répartition ${JSON.stringify(parTenant)}`);
}
console.log("PROBE_EXIT=0");

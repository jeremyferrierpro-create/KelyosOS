/** specs/043 T002 (annexe) — le fait d'admission de P068 (« `crm_deals.stage` … aucun `CHECK` ») est-il vrai SUR LA BASE ? */
import { Pool } from "@neondatabase/serverless";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const c = await pool.connect();
const r = await c.query(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'crm_deals'::regclass ORDER BY conname`);
console.log(`contraintes de crm_deals en base : ${r.rowCount}`);
for (const x of r.rows) console.log(`  ${x.conname} :: ${x.def}`);
const i = await c.query(`SELECT indexname FROM pg_indexes WHERE tablename='crm_deals' ORDER BY indexname`);
console.log(`indexes : ${i.rows.map((x) => x.indexname).join(", ")}`);
await c.release(); await pool.end();

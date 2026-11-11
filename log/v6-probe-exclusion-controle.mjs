/**
 * specs/043 E1·T001 (suite) — CONTRÔLE du résidu laissé par la première passe de
 * `log/v6-probe-exclusion.mjs`, sur une SESSION NEUVE : les tables TEMP de l'ancienne session
 * ont-elles disparu, et quel est l'état réel de `btree_gist` ?
 */
import { Pool } from "@neondatabase/serverless";
const url = process.env.DATABASE_URL;
const pool = new Pool({ connectionString: url });
const client = await pool.connect();
const r1 = await client.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE (c.relname LIKE 't\_probe\_%' OR c.relname LIKE 't\_para\_%') AND n.nspname NOT LIKE 'pg\_temp%'`);
const r2 = await client.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname LIKE 'pg\_temp%'`);
const r3 = await client.query(`SELECT extname, extversion FROM pg_extension ORDER BY extname`);
const r4 = await client.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name IN ('erp_rate_cards','erp_services','erp_price_versions','erp_pricing_settings')`);
console.log(`session neuve · objets de sonde hors temp : ${r1.rows[0].n}`);
console.log(`session neuve · objets dans un schéma pg_temp : ${r2.rows[0].n}`);
console.log(`extensions installées : ${r3.rows.map((x) => `${x.extname} ${x.extversion}`).join(", ")}`);
console.log(`tables du domaine déjà présentes (attendu 0 avant 0031) : ${r4.rows[0].n}`);
await client.release(); await pool.end();

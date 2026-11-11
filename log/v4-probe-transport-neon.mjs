/**
 * P072 / T011 — sonde **lecture seule** : quel transport permet une vraie transaction par fichier ?
 *
 * `apply-all.mjs` doit appliquer **une transaction par fichier** (plan § P2). Le driver HTTP de
 * `@neondatabase/serverless` (`neon(url)`) n'a **pas de session** : chaque requête est sa propre
 * transaction implicite, donc un `BEGIN` envoyé seul ne tient rien. Trois formes sont mesurées ici,
 * aucune écriture, aucun DDL :
 *   1. `neon(url).query("BEGIN; …; COMMIT")` — une seule requête multi-instructions ;
 *   2. `new Pool({connectionString})` puis `client.query("BEGIN")` / `ROLLBACK` — session WebSocket ;
 *   3. la structure réelle de `drizzle.__drizzle_migrations` (colonnes et types), dont dépend
 *      l'enregistrement explicite `(hash, created_at)`.
 *
 * Le log ne porte que la **longueur** de l'URL (FR-014) : aucune valeur de `.env.local` affichée.
 */
import { neon, Pool } from "@neondatabase/serverless";
import { config } from "dotenv";

config({ path: ".env.local" });

const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log(`DATABASE_URL présent : longueur ${String(url).length} (valeur jamais affichée)`);

// --- 1. multi-instructions en HTTP ------------------------------------------------------------
try {
  const sql = neon(url);
  const r = await sql.query("BEGIN; SELECT 1 AS une; ROLLBACK");
  console.log(`forme 1 (neon().query multi-instructions) : OK · ${JSON.stringify(r)}`);
} catch (e) {
  console.log(`forme 1 : ÉCHEC — ${String(e && e.message).split("\n")[0]}`);
}

// --- 2. session Pool (WebSocket) : BEGIN/ROLLBACK séparés -------------------------------------
try {
  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  await client.query("BEGIN");
  const r = await client.query("SELECT current_setting('transaction_isolation') AS iso");
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
  console.log(`forme 2 (Pool + BEGIN/ROLLBACK sur session) : OK · ${JSON.stringify(r)}`);
} catch (e) {
  console.log(`forme 2 : ÉCHEC — ${String(e && e.message).split("\n")[0]}`);
}

// --- 3. structure du tableau de bookkeeping ---------------------------------------------------
try {
  const sql = neon(url);
  const cols = await sql.query(
    `SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations' ORDER BY ordinal_position`,
  );
  console.log(`forme 3 (colonnes de drizzle.__drizzle_migrations) : ${cols.length}`);
  for (const c of cols) console.log(`  ${c.column_name} · ${c.data_type}`);
  const n = await sql.query(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
  console.log(`enregistrements en base : ${n[0].n}`);
} catch (e) {
  console.log(`forme 3 : ÉCHEC — ${String(e && e.message).split("\n")[0]}`);
}
process.exitCode = 0;

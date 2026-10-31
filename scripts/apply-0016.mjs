/**
 * Applique la migration 0016 (gouvernance de `missions` et `artifacts`) sur Neon.
 * Idempotent, même discipline que `apply-0015.mjs` : hachage du fichier, refus de
 * rejouer, application instruction par instruction (Neon mono-statement), enregistrement
 * dans `drizzle.__drizzle_migrations`, puis VÉRIFICATION réelle.
 *
 * Aucun DDL destructif : colonnes ajoutées, index ajoutés, contraintes d'appartenance.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";
config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0016_govern_missions_artifacts.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`SELECT hash FROM drizzle.__drizzle_migrations`;
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — already recorded. hash=" + hash.slice(0, 12));
  process.exit(0);
}

const statements = text
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);
console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
for (const stmt of statements) {
  await sql.query(stmt);
  const label = stmt.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
  console.log("  OK:", label.trim().slice(0, 72));
}

await sql`
  INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
  VALUES (${hash}, ${String(Date.now())})
  ON CONFLICT DO NOTHING
`;
console.log("RECORDED hash=" + hash.slice(0, 12));

// --- Vérification réelle ---------------------------------------------------
for (const table of ["missions", "artifacts"]) {
  const cols = await sql.query(
    `SELECT column_name, is_nullable FROM information_schema.columns
     WHERE table_schema='public' AND table_name='${table}'
       AND column_name IN ('tenant_id','kernel_project_id','project_id')
     ORDER BY column_name`,
  );
  console.log(
    `COLUMNS[${table}]:`,
    cols.map((c) => `${c.column_name}(null=${c.is_nullable})`).join(", "),
  );

  const fks = await sql.query(
    `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE contype='f' AND conrelid::regclass::text = '${table}'
     ORDER BY conname`,
  );
  for (const fk of fks) console.log(`FK[${table}] ${fk.conname} :: ${fk.def}`);

  const idx = await sql.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname='public' AND tablename='${table}' ORDER BY indexname`,
  );
  console.log(`INDEXES[${table}]:`, idx.map((r) => r.indexname).join(", "));

  const rows = await sql.query(`SELECT count(*)::int AS c FROM ${table}`);
  console.log(`ROWS[${table}]:`, rows[0].c);
}

const total = await sql`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`;
console.log("DRIZZLE_MIGRATIONS:", total[0].c);

process.exit(0);

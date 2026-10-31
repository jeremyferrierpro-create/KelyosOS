/**
 * Applique la migration 0015 (socle Projet/Workspace gouverné) sur Neon. Idempotent.
 *
 * Même discipline que `apply-0004.mjs` / `apply-0011.mjs` : hachage du fichier, refus de
 * rejouer une migration déjà enregistrée, application instruction par instruction
 * (contrainte Neon mono-statement), enregistrement dans `drizzle.__drizzle_migrations`,
 * puis VÉRIFICATION réelle (table, colonnes, index, portées des principaux).
 *
 * Aucun DDL destructif : une table, deux index, deux grants d'ajout sur des tableaux.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";
config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0015_kernel_projects.sql";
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
const tables = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema='public' AND table_name='kernel_projects'
`;
console.log("VERIFY_TABLE:", tables.length > 0 ? "EXISTS" : "MISSING");

const cols = await sql`
  SELECT column_name FROM information_schema.columns
  WHERE table_schema='public' AND table_name='kernel_projects' ORDER BY ordinal_position
`;
console.log("COLUMNS:", cols.map((c) => c.column_name).join(", "));

const idx = await sql`
  SELECT indexname FROM pg_indexes
  WHERE schemaname='public' AND tablename='kernel_projects' ORDER BY indexname
`;
console.log("INDEXES:", idx.map((r) => r.indexname).join(", "));

const grants = await sql`
  SELECT label, scopes FROM kernel_principals WHERE kind='human' ORDER BY created_at
`;
for (const g of grants) console.log("SCOPES[" + g.label + "]:", g.scopes.join(", "));

const total = await sql`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`;
console.log("DRIZZLE_MIGRATIONS:", total[0].c);

process.exit(0);

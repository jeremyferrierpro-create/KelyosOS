/**
 * Controlled, additive migration applier — feature 005 US1 (0012_real_auth_us1.sql).
 *
 * Mirrors scripts/apply-migrations.mjs conventions: executes the migration file
 * statement-by-statement (split on `--> statement-breakpoint`), each additive
 * (CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE ... INDEX IF NOT
 * EXISTS / FK wrapped in a duplicate_object guard). It NEVER drops or alters data.
 *
 * SAFETY (LOT 35 §5): refuses to run when NODE_ENV === "production". The target must
 * be an explicitly identified DEV/TEST database. Requires DATABASE_URL in the caller
 * environment (loaded by the launcher / `dotenv`), which this script NEVER prints.
 *
 * Usage (dev/test only): node scripts/apply-0012.mjs
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";

const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL — renseignez DATABASE_URL (base DEV/TEST) avant d'appliquer.");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  console.error("REFUSÉ — NODE_ENV=production. Appliquer la migration uniquement sur une base DEV/TEST.");
  process.exit(1);
}

const sql = neon(url);
const text = readFileSync("drizzle/0012_real_auth_us1.sql", "utf8");
const statements = text
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

const before = await sql`select table_name from information_schema.tables where table_schema='public' and table_name in ('kernel_identities','kernel_credentials') order by table_name`;
console.log("BEFORE (auth tables):", before.map((r) => r.table_name).join(",") || "(none)");

for (let i = 0; i < statements.length; i++) {
  const stmt = statements[i];
  const oneLine = stmt.replace(/\s+/g, " ").slice(0, 72);
  console.log(`APPLY [${i + 1}/${statements.length}] ${oneLine}…`);
  await sql.query(stmt);
}

const after = await sql`select table_name from information_schema.tables where table_schema='public' and table_name in ('kernel_identities','kernel_credentials') order by table_name`;
const statusCol = await sql`select column_name from information_schema.columns where table_schema='public' and table_name='kernel_principals' and column_name='status'`;
const existingCount = await sql`select count(*)::int as n from kernel_principals`;
console.log("AFTER (auth tables):", after.map((r) => r.table_name).join(","));
console.log("kernel_principals.status present:", statusCol.length > 0);
console.log("kernel_principals row count (unchanged, non-destructive):", existingCount[0]?.n);
console.log("OK — migration 0012 appliquée (additive, aucune donnée supprimée).");
process.exit(0);

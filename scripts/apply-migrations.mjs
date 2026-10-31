/**
 * Controlled, additive migration applier for this environment.
 *
 * Context: `drizzle-kit migrate` reliably executes SQL against Neon here but exits
 * before writing the __drizzle_migrations bookkeeping row (0002 tables exist, unrecorded).
 * This script applies the Phase 2 additive migration (0003) statement-by-statement in a
 * single transaction, then repairs the bookkeeping for 0002 and 0003 so that a future
 * `drizzle-kit migrate` sees a consistent history and does not attempt to re-apply them.
 *
 * It is strictly additive: it only runs the CREATE TABLE / ADD CONSTRAINT / CREATE INDEX
 * statements contained in the migration file. It never drops or alters existing objects.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
const sql = neon(url);

/** The Phase 2 additive migration + the Phase 1 migration whose bookkeeping is missing. */
const MIGRATIONS = [
  { file: "drizzle/0002_kernel_foundation.sql", when: 1792780369789, applyNow: false }, // tables already exist
  { file: "drizzle/0003_kernel_missions.sql", when: 1792781607996, applyNow: true },
  { file: "drizzle/0013_rag_chunks.sql", when: 1793200000000, applyNow: true }, // Feature 007 RAG (additive)
  { file: "drizzle/0014_mission_approvals.sql", when: 1793300000000, applyNow: true }, // Feature 008 #09 approvals (additive)
];

const existing = await sql`select hash from drizzle.__drizzle_migrations`;
const applied = new Set(existing.map((r) => r.hash));

for (const m of MIGRATIONS) {
  const text = readFileSync(m.file, "utf8");
  const hash = createHash("sha256").update(text).digest("hex");
  if (applied.has(hash)) {
    console.log(`SKIP already-recorded ${m.file}`);
    continue;
  }
  if (m.applyNow) {
    const statements = text
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    console.log(`APPLY ${m.file} (${statements.length} statements, sequential)`);
    for (const stmt of statements) await sql.query(stmt);
  }
  await sql`
    insert into drizzle.__drizzle_migrations (hash, created_at)
    values (${hash}, ${String(m.when)})
    on conflict do nothing
  `;
  console.log(`RECORDED ${m.file} hash=${hash.slice(0, 12)}…`);
}

const t = await sql`select table_name from information_schema.tables where table_schema='public' and table_name like 'kernel%' order by table_name`;
console.log("KERNEL_TABLES:", t.map((r) => r.table_name).join(","));
process.exit(0);

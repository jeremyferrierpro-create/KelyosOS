/** Apply migration 0004 (kernel_orchestrated_missions) to Neon. Idempotent. */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";
config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0004_orchestrated_missions.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

// Check if already applied
const existing = await sql`SELECT hash FROM drizzle.__drizzle_migrations`;
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — already recorded. hash=", hash.slice(0, 12));
  process.exit(0);
}

// Apply statements
const statements = text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
for (const stmt of statements) {
  await sql.query(stmt);
  console.log("  OK:", stmt.slice(0, 60));
}

// Record in migration history
await sql`
  INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
  VALUES (${hash}, ${String(Date.now())})
  ON CONFLICT DO NOTHING
`;
console.log("RECORDED hash=", hash.slice(0, 12));

// Verify
const tables = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema='public' AND table_name = 'kernel_orchestrated_missions'
`;
console.log("VERIFY:", tables.length > 0 ? "TABLE EXISTS" : "TABLE MISSING");

const cols = await sql`
  SELECT column_name FROM information_schema.columns
  WHERE table_name = 'kernel_orchestrated_missions' ORDER BY ordinal_position
`;
console.log("COLUMNS:", cols.map((c) => c.column_name).join(", "));

process.exit(0);

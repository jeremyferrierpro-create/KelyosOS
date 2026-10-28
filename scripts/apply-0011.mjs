/**
 * Apply migration 0011 (workflow continuity — Feature 004 / PHASE MOTEUR 07) to Neon.
 * Idempotent, statement-par-statement (contrainte Neon mono-statement), puis vérifie
 * la présence des colonnes `parent_mission_id` / `conversation_id`.
 * Modèle : scripts/apply-0004.mjs. Strictement additif — aucun drop, aucune UPDATE.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";
config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0011_workflow_continuity.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`SELECT hash FROM drizzle.__drizzle_migrations`;
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — already recorded. hash=", hash.slice(0, 12));
  process.exit(0);
}

const statements = text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
for (const stmt of statements) {
  await sql.query(stmt);
  console.log("  OK:", stmt.slice(0, 70).replace(/\s+/g, " "));
}

await sql`
  INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
  VALUES (${hash}, ${String(Date.now())})
  ON CONFLICT DO NOTHING
`;
console.log("RECORDED hash=", hash.slice(0, 12));

const cols = await sql`
  SELECT column_name FROM information_schema.columns
  WHERE table_name = 'kernel_orchestrated_missions' ORDER BY ordinal_position
`;
const names = cols.map((c) => c.column_name);
const ok = names.includes("parent_mission_id") && names.includes("conversation_id");
console.log("COLUMNS:", names.join(", "));
console.log(ok ? "VERIFY: colonnes 0011 présentes ✅" : "VERIFY: COLONNES MANQUANTES ❌");
process.exit(ok ? 0 : 1);

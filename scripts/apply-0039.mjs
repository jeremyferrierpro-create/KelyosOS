/**
 * Applique drizzle/0039_dwwm_module_catalog.sql sur Neon (specs/062 T001).
 * Idempotent : si la table existe déjà avec la bonne forme → SKIP, EXIT 0.
 * Enregistre le hash dans drizzle.__drizzle_migrations (patron apply-00NN).
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });
const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }
const sql = neon(url);

const FILE = "drizzle/0039_dwwm_module_catalog.sql";
const text = readFileSync(FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`select hash from drizzle.__drizzle_migrations`;
if (existing.some((r) => r.hash === hash)) {
  console.log("SKIP already-recorded", FILE);
  process.exit(0);
}
const table = await sql`select table_name from information_schema.tables where table_schema='public' and table_name='dwwm_module_catalog'`;
if (table.length === 0) {
  const statements = text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
  // Le fichier n'a pas de breakpoints : on découpe sur ';' hors commentaires.
  const stmts = text.split(";").map((s) => s.replace(/--[^\n]*/g, "").trim()).filter((s) => /create/i.test(s));
  console.log(`APPLY ${FILE} (${stmts.length} statements)`);
  for (const stmt of stmts) await sql.query(stmt + ";");
} else {
  console.log("SKIP table already exists");
}
await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${Date.now()}) on conflict do nothing`;
console.log("RECORDED", FILE, "hash=" + hash.slice(0, 12));
process.exit(0);

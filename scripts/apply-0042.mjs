/** Applique drizzle/0042_voice_routines.sql sur Neon (specs/066).
 * Idempotent : hash enregistré dans drizzle.__drizzle_migrations.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });
const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }
const sql = neon(url);

const FILE = "drizzle/0042_voice_routines.sql";
const text = readFileSync(FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`select hash from drizzle.__drizzle_migrations`;
if (existing.some((r) => r.hash === hash)) {
  console.log("SKIP already-recorded", FILE);
  process.exit(0);
}
const stmts = text.split(";").map((s) => s.replace(/--[^\n]*/g, "").trim()).filter((s) => /create/i.test(s));
console.log(`APPLY ${FILE} (${stmts.length} statements)`);
for (const st of stmts) await sql.query(st);
await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${Date.now()}) on conflict do nothing`;
console.log("OK", hash.slice(0, 12));

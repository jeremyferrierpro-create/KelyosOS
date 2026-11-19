/**
 * Applique drizzle/0045_aidf_scopes.sql sur Neon (specs/065 phase 3, FR-009).
 * Idempotent : hash déjà enregistré → SKIP ; les UPDATE sont de toute façon
 * gardés par `NOT scopes @> [...]` (rejouable sans double grant).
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

const FILE = "drizzle/0045_aidf_scopes.sql";
const text = readFileSync(FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`select hash from drizzle.__drizzle_migrations`;
if (existing.some((r) => r.hash === hash)) {
  console.log("SKIP already-recorded", FILE);
  process.exit(0);
}
const noComments = text.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const stmts = noComments.split(";").map((s) => s.trim()).filter((s) => /update/i.test(s));
console.log(`APPLY ${FILE} (${stmts.length} statements)`);
for (const stmt of stmts) await sql.query(stmt + ";");
await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${Date.now()}) on conflict do nothing`;
console.log("RECORDED", FILE, "hash=" + hash.slice(0, 12));
process.exit(0);

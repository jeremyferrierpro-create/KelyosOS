/** Quick connectivity probe — checks if Neon DB is reachable and which tables exist. */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }

try {
  const sql = neon(url);
  const tables = await sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema='public' AND table_name LIKE 'kernel%'
    ORDER BY table_name
  `;
  console.log("CONNECTED. Kernel tables:", tables.map((r) => r.table_name).join(", "));
  
  // Check if orchestrated_missions table already exists
  const hasOrch = tables.some((r) => r.table_name === "kernel_orchestrated_missions");
  console.log("HAS_ORCHESTRATED_TABLE:", hasOrch);
  
  // Check migration history
  const migrations = await sql`SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at`;
  console.log("APPLIED_MIGRATIONS:", migrations.length);
} catch (e) {
  console.error("DB_ERROR:", e.message?.slice(0, 120));
  process.exit(1);
}

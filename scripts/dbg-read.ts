import { getDb } from "../src/lib/db";
import { sql } from "drizzle-orm";
async function main() {
  const db = getDb();
  const rows = await db.execute(sql`SELECT at, decision, session_ref FROM kernel_voice_turns WHERE decision LIKE 'dbg-%' ORDER BY at DESC LIMIT 60`);
  for (const r of rows.rows as any[]) console.log(new Date(r.at).toISOString(), r.decision, (r.session_ref||"").slice(0,8));
}
main().then(() => process.exit(0)).catch((e) => { console.log("ERR", e.message?.slice(0,300)); process.exit(1); });

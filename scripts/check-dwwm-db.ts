import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { getDb, isDatabaseConfigured, dwwmModules, dwwmChunks } from "../src/lib/db";
import { sql } from "drizzle-orm";

async function main() {
  if (!isDatabaseConfigured()) { console.log("DB non configurée"); return; }
  const db = getDb();
  const mods = await db.select().from(dwwmModules);
  console.log("dwwm_modules:", mods.length);
  mods.forEach((m) => console.log(" -", m.code, "|", (m.title ?? "").slice(0, 75)));
  const cnt = await db.execute(sql`select count(*)::int n from dwwm_chunks`);
  console.log("dwwm_chunks total:", (cnt.rows?.[0] as { n: number })?.n ?? cnt.rows);
  const byMod = await db.execute(sql`select module_code, count(*)::int n from dwwm_chunks group by module_code order by n desc`);
  console.log("par module:", JSON.stringify(byMod.rows));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });

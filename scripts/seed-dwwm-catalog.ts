/**
 * Seed `dwwm_module_catalog` depuis `src/lib/dwwm/module-catalog.ts`
 * (specs/062 T003). Idempotent : upsert sur (tenant NULL, slug) —
 * un rejeu rend le même état, jamais de doublon.
 *   npx tsx scripts/seed-dwwm-catalog.ts
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { getDb, isDatabaseConfigured, dwwmModuleCatalog } from "../src/lib/db";
import { DWWM_MODULE_CATALOG } from "../src/lib/dwwm/module-catalog";
import { sql } from "drizzle-orm";

async function main() {
  if (!isDatabaseConfigured()) { console.error("DATABASE_URL absente"); process.exit(2); }
  const db = getDb();
  let n = 0;
  for (const m of DWWM_MODULE_CATALOG) {
    // tenant_id NULL = référentiel global ; file_count réel mesuré au scan.
    await db.execute(sql`
      insert into dwwm_module_catalog (module_slug, title, domain, file_count, competency_codes, app_candidate, priority)
      values (${m.slug}, ${m.title}, ${m.domain}, 0, ${"{" + m.competencyCodes.join(",") + "}"}::text[], ${m.appCandidate}, ${m.priority})
      on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), module_slug)
      do update set title = excluded.title, domain = excluded.domain,
                    competency_codes = excluded.competency_codes,
                    app_candidate = excluded.app_candidate, priority = excluded.priority,
                    updated_at = now()
    `);
    n++;
  }
  const cnt = await db.execute(sql`select count(*)::int n from dwwm_module_catalog where tenant_id is null`);
  console.log(`seed: ${n} modules upsertés — total global en base : ${(cnt.rows?.[0] as { n: number })?.n}`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });

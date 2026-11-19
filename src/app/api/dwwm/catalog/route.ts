import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { getDb, isDatabaseConfigured, dwwmModuleCatalog, dwwmChunks } from "@/lib/db";
import { DWWM_MODULE_CATALOG } from "@/lib/dwwm/module-catalog";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * GET /api/dwwm/catalog — specs/062 T005 : les 20 modules de formation
 * joints à leur état d'ingestion réel (file_count, chunks, ingested_at).
 * `runtime:read` — lecture de référentiel, pas d'exécution.
 * POST /api/dwwm/catalog/reindex — `tool:execute` : ré-upsert le
 * référentiel (équivalent serveur du seed) ; l'ingestion chunks reste
 * un acte script borné (jamais déclenchée par une simple route GET).
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.runtimeRead);
    c.auth = auth;
    if (!isDatabaseConfigured()) throw KernelError.unavailable("Base non configurée.");
    const db = getDb();
    const rows = await db.execute(sql`
      select m.module_slug, m.title, m.domain, m.file_count, m.competency_codes,
             m.app_candidate, m.priority, m.ingested_at,
             (select count(*)::int from dwwm_chunks ch where ch.module_code = m.module_slug) as chunks
      from dwwm_module_catalog m
      where m.tenant_id is null
      order by m.priority, m.module_slug
    `);
    return { modules: rows.rows ?? [], expected: DWWM_MODULE_CATALOG.length };
  });
}

/** POST — ré-upsert le référentiel global (seed serveur, idempotent). */
export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.toolExecute);
    c.auth = auth;
    if (!isDatabaseConfigured()) throw KernelError.unavailable("Base non configurée.");
    const db = getDb();
    let n = 0;
    for (const m of DWWM_MODULE_CATALOG) {
      await db.execute(sql`
        insert into dwwm_module_catalog (module_slug, title, domain, competency_codes, app_candidate, priority)
        values (${m.slug}, ${m.title}, ${m.domain}, ${"{" + m.competencyCodes.join(",") + "}"}::text[], ${m.appCandidate}, ${m.priority})
        on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), module_slug)
        do update set title = excluded.title, domain = excluded.domain,
                      competency_codes = excluded.competency_codes,
                      app_candidate = excluded.app_candidate, priority = excluded.priority,
                      updated_at = now()
      `);
      n++;
    }
    return { reindexed: n };
  });
}

import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { withTimeout } from "@/lib/kernel/asyncutil";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/runtime/demo — governed read of the isolated DEMO tenants.
 *
 * Exercises the full Phase 1 boundary on a real persistence path:
 *   1. authentication  → resolveAuth (fail-closed if secret/store/token missing)
 *   2. authorization   → requireScope(demo_tenant:read)
 *   3. input contract  → mustParse(PaginationSchema) rejects malformed limits (400)
 *   4. bounded I/O     → withTimeout(store.listDemoTenants) → 504 on expiry
 *
 * Demo data is clearly separated (isDemo = true) and never mixed with real data.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
    requireScope(auth.principal, SCOPE.demoTenantRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const store = defaultStore();
    if (!store) throw KernelError.unavailable("Persistance du runtime indisponible.");

    const tenants = await withTimeout(() => store.listDemoTenants(limit));
    return {
      viewer: { tenantId: auth.tenant.id, principalId: auth.principal.id },
      count: tenants.length,
      demo: tenants.map((t) => ({ id: t.id, slug: t.slug, name: t.name, isDemo: t.isDemo })),
    };
  });
}

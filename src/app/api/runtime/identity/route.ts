import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/runtime/identity — governed, requires a valid bearer session with the
 * `identity:read` scope. Returns ONLY non-sensitive, redacted facts about the
 * resolved principal/tenant. The raw token and the token hash are never returned.
 *
 * Auth is resolved INSIDE runGuarded so every failure (no token, unknown, expired,
 * revoked, cross-tenant, missing scope) is captured in the correlated envelope with
 * the correct fail-closed status — never a leak, never a silent success.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
    requireScope(auth.principal, SCOPE.identityRead);
    c.auth = auth;
    return {
      principal: {
        id: auth.principal.id,
        label: auth.principal.label,
        kind: auth.principal.kind,
        scopes: auth.principal.scopes,
      },
      tenant: {
        id: auth.tenant.id,
        slug: auth.tenant.slug,
        name: auth.tenant.name,
        isDemo: auth.tenant.isDemo,
      },
      // Session id is safe to expose; token/hash are not.
      sessionId: auth.session.id,
      expiresAt: auth.session.expiresAt,
    };
  });
}

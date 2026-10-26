/**
 * KelyOS — API route: engine status for cockpit (LOT 4).
 *
 * GET /api/runtime/engines → list all engines with current availability.
 * Authenticated: requires a valid session cookie to resolve principal scopes.
 */
import { NextResponse } from "next/server";
import { getEngineSummaries } from "@/lib/kernel/catalogue-bridge";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";

export async function GET(req: Request) {
  let auth;
  try {
    auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
  } catch {
    // Unauthenticated: show basic engine list without scope filtering
    return NextResponse.json({
      engines: getEngineSummaries([]),
      authenticated: false,
      note: "Scope-dependent availability requires authentication.",
    });
  }

  const scopes = auth.principal.scopes;
  const summaries = getEngineSummaries(scopes);

  return NextResponse.json({
    engines: summaries,
    authenticated: true,
    principal: auth.principal.label,
    tenant: auth.tenant.slug,
    available: summaries.filter((e) => e.canExecuteNow).length,
    total: summaries.length,
  });
}

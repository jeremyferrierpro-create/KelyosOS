import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { recordFailure, capabilityGaps } from "@/lib/capabilities/failure-journal";

export const dynamic = "force-dynamic";

/**
 * /api/voice/failures — journal d'échecs → priorisation des capacités
 * (specs/064 FR-015, T011).
 *   GET  ?days=…&limit=… → gaps agrégés (kind+ref les plus fréquents) — `voice:read`
 *   POST {kind,ref,detail?} → consigne UN échec observé — `voice:write`
 * Tenant + principal = session authentifiée, jamais le corps.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const days = Math.min(Math.max(Number(req.nextUrl.searchParams.get("days") ?? 90) || 90, 1), 365);
    const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get("limit") ?? 20) || 20, 1), 100);
    const gaps = await capabilityGaps(auth.tenant.id, days, limit);
    return { gaps, count: gaps.length };
  });
}

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const b = body as { kind?: unknown; ref?: unknown; detail?: unknown };
    const kind = typeof b?.kind === "string" ? b.kind : "";
    const ref = typeof b?.ref === "string" ? b.ref : "";
    const detail = typeof b?.detail === "string" ? b.detail : "";
    const ok = await recordFailure(auth.tenant.id, auth.principal.id, { kind, ref, detail });
    if (!ok) throw KernelError.invalidInput("kind/ref invalides (kind ∈ liste fermée, ref requis).");
    return { recorded: true };
  });
}

import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { buildAuditTrail } from "@/lib/kernel/audit-service";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/runtime/missions/:id/audit — Feature 009 (#24) : reconstruction d'audit
 * ordonnée et VÉRIFIÉE d'une mission réelle, en **lecture seule**.
 *
 * Gouvernance : `resolveAuth` fail-closed + `requireScope(missionRead)`. Isolation
 * tenant stricte : `getMission` (dans `buildAuditTrail`) résout une mission d'un
 * autre tenant en **404** (existence non révélée) AVANT toute lecture d'événements
 * ou d'approbations. Sortie assainie (voir `audit.ts`) : jamais d'`args_hash`,
 * d'identifiants internes #09, ni de `result` d'outil. **Aucune mutation.**
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { id } = await params;
    const limit = Math.min(200, Number.parseInt(req.nextUrl.searchParams.get("limit") ?? "50", 10) || 50);
    const trail = await buildAuditTrail(defaultMissionStore(), defaultApprovalStore(), auth, id, limit);
    return { audit: trail };
  });
}

import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { buildAuditTrail } from "@/lib/kernel/audit-service";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";

export const dynamic = "force-dynamic";

/**
 * GET /api/cockpit/missions/:id/audit — Feature 009 (#24), BFF du cockpit pour la
 * vue d'audit en **lecture seule** (`MissionAudit`).
 *
 * Même contrat que la voie runtime : `resolveAuth` (cookie HttpOnly démo, fail-closed)
 * + `requireScope(missionRead)` + isolation tenant (mission d'autrui → **404**, aucune
 * existence révélée) + sortie assainie. **Aucune mutation.**
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { id } = await params;
    const limit = Math.min(200, Number.parseInt(req.nextUrl.searchParams.get("limit") ?? "50", 10) || 50);
    const trail = await buildAuditTrail(defaultMissionStore(), defaultApprovalStore(), auth, id, limit);
    return { audit: trail };
  });
}

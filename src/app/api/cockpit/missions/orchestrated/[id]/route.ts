import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { getOrchestratedMission } from "@/lib/kernel/orchestrated-store";

export const dynamic = "force-dynamic";

/**
 * /api/cockpit/missions/orchestrated/:id — read a single orchestrated mission.
 * Tenant-scoped: a foreign mission returns 404 (no existence leak).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;
    const { id } = await params;
    const mission = await getOrchestratedMission(id, auth.tenant.id);
    return { mission };
  });
}

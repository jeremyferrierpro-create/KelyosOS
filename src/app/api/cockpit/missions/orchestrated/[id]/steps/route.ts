import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { getOrchestratedMission } from "@/lib/kernel/orchestrated-store";
import { listStepJournal, buildStepJournalView } from "@/lib/kernel/step-journal";

export const dynamic = "force-dynamic";

/**
 * /api/cockpit/missions/orchestrated/:id/steps — LOT 16 step execution journal.
 *
 * Read-only, tenant-scoped. A foreign or unknown mission returns 404 via
 * getOrchestratedMission (no existence leak). Steps are returned in declaration
 * order with state, tool, timing and a sanitized error. The raw tool `result`
 * payload is intentionally NOT exposed to keep the read surface minimal.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { id } = await params;
    // Existence + tenant check (throws notFound for cross-tenant/unknown).
    const mission = await getOrchestratedMission(id, auth.tenant.id);
    const journal = await listStepJournal(id, auth.tenant.id);

    const declaredSteps =
      (mission.declaration as { steps?: Array<{ id: string }> } | null)?.steps ?? [];
    const steps = buildStepJournalView(journal, declaredSteps);

    return {
      missionId: id,
      missionState: mission.state,
      count: steps.length,
      steps,
    };
  });
}

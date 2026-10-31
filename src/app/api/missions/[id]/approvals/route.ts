import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import type { ApprovalRecord } from "@/lib/kernel/approvalstore";

export const dynamic = "force-dynamic";

/** Vue assainie d'une approbation pour le client (aucune empreinte, aucun identifiant interne). */
function toView(a: ApprovalRecord) {
  return {
    id: a.id,
    missionId: a.missionId,
    tool: a.tool,
    risk: a.risk,
    status: a.status,
    requestedAt: a.requestedAt,
    decidedAt: a.decidedAt,
    expiresAt: a.expiresAt,
  };
}

/**
 * GET /api/missions/:id/approvals — Feature 008 (#09), lecture des demandes
 * d'approbation d'une mission (Vue humaine).
 *
 * Gouvernance : `resolveAuth` fail-closed + scope de lecture (`missionRead`).
 * Lecture **strictement tenant-isolée** (`listForMission(tenantId, …)`) — une
 * mission d'un autre tenant ne révèle aucune existence. Sortie assainie : ni
 * l'empreinte (`args_hash`), ni les identifiants de principal ne sont exposés.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

    const { id } = await params;
    const rows = await approvals.listForMission(auth.tenant.id, id);
    return { approvals: rows.map(toView) };
  });
}

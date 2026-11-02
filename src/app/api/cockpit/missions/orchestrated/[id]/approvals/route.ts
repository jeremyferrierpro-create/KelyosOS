import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { getOrchestratedMission } from "@/lib/kernel/orchestrated-store";
import { defaultOrchestratedApprovalStore } from "@/lib/kernel/orchestrated-approvalstore";
import { sanitizeOrchestratedApproval } from "@/lib/kernel/orchestrated-approval";

export const dynamic = "force-dynamic";

/**
 * GET /api/cockpit/missions/orchestrated/:id/approvals — Feature 045 (T011, C5).
 *
 * Lecture des demandes d'approbation PAR PAS d'une mission orchestrée (vue humaine).
 * Gouvernance : `resolveAuth` fail-closed + scope de LECTURE (`missionRead`).
 * Isolation tenant stricte : `getOrchestratedMission` lève `not_found` (404) pour une
 * mission absente OU d'un autre tenant — aucune existence révélée (anti-énumération,
 * principe III). Sortie assainie : ni l'empreinte (`argsHash`), ni les identifiants de
 * principal ne sont exposés ; le `stepId` EST rendu — l'unité d'approbation est le pas.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { id } = await params;
    // Existence + tenant (lève 404 pour absent/étranger — ne fuit aucune existence).
    await getOrchestratedMission(id, auth.tenant.id);

    const approvals = defaultOrchestratedApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

    const rows = await approvals.listForMission(auth.tenant.id, id);
    return { approvals: rows.map(sanitizeOrchestratedApproval) };
  });
}

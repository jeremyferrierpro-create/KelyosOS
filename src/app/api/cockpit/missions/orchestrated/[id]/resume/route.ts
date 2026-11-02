import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { resumeOrchestratedMission } from "@/lib/kernel/orchestrated-store";
import { defaultOrchestratedApprovalStore } from "@/lib/kernel/orchestrated-approvalstore";

export const dynamic = "force-dynamic";

/**
 * POST /api/cockpit/missions/orchestrated/:id/resume — Feature 045 (T013, C3).
 *
 * Reprise HUMAINE explicite d'une mission en `awaiting_approval`. AUCUN automatisme :
 * rien ne se rejoue tout seul — seul cet appel, passé par un porteur doté des scopes
 * d'écriture, prolonge l'exécution après une approbation.
 *
 * Gouvernance : origine de confiance (mutation), `resolveAuth` fail-closed, scopes
 * `missionWrite` + `toolExecute`. La reprise est un CAS `awaiting_approval → running` :
 *  - mission absente / autre tenant → 404 (anti-énumération, `resumeOrchestratedMission`) ;
 *  - mission non en attente, ou CAS perdu face à une reprise concurrente, ou aucune
 *    approbation enregistrée → 409 (`KernelError.conflict`) ;
 *  - persistance indisponible → 503 (`unavailable`).
 *
 * Le verdict de la passe (terminal OU nouvelle pause séquentielle sur un pas `high` non
 * approuvé) est écrit par le chemin d'exécution déjà gardé (CAS, SM6, aucun rapport en
 * pause) — la route ne fait qu'exposer l'état final, sans empreinte.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite, SCOPE.toolExecute);
    c.auth = auth;

    const { id } = await params;

    const approvals = defaultOrchestratedApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

    // CAS + poursuite gouvernée. Lève 404/409/503 selon l'état et la décision (voir ci-dessus).
    const mission = await resumeOrchestratedMission(id, auth, approvals);

    return {
      mission: { id: mission.id, state: mission.state, report: mission.report, error: mission.error },
    };
  });
}

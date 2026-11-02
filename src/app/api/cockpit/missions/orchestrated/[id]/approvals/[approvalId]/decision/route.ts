import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, ApprovalDecisionSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { getOrchestratedMission, updateMissionState } from "@/lib/kernel/orchestrated-store";
import { defaultOrchestratedApprovalStore } from "@/lib/kernel/orchestrated-approvalstore";
import { sanitizeOrchestratedApproval } from "@/lib/kernel/orchestrated-approval";

export const dynamic = "force-dynamic";

/**
 * POST /api/cockpit/missions/orchestrated/:id/approvals/:approvalId/decision —
 * Feature 045 (T012, C2), décision HUMAINE sur un PAS orchestré (`approve`|`deny`).
 *
 * Miroir gouverné de la décision mono, élargi au pas. Gouvernance : origine de confiance
 * (mutation), `resolveAuth` fail-closed, scopes d'ÉCRITURE (`missionWrite` + `toolExecute`)
 * — autoriser un effet est un acte gouverné. La décision est un CAS `pending →
 * approved|denied` (première fait foi ; expirée → refus fail-closed ; autre tenant → 404).
 *
 * **AUCUN AUTOMATISME** (principe II, SC-005) :
 *  - `approve` N'EXÉCUTE PAS le pas : la reprise est un appel humain distinct à `/resume` ;
 *  - `deny` clôture la mission en `failed` (motif `denied`, AUCUN rapport) — l'outil n'est
 *    jamais appelé. Traverser la garde n'accorde AUCUN scope supplémentaire (principe III).
 *
 * L'empreinte (`argsHash`) n'est JAMAIS renvoyée (C5/principe IV).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; approvalId: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite, SCOPE.toolExecute);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const { decision } = mustParse(ApprovalDecisionSchema, body);
    const { id: missionId, approvalId } = await params;

    const approvals = defaultOrchestratedApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

    // La mission doit exister et appartenir au tenant (404 anti-énumération, principe III).
    await getOrchestratedMission(missionId, auth.tenant.id);

    // La demande doit exister, être du tenant ET de la mission du chemin.
    const before = await approvals.getForTenant(approvalId, auth.tenant.id);
    if (!before || before.missionId !== missionId) {
      throw KernelError.notFound("Approbation introuvable.");
    }

    // CAS `pending → approved|denied` (le magasin lève conflict si déjà décidée / expirée).
    const rec = await approvals.decide({
      id: approvalId,
      tenantId: auth.tenant.id,
      decision,
      decidedBy: auth.principal.id,
      now: new Date(),
    });

    // REFUS → clôture humaine de la mission en `failed`, AUCUN rapport (C2/SM6). APPROBATION →
    // ne rien exécuter ici : la reprise est un nouvel appel `/resume` du demandeur.
    if (decision === "deny") {
      await updateMissionState(missionId, auth.tenant.id, "failed", {
        error: { code: "denied", message: "Pas à effet refusé par décision humaine." },
      });
    }

    return { approval: sanitizeOrchestratedApproval(rec), resumed: false };
  });
}

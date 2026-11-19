import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, ApprovalDecisionSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { recordTerminal, getMission, cancelMission } from "@/lib/kernel/operator";
import { isTerminal } from "@/lib/kernel/mission";

export const dynamic = "force-dynamic";

/** Vue assainie après décision (aucune empreinte, aucun identifiant de principal exposé). */
function toView(a: { id: string; missionId: string; tool: string; risk: string; status: string; decidedAt: string | null; expiresAt: string }) {
  return { id: a.id, missionId: a.missionId, tool: a.tool, risk: a.risk, status: a.status, decidedAt: a.decidedAt, expiresAt: a.expiresAt };
}

/**
 * POST /api/missions/:id/approvals/:approvalId/decision — Feature 008 (#09),
 * décision HUMAINE sur une demande d'approbation (`{ decision: "approve"|"deny" }`).
 *
 * Gouvernance : origine de confiance (mutation), `resolveAuth` fail-closed, puis
 * scopes d'ÉCRITURE (`missionWrite` + `toolExecute`) — approuver une écriture est
 * un acte gouverné, jamais une simple lecture. La décision est un CAS `pending →
 * approved|denied` (première fait foi ; expirée → refus fail-closed ; autre tenant
 * → `not_found`).
 *
 * **AUCUN AUTOMATISME** (déterminisme, SC-005) :
 *  - `approve` ne RÉEXÉCUTE pas l'outil : la reprise est un NOUVEL appel humain à
 *    `/execute` qui trouvera l'approbation valide et franchira la garde ;
 *  - `deny` clôture la mission en `failed` (motif `denied`) — l'outil n'est jamais
 *    appelé. Traverser la garde n'accorde AUCUN scope supplémentaire (principe III).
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

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

    // La demande doit exister, appartenir au tenant ET à la mission du chemin.
    const before = await approvals.getForTenant(approvalId, auth.tenant.id);
    if (!before || before.missionId !== missionId) {
      throw KernelError.notFound("Approbation introuvable.");
    }

    const rec = await approvals.decide({
      id: approvalId,
      tenantId: auth.tenant.id,
      decision,
      decidedBy: auth.principal.id,
      now: new Date(),
    });

    // REFUS → clôture humaine de la mission (jamais d'exécution). APPROBATION → ne
    // rien exécuter ici : la reprise est un nouvel appel `/execute` du demandeur.
    // La clôture respecte la machine à états : une mission de proposition
    // vocale/dock jamais dispatchée reste `queued` — `queued → failed` est
    // interdit, la seule sortie légale est `cancelled` (jamais exécutée).
    if (decision === "deny") {
      const store = defaultMissionStore();
      const m = await getMission(store, auth, missionId);
      if (!isTerminal(m.state)) {
        if (m.state === "queued") {
          await cancelMission(store, auth, ctx.correlationId, missionId);
        } else {
          await recordTerminal(store, auth, ctx.correlationId, missionId, {
            state: "failed",
            error: { code: "denied", message: "Écriture à risque refusée par décision humaine." },
          });
        }
      }
    }

    return { approval: toView(rec), resumed: false };
  });
}

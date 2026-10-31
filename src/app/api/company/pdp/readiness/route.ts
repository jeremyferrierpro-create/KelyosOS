import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { readCompanyProfile } from "@/lib/company/repository";
import { assessPdpReadiness } from "@/lib/pdp/readiness";

export const dynamic = "force-dynamic";

/**
 * /api/company/pdp/readiness — état de PRÉPARATION au dépôt chez une PDP (lecture seule).
 *
 *  GET → relit l'identité du VENDEUR (session) et dit, champ par champ, si les préconditions
 *        d'une future transmission sont réunies (`company:read`).
 *
 * C'est une vue, pas un acte : rien n'est transmis, rien n'est écrit. Le serveur est seul juge —
 * le client ne reçoit AUCUN `tenantId` et ne recalcule rien. La portée `company:read` est celle de
 * l'identité vendeur, parce que la PDP se branche sur l'immatriculation et le compte du créancier,
 * pas sur un document isolé.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.companyRead);
    c.auth = auth;

    const profile = await readCompanyProfile(auth.tenant.id);
    if (!profile) throw KernelError.notFound("Espace introuvable pour cette session.");

    // `chosenPdp` : aucune plateforme contractualisée à ce jour — le champ de saisie viendra avec
    // l'abonnement réel. Le verdict reste donc honnêtement « en préparation ».
    const readiness = assessPdpReadiness(profile, null);
    return { readiness };
  });
}

import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { composeOnTheFly } from "@/lib/briefing/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/voice/briefing — briefing de lancement à la demande (spec 066,
 * wrapper specs/070) : renvoie le briefing persisté du jour s'il existe,
 * sinon compose à la volée SANS persistance. Contrat `{ text }` inchangé.
 * `voice:read` — lecture seule, aucune écriture métier.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const { text, error } = await composeOnTheFly({ tenantId: auth.tenant.id, principalId: auth.principal.id });
    return { text: text || null, error: text ? undefined : (error ?? "briefing indisponible") };
  });
}

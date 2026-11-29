import { NextRequest } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { briefingOfTheDay, isPastCutoff } from "@/lib/briefing/service";
import { isBriefingKind } from "@/lib/briefing/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/voice/briefings/today?kind=briefing|debriefing — dernier
 * artefact `ready` du jour local (specs/070). `voice:read`.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const kindParam = req.nextUrl.searchParams.get("kind");
    const kind = isBriefingKind(kindParam) ? kindParam : "briefing";
    const briefing = await briefingOfTheDay(
      { tenantId: auth.tenant.id, principalId: auth.principal.id }, kind,
    );
    // `pastCutoff` permet au client de déclencher le débriefing AUTO sans
    // dupliquer la règle d'heure de coupure (réglage serveur).
    return { briefing, pastCutoff: await isPastCutoff() };
  });
}

import { NextRequest } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { readBriefing } from "@/lib/briefing/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/voice/briefings/[id] — détail complet (facts, sections,
 * sources). `voice:read`. 404 si hors (tenant, principal) — pas de
 * fuite d'existence.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const { id } = await params;
    const briefing = await readBriefing(
      { tenantId: auth.tenant.id, principalId: auth.principal.id }, id,
    );
    if (!briefing) throw KernelError.notFound("Briefing introuvable.");
    return { briefing };
  });
}

import { NextRequest, NextResponse } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { readBriefing } from "@/lib/briefing/service";
import { renderBriefingPdf } from "@/lib/briefing/pdf";

export const dynamic = "force-dynamic";

/**
 * GET /api/voice/briefings/[id]/pdf — export PDF du briefing (specs/070).
 * `voice:read`. 404 hors tenant/principal ; 503 si Chromium indisponible
 * (erreur nommée, jamais de faux PDF).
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
    if (briefing.status !== "ready") {
      throw KernelError.unprocessable("Seul un briefing terminé peut être exporté.");
    }
    const pdf = await renderBriefingPdf(briefing);
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${briefing.kind}-${briefing.localDate}.pdf"`,
        "cache-control": "no-store",
      },
    });
  });
}

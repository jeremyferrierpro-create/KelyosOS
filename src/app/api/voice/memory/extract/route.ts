/**
 * /api/voice/memory/extract — enqueue d'un échange pour extraction
 * automatique de faits (specs/068 FR-001, T005).
 *
 * POST → session + `voice:write`. Le corps est UN échange borné
 * `{user, assistant, external?}` ; tenant/principal viennent de la
 * SESSION, jamais du corps. La réponse est immédiate : le job part en
 * file et le worker l'extrait en arrière-plan — l'appelant (voix)
 * n'attend jamais le LLM.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { enqueueExtraction, getExtractionStats } from "@/lib/memory/extract-queue";
import { drainExtractionQueue } from "@/lib/memory/extract-worker";
import { bumpMemoryStat } from "@/lib/voice/memory-stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ExtractBody = z.object({
  user: z.string().trim().min(1).max(2000),
  assistant: z.string().trim().min(1).max(2000),
  external: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    const parsed = ExtractBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: { message: "échange invalide (user/assistant requis, 2000 car. max)" } }, { status: 400 });
    }
    const { user, assistant, external } = parsed.data;
    const queued = enqueueExtraction({
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
      userText: user,
      assistantText: assistant,
      external,
      enqueuedAt: Date.now(),
    });
    // FR-008 : file saturée → drop persisté (honnêteté des compteurs).
    if (!queued) void bumpMemoryStat(auth.tenant.id, auth.principal.id, "dropped");
    // La route draine sa propre file (les instances de module peuvent
    // différer sous Turbopack) — fire-and-forget, jamais attendu.
    if (queued) void drainExtractionQueue().catch(() => {});
    return NextResponse.json({ ok: true, queued, stats: getExtractionStats() });
  });
}

/** GET → compteurs d'extraction (FR-008) — lecture seule, `voice:read`. */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    return NextResponse.json({ ok: true, stats: getExtractionStats() });
  });
}

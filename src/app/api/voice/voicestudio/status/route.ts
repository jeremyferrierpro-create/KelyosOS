/**
 * GET /api/voice/voicestudio/status — specs/067 FR-008 : sonde honnête
 * du service VoiceStudio local. `voice:read`. `misconfigured` quand
 * KELYOS_VOICESTUDIO_URL n'est pas loopback — jamais de repli silencieux.
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { probeVoiceStudio, VoiceStudioError } from "@/lib/voice/voicestudio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    try {
      const health = await probeVoiceStudio();
      return NextResponse.json({
        ok: true,
        state: health ? "connected" : "unavailable",
        engine: health?.engine ?? null,
        device: health?.device ?? null,
        version: health?.version ?? null,
      });
    } catch (e) {
      if (e instanceof VoiceStudioError && e.kind === "bad-config") {
        return NextResponse.json({ ok: true, state: "misconfigured", detail: e.message }, { status: 200 });
      }
      throw e;
    }
  });
}

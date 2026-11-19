/**
 * GET /api/voice/voicestudio/profiles — specs/067 FR-003 : inventaire des
 * profils VoiceStudio (clones + designs) avec leur état de consentement
 * RÉEL (attestation, verified_own_voice, audio de consentement) et le
 * fait d'être ou non enregistré dans le registre KelyOS du principal.
 * `voice:read`. 503 honnête si le service est absent.
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { listVoiceStudioProfiles } from "@/lib/voice/voicestudio";
import { listExternalVoices, externalVoiceKey } from "@/lib/voice/external-voices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    let profiles;
    try {
      profiles = await listVoiceStudioProfiles();
    } catch (e) {
      throw KernelError.unavailable(`VoiceStudio injoignable — ${e instanceof Error ? e.message : String(e)}`);
    }
    const registered = new Map(
      (await listExternalVoices(auth.tenant.id, auth.principal.id))
        .map((r) => [r.profileId, { voiceKey: r.voiceKey, status: r.status }]),
    );
    return NextResponse.json({
      ok: true,
      profiles: profiles.map((p) => ({
        ...p,
        voiceKey: externalVoiceKey(p.id),
        registered: registered.get(p.id) ?? null,
      })),
    });
  });
}

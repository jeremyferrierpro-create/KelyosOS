/**
 * /api/voice/library — bibliothèque de voix (GET, `voice:read`).
 *
 * Retourne le catalogue FERMÉ `VOICE_LIBRARY` enrichi de la disponibilité
 * RÉELLE mesurée auprès du sidecar TTS (`/health` → voix résolubles sur
 * disque). Une voix déclarée mais sans modèle est `available:false` —
 * jamais de voix affichée comme fonctionnelle sans preuve.
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { VOICE_LIBRARY, DEFAULT_VOICE_ID } from "@/lib/voice/voices";
import { probeTtsSidecar } from "@/lib/voice/tts";
import { listExternalVoices } from "@/lib/voice/external-voices";
import { probeVoiceStudio, VoiceStudioError } from "@/lib/voice/voicestudio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    const health = await probeTtsSidecar();
    const available = new Set(health?.voices ?? []);
    const sidecarUp = health !== null;

    // specs/067 — voix externes VoiceStudio : seules les lignes ACTIVES
    // du registre (tenant+principal) sont exposées ; `available` exige
    // le backend réellement joignable — jamais de voix fantôme.
    const [external, vsResult] = await Promise.all([
      listExternalVoices(auth.tenant.id, auth.principal.id).catch(() => []),
      probeVoiceStudio().then((h) => ({ health: h, badConfig: false })).catch((e) => ({
        health: null,
        badConfig: e instanceof VoiceStudioError && e.kind === "bad-config",
      })),
    ]);
    const vsHealth = vsResult.health;
    const vsUp = vsHealth !== null;
    const externalActive = external.filter((r) => r.status === "active");

    return NextResponse.json({
      ok: true,
      defaultVoice: DEFAULT_VOICE_ID,
      tts: {
        state: sidecarUp ? "connected" : "unavailable",
        detail: sidecarUp ? "sidecar TTS joint" : "sidecar TTS injoignable — aucune voix synthétisable",
      },
      voicestudio: {
        state: vsUp ? "connected" : vsResult.badConfig ? "misconfigured" : "unavailable",
        engine: vsHealth?.engine ?? null,
        detail: vsUp
          ? `VoiceStudio joint (${vsHealth?.engine ?? "?"} ${vsHealth?.version ?? ""})`
          : vsResult.badConfig
            ? "KELYOS_VOICESTUDIO_URL invalide — doit être loopback http"
            : "VoiceStudio injoignable — les voix externes sont indisponibles",
      },
      voices: [
        ...VOICE_LIBRARY.map((v) => ({
          id: v.id,
          label: v.label,
          gender: v.gender,
          lang: v.lang,
          engine: v.engine,
          description: v.description,
          isDefault: v.isDefault === true,
          sampleText: v.sampleText,
          available: sidecarUp && available.has(v.id),
        })),
        ...externalActive.map((r) => ({
          id: r.voiceKey,
          label: r.name,
          gender: "unknown",
          lang: r.language === "Auto" ? "auto" : r.language,
          engine: "voicestudio",
          description: `Voix ${r.kind === "clone" ? "clonée" : "designée"} via VoiceStudio — ${r.consentBasis === "own_voice" ? "voix propre attestée" : r.consentBasis === "speaker_permission" ? "voix tierce autorisée" : "design synthétique"}.`,
          isDefault: false,
          sampleText: "Bonjour, je suis votre voix clonée. Comment puis-je vous aider ?",
          available: vsUp,
        })),
      ],
    });
  });
}

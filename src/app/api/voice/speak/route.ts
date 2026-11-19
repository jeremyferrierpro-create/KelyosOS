/**
 * /api/voice/speak — synthèse vocale à la demande (POST, `voice:read`).
 *
 * { voice, text } → audio/wav PCM16 du sidecar Piper. Validation côté
 * serveur : voix ∈ catalogue FERMÉ, texte borné — jamais de chaîne libre
 * vers le moteur. Sert à la prévisualisation des voix (Paramètres) ET à
 * la parole des réponses du moteur vocal (VoicePanel).
 *
 * Honnêteté : sidecar absent → 503 ; voix sans modèle → 503 ; le client
 * affiche le transcript et l'état dégradé, jamais de silence silencieux.
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { voiceById } from "@/lib/voice/voices";
import { ttsSynthesize } from "@/lib/voice/tts";
import { findActiveExternalVoice } from "@/lib/voice/external-voices";
import { voiceStudioSynthesize } from "@/lib/voice/voicestudio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TEXT_CHARS = 2000; // miroir du sidecar — défense en profondeur

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    let body: { voice?: unknown; text?: unknown };
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const voiceId = typeof body.voice === "string" ? body.voice : "";
    const text = typeof body.text === "string" ? body.text.trim() : "";

    const voice = voiceById(voiceId);
    if (!voice) throw KernelError.invalidInput("Voix inconnue — catalogue fermé.");
    if (!text) throw KernelError.invalidInput("Texte vide.");
    if (text.length > MAX_TEXT_CHARS) throw KernelError.invalidInput("Texte trop long (2000 caractères max).");

    // specs/067 — voix externe VoiceStudio (« vs-<profileId> ») : le
    // préfixe ne suffit JAMAIS — la ligne active du registre
    // (tenant+principal) est exigée, sinon refus franc.
    if (voice.engine === "voicestudio") {
      const row = await findActiveExternalVoice(auth.tenant.id, auth.principal.id, voice.id);
      if (!row) {
        throw KernelError.forbidden("Voix externe non enregistrée, révoquée ou d'un autre espace — refusée.");
      }
      const res = await voiceStudioSynthesize(row.profileId, text, { language: row.language === "Auto" ? undefined : row.language });
      if (!res.ok || !res.wav) {
        const why = res.status === "unreachable" || res.status === "bad-config"
          ? "service VoiceStudio injoignable ou mal configuré"
          : `VoiceStudio HTTP ${String(res.status)}`;
        throw KernelError.unavailable(`Synthèse vocale indisponible — ${why}.`);
      }
      return new NextResponse(res.wav, {
        status: 200,
        headers: { "content-type": "audio/wav", "cache-control": "no-store" },
      });
    }

    const res = await ttsSynthesize(voice.id, text);
    if (!res.ok || !res.wav) {
      const why = res.status === "unreachable" ? "sidecar TTS injoignable" : `sidecar TTS HTTP ${res.status}`;
      throw KernelError.unavailable(`Synthèse vocale indisponible — ${why}.`);
    }
    return new NextResponse(res.wav, {
      status: 200,
      headers: { "content-type": "audio/wav", "cache-control": "no-store" },
    });
  });
}

/**
 * /api/voice/status — états honnêtes des moteurs vocaux (spec 060, US5).
 *
 * GET → session requise + `voice:read`. Chaque moteur est sondé pour de
 * vrai (health/models, /api/tags) : `connected` seulement sur preuve,
 * `unavailable`/`declared` nomment le manque — jamais d'état inventé.
 * Le bridge WS (sidecar `scripts/voice-bridge.ts`) est sondé par sa route
 * de santé dédiée, pas ici : cette route ne présume pas de son lancement.
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { probeLlamaServer, probeOllama, probeTcp, probeOptionalService, type VoiceProbeResult } from "@/lib/voice/probe";
import { probeOsAgent } from "@/lib/voice/os-agent-client";
import { TTS_SIDECAR_URL } from "@/lib/voice/tts";
import { VOICESTUDIO_DEFAULT_URL } from "@/lib/voice/voicestudio";
import { VOICE_INTENTS } from "@/lib/voice/intent-router";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LLAMA_URL = process.env.LLAMA_SERVER_URL ?? "http://127.0.0.1:8080";
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const BRIDGE_PORT = Number(process.env.VOICE_BRIDGE_PORT ?? 3778);

/** T042 — états dégradés nommés : chaque composant absent est DÉCLARÉ. */
const DEGRADED_LABELS: Record<string, string> = {
  llamaServer: "moteur vocal llama-server",
  ollama: "cerveau Ollama",
  bridge: "bridge WebSocket",
  stt: "transcription STT",
  tts: "synthèse TTS",
  osAgent: "agent OS Windows",
};

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    const [llama, ollama, bridge, stt, tts, osAgent] = await Promise.all([
      probeLlamaServer(LLAMA_URL),
      probeOllama(OLLAMA_URL),
      probeTcp(BRIDGE_PORT, "bridge WS"),
      // STT : VoiceStudio (:3900) est le backend par défaut (spec 067) ;
      // KELYOS_STT_URL peut le remplacer (ex. Speaches :8001 historique).
      probeOptionalService("STT", "KELYOS_STT_URL", "/health", VOICESTUDIO_DEFAULT_URL),
      probeOptionalService("TTS", "KELYOS_TTS_URL", "/health", TTS_SIDECAR_URL),
      probeOsAgent().then((h): VoiceProbeResult => ({
        state: h.state === "connected" ? "connected" : h.state === "auth-required" ? "auth-required" : "unavailable",
        detail: h.detail ?? h.state,
      })),
    ]);

    const parts: Record<string, VoiceProbeResult> = { llamaServer: llama, ollama, bridge, stt, tts, osAgent };
    // `declared` = non configuré (pas une panne) ; unavailable/auth-required = dégradé réel.
    const degraded = Object.entries(parts)
      .filter(([, p]) => p.state === "unavailable" || p.state === "auth-required")
      .map(([k]) => DEGRADED_LABELS[k] ?? k);

    return NextResponse.json({
      ok: true,
      voice: {
        llamaServer: llama,
        ollama,
        bridge,
        stt,
        tts,
        osAgent,
        degraded,
        // specs/071 FR-009 — le pipeline d'intentions est un module pur :
        // `ready` par construction, avec le nombre d'intentions routées.
        // Aucun état `ready` n'est affiché sans preuve pour les sondes.
        intent: { state: "ready", intents: VOICE_INTENTS.length },
        router: { state: "ready", intents: VOICE_INTENTS.length },
        // Le moteur vocal est utilisable seulement si le runtime audio ET le
        // cerveau texte répondent tous les deux — jamais l'un sans l'autre.
        // Les composants `declared` (STT/TTS non configurés) ne bloquent pas :
        // la voix fonctionne en mode dégradé honnête (audio LFM3 natif).
        ready: llama.state === "connected" && ollama.state === "connected",
      },
    });
  });
}

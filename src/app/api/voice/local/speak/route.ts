import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Proxy SERVEUR de la synthese TTS : tente Speaches (Kokoro ou Piper FR) puis
 * le sidecar NeuTTS (8765). Renvoie les octets audio (WAV) ou 503 si aucun
 * backend ne repond.
 *
 * `voice` accepte deux formes FERMÉES :
 *  - `piper:<nom>` → modèle Piper FR correspondant (la voix EST le modèle,
 *    le paramètre voice de l'API est ignoré par Speaches pour Piper) ;
 *  - toute autre valeur → Kokoro `ff_siwis` (défaut, seul voice FR Kokoro).
 * Un nom inconnu retombe sur le défaut — jamais de modèle libre.
 */
const PIPER_FRENCH: Record<string, { model: string; voice: string }> = {
  siwis: { model: "speaches-ai/piper-fr_FR-siwis-medium", voice: "siwis" },
  tom: { model: "speaches-ai/piper-fr_FR-tom-medium", voice: "tom" },
  mls: { model: "speaches-ai/piper-fr_FR-mls-medium", voice: "mls" },
  upmc: { model: "speaches-ai/piper-fr_FR-upmc-medium", voice: "upmc" },
  gilles: { model: "speaches-ai/piper-fr_FR-gilles-low", voice: "gilles" },
};
const KOKORO_MODEL = "speaches-ai/Kokoro-82M-v1.0-ONNX";
const KOKORO_VOICE = "ff_siwis";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string; speed?: number };
  const text = String(body.text ?? "").trim();
  if (!text) return new NextResponse(null, { status: 204 });
  const speed = typeof body.speed === "number" && Number.isFinite(body.speed)
    ? Math.min(2, Math.max(0.5, body.speed))
    : 0.92;

  const requested = String(body.voice ?? "").trim();
  const piper = requested.startsWith("piper:") ? PIPER_FRENCH[requested.slice(6)] : undefined;
  const ttsModel = piper?.model ?? KOKORO_MODEL;
  const ttsVoice = piper?.voice ?? KOKORO_VOICE;

  const sttBase = (process.env.KELYOS_VOICE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const ttsBase = (process.env.KELYOS_TTS_URL ?? "http://127.0.0.1:8765").replace(/\/+$/, "");

  // 1. Speaches / Kokoro ou Piper FR
  try {
    const r = await fetch(`${sttBase}/v1/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: ttsModel, voice: ttsVoice, input: text.slice(0, 600), response_format: "wav", speed }),
      signal: AbortSignal.timeout(30000),
    });
    if (r.ok) {
      const buf = await r.arrayBuffer();
      if (buf.byteLength >= 100) {
        return new NextResponse(buf, { status: 200, headers: { "content-type": "audio/wav", "x-tts-engine": "speaches", "x-tts-model": ttsModel } });
      }
    }
  } catch { /* suite */ }

  // 2. Sidecar NeuTTS
  try {
    const r = await fetch(`${ttsBase}/speak`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text.slice(0, 600), voice: body.voice ?? null }),
      signal: AbortSignal.timeout(30000),
    });
    if (r.ok) {
      const buf = await r.arrayBuffer();
      if (buf.byteLength >= 100) {
        return new NextResponse(buf, { status: 200, headers: { "content-type": "audio/wav", "x-tts-engine": "sidecar" } });
      }
    }
  } catch { /* navigateur en dernier recours */ }

  return NextResponse.json({ ok: false, engine: "browser", message: "Services TTS locaux injoignables." }, { status: 503 });
}

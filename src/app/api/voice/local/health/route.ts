import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Sonde SERVEUR des services vocaux locaux (Speaches STT + sidecar TTS).
 *
 * Le navigateur ne peut pas interroger 127.0.0.1:8000/8765 directement (CORS) :
 * cette route le fait cote serveur et renvoie un etat unifie, meme origine.
 */
export async function GET(_req: NextRequest) {
  const sttBase = (process.env.KELYOS_VOICE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const ttsBase = (process.env.KELYOS_TTS_URL ?? "http://127.0.0.1:8765").replace(/\/+$/, "");

  let stt = false;
  try {
    const r = await fetch(`${sttBase}/health`, { method: "GET", signal: AbortSignal.timeout(3000) });
    stt = r.ok;
  } catch {
    stt = false;
  }

  let tts = false;
  let ttsModel: string | undefined;
  let ttsEngine: "speaches" | "sidecar" | "browser" = "browser";
  // 1. Speaches / Kokoro
  try {
    const r = await fetch(`${sttBase}/health`, { method: "GET", signal: AbortSignal.timeout(3000) });
    if (r.ok) { tts = true; ttsEngine = "speaches"; ttsModel = "speaches-ai/Kokoro-82M-v1.0-ONNX"; }
  } catch { /* suite */ }
  // 2. Sidecar NeuTTS legacy
  if (!tts) {
    try {
      const r = await fetch(`${ttsBase}/health`, { method: "GET", signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const body = (await r.json().catch(() => null)) as { model?: string } | null;
        tts = true; ttsEngine = "sidecar"; ttsModel = body?.model;
      }
    } catch { /* navigateur en dernier recours */ }
  }

  return NextResponse.json({ stt, tts, ttsEngine, ttsModel });
}

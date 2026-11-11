import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Proxy SERVEUR de la synthese TTS : tente Speaches/Kokoro (8000) puis le sidecar NeuTTS (8765).
 * Renvoie les octets audio (WAV) ou 503 si aucun backend ne repond.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string; speed?: number };
  const text = String(body.text ?? "").trim();
  if (!text) return new NextResponse(null, { status: 204 });
  const speed = typeof body.speed === "number" && Number.isFinite(body.speed)
    ? Math.min(2, Math.max(0.5, body.speed))
    : 0.92;

  const sttBase = (process.env.KELYOS_VOICE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const ttsBase = (process.env.KELYOS_TTS_URL ?? "http://127.0.0.1:8765").replace(/\/+$/, "");

  // 1. Speaches / Kokoro
  try {
    const r = await fetch(`${sttBase}/v1/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "speaches-ai/Kokoro-82M-v1.0-ONNX", voice: body.voice ?? "ff_siwis", input: text.slice(0, 600), response_format: "wav", speed }),
      signal: AbortSignal.timeout(30000),
    });
    if (r.ok) {
      const buf = await r.arrayBuffer();
      if (buf.byteLength >= 100) {
        return new NextResponse(buf, { status: 200, headers: { "content-type": "audio/wav", "x-tts-engine": "speaches" } });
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

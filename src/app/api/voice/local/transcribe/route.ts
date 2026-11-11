import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Proxy SERVEUR de la transcription STT (Speaches / faster-whisper).
 * Le navigateur envoie le blob audio en multipart ; on le relaie a 127.0.0.1:8000.
 */
export async function POST(req: NextRequest) {
  const base = (process.env.KELYOS_VOICE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const form = await req.formData();
  const file = form.get("file");
  const model = form.get("model") ?? "Systran/faster-whisper-medium";
  const language = form.get("language") ?? "fr";
  if (!file) return NextResponse.json({ error: "file manquant" }, { status: 400 });

  const fwd = new FormData();
  fwd.append("file", file);
  fwd.append("model", String(model));
  fwd.append("language", String(language));

  try {
    const r = await fetch(`${base}/v1/audio/transcriptions`, { method: "POST", body: fwd, signal: AbortSignal.timeout(60000) });
    if (!r.ok) return NextResponse.json({ error: `HTTP ${r.status}` }, { status: r.status });
    const body = await r.json().catch(() => null);
    return NextResponse.json(body ?? { text: "" });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 503 });
  }
}

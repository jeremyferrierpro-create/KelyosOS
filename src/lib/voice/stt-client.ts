/**
 * KelyOS — client STT Speaches (faster-whisper local).
 *
 * Vit dans `src/lib` : la garde egress interdit `fetch()` direct dans
 * `src/app/api` — les routes délèguent ici. Boucle locale `127.0.0.1`
 * uniquement, timeout borné, jamais de repli silencieux.
 */
import { KernelError } from "@/lib/kernel/errors";

const STT_BASE = () => (process.env.KELYOS_STT_URL ?? "http://127.0.0.1:8001").replace(/\/+$/, "");

/** Transcrit un WAV (PCM16 16 kHz mono) en texte français. */
export async function transcribeWav(wav: ArrayBuffer): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "utterance.wav");
  form.append("model", "Systran/faster-whisper-medium");
  form.append("language", "fr");
  form.append("response_format", "json");

  try {
    const r = await fetch(`${STT_BASE()}/v1/audio/transcriptions`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw KernelError.unavailable(`STT HTTP ${r.status}`);
    const body = (await r.json().catch(() => null)) as { text?: string } | null;
    return (body?.text ?? "").trim();
  } catch (e) {
    if (e instanceof KernelError) throw e;
    throw KernelError.unavailable("STT injoignable");
  }
}

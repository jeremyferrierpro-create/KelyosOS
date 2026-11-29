/**
 * KelyOS — client STT local.
 *
 * Vit dans `src/lib` : la garde egress interdit `fetch()` direct dans
 * `src/app/api` — les routes délèguent ici. Backend par défaut :
 * **VoiceStudio** (`/v1/audio/transcriptions`, protocole OpenAI
 * `openai.audio.transcriptions`, faster-whisper large-v3-turbo — spec 067).
 * Boucle locale `127.0.0.1` uniquement, timeout borné, jamais de repli
 * silencieux : une panne STT est une erreur nommée.
 *
 * Overrides : `KELYOS_STT_URL` (ex. Speaches `:8001` historique) et
 * `KELYOS_STT_MODEL` — tous deux loopback-only, fail-closed.
 */
import { KernelError } from "@/lib/kernel/errors";
import { voicestudioBaseUrl, VOICESTUDIO_DEFAULT_URL, VoiceStudioError } from "./voicestudio";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Base STT validée — `KELYOS_STT_URL` prioritaire, sinon VoiceStudio. */
function sttBaseUrl(): string {
  const raw = (process.env.KELYOS_STT_URL ?? "").trim();
  if (!raw) {
    try {
      return voicestudioBaseUrl();
    } catch (e) {
      if (e instanceof VoiceStudioError && e.kind === "bad-config") {
        throw KernelError.unavailable(`STT : ${e.message}`);
      }
      throw e;
    }
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw KernelError.unavailable(`KELYOS_STT_URL invalide : ${raw}`);
  }
  if (u.protocol !== "http:" || !LOOPBACK_HOSTS.has(u.hostname) || u.username || u.password) {
    throw KernelError.unavailable("KELYOS_STT_URL doit être loopback http sans credentials.");
  }
  return u.origin;
}

/** Transcrit un WAV (PCM16 16 kHz mono) en texte français. */
export async function transcribeWav(wav: ArrayBuffer): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "utterance.wav");
  form.append("model", process.env.KELYOS_STT_MODEL ?? "whisper-1");
  form.append("language", "fr");
  form.append("response_format", "json");

  try {
    const r = await fetch(`${sttBaseUrl()}/v1/audio/transcriptions`, {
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

/**
 * KelyOS — client du sidecar TTS (scripts/tts-agent, Piper FR local).
 *
 * Une seule URL canonique : KELYOS_TTS_URL (défaut http://127.0.0.1:3781).
 * Le sidecar est loopback-only et ne fait aucune décision d'autorisation —
 * la gouvernance vit dans les routes /api/voice/* qui l'appellent.
 */

export const TTS_SIDECAR_URL = (process.env.KELYOS_TTS_URL ?? "http://127.0.0.1:3781").replace(/\/$/, "");

export interface TtsHealth {
  ok: boolean;
  voices: string[];
}

/** Santé du sidecar : 2xx + JSON attendu, sinon indisponible honnête. */
export async function probeTtsSidecar(timeoutMs = 2500): Promise<TtsHealth | null> {
  try {
    const res = await fetch(`${TTS_SIDECAR_URL}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: boolean; voices?: unknown };
    if (body.ok !== true || !Array.isArray(body.voices)) return null;
    return { ok: true, voices: body.voices.filter((v): v is string => typeof v === "string") };
  } catch {
    return null;
  }
}

export interface TtsSynthesizeResult {
  ok: boolean;
  /** Corps WAV binaire quand ok. */
  wav?: ArrayBuffer;
  /** Code HTTP du sidecar ou "unreachable". */
  status?: number | "unreachable";
}

/** POST /synthesize — voix et texte DÉJÀ validés par l'appelant. */
export async function ttsSynthesize(voice: string, text: string): Promise<TtsSynthesizeResult> {
  let res: Response;
  try {
    res = await fetch(`${TTS_SIDECAR_URL}/synthesize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ voice, text }),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: "unreachable" };
  }
  if (!res.ok) return { ok: false, status: res.status };
  const wav = await res.arrayBuffer();
  return { ok: true, wav, status: res.status };
}

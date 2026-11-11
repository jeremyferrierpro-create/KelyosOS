/**
 * STT local Kelyos — Speaches (faster-whisper) sur 127.0.0.1:8000.
 *
 * La reconnaissance Web Speech dépend du service du navigateur (sinon : silence
 * ou « indisponible »). Ici, le micro est capturé par `getUserMedia`, découpé
 * par une VAD d'énergie côté client, puis transcrit par le serveur local
 * `/v1/audio/transcriptions` (API OpenAI-compatible, boucle uniquement).
 *
 * Contrat identique à `listen()` de `../voice` : mêmes callbacks, même
 * `Listener`, mêmes `RecognitionFailure` — l'orbe ne distingue pas le moteur,
 * il lit les motifs. Aucun audio ni transcription n'est persisté : le blob
 * vit le temps d'une requête POST.
 */
import {
  recognitionFailure,
  type Listener,
  type ListenOptions,
} from "../voice";

export const STT_MODEL = "Systran/faster-whisper-medium";
const STT_LANGUAGE = "fr";

/** URL du service vocal local (STT + TTS) : surchargeable, bouclage uniquement. */
export function voiceServiceUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_KELYOS_VOICE_URL ?? "http://127.0.0.1:8000").trim();
  return raw.replace(/\/+$/, "");
}

export function loopbackOnly(base: string): boolean {
  return /^http:\/\/((127\.0\.0\.1)|(localhost)|(\[::1\]))(:\d+)?$/.test(base);
}

let probePromise: Promise<boolean> | null = null;

/**
 * Vrai si le micro navigateur ET le service local répondent. La sonde `/health`
 * est mémoïsée : l'orbe la demande à chaque rendu, le serveur n'a pas à répondre
 * à chaque fois. Un service mort une fois ne doit pas condamner la session.
 */
export function localSttSupported(): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === "undefined"
  ) {
    return Promise.resolve(false);
  }
  probePromise ??= fetch("/api/voice/local/health", { method: "GET" })
    .then(async (r) => {
      if (!r.ok) { probePromise = null; return false; }
      const body = (await r.json().catch(() => ({}))) as { stt?: boolean };
      return Boolean(body.stt);
    })
    .catch(() => {
      probePromise = null; // réessaie au prochain appel : le service peut revenir
      return false;
    });
  return probePromise;
}

/* ── VAD d'énergie : le client décide QUAND parler, le serveur QUOI transcrire ── */

const SILENCE_MS = 800; // pause qui clôt la prise de parole
const MAX_MS = 20_000; // borne dure : une prise de parole ne dure pas plus
const NO_VOICE_MS = 4_000; // aucun son du tout → on rend la main plus vite
const SPEECH_RMS = 0.008; // RMS normalisé [-1,1] au-delà duquel c'est de la voix

interface VadFrame {
  hasVoice: boolean;
  speechMs: number;
}

function measureRms(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) {
    const v = (data[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / data.length);
}

async function transcribe(blob: Blob): Promise<string> {
  const form = new FormData();
  form.append("file", blob, "kelyos-voice.webm");
  form.append("model", STT_MODEL);
  form.append("language", STT_LANGUAGE);
  const res = await fetch(`/api/voice/local/transcribe`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json().catch(() => null)) as { text?: string } | null;
  return (body?.text ?? "").trim();
}

/**
 * Écoute locale : enregistre jusqu'au silence (VAD), transcrit, rend le texte
 * en UN résultat final — le lot est la véracité, pas le flux. `stop()` coupe
 * tout sans produire de résultat.
 */
export async function listenLocal(opts: ListenOptions): Promise<Listener | null> {
  // Le service vocal est desormais joint via le proxy same-origin /api/voice/local/*
  // (pas de verification de bouclage cote client : le serveur la fait).

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    const code =
      name === "NotAllowedError" || name === "SecurityError"
        ? "not-allowed"
        : name === "NotFoundError" || name === "OverconstrainedError"
          ? "audio-capture"
          : "start-failed";
    opts.onError?.(recognitionFailure(code, name || undefined));
    return null;
  }

  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) =>
    MediaRecorder.isTypeSupported(m),
  );
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  // VAD : AudioContext + AnalyserNode, une image par requestAnimationFrame.
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const audioCtx = AudioCtor ? new AudioCtor() : null;
  const analyser = audioCtx
    ? (() => {
        const src = audioCtx.createMediaStreamSource(stream);
        const an = audioCtx.createAnalyser();
        an.fftSize = 512;
        src.connect(an);
        return an;
      })()
    : null;
  const vadData = analyser ? new Uint8Array(analyser.fftSize) : null;

  let settled = false;
  let rafId = 0;
  let startedAt = 0;
  let lastVoiceAt = 0;
  let heardVoice = false;

  const cleanup = () => {
    cancelAnimationFrame(rafId);
    for (const t of stream.getTracks()) t.stop();
    void audioCtx?.close().catch(() => undefined);
  };

  const finish = async (blob: Blob | null) => {
    if (settled) return;
    settled = true;
    cleanup();
    try {
      recorder.stop();
    } catch {
      /* déjà arrêté */
    }
    if (!blob || blob.size < 200) {
      opts.onError?.(recognitionFailure("no-speech"));
      opts.onEnd?.();
      return;
    }
    try {
      const text = await transcribe(blob);
      if (text) {
        opts.onResult(text, true);
        opts.onEnd?.();
      } else {
        opts.onError?.(recognitionFailure("no-speech"));
        opts.onEnd?.();
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      opts.onError?.(recognitionFailure("network", detail));
      opts.onEnd?.();
    }
  };

  recorder.onstop = () => {
    const type = recorder.mimeType || mime || "audio/webm";
    void finish(new Blob(chunks, { type }));
  };

  const tick = () => {
    if (settled) return;
    const now = performance.now();
    if (analyser && vadData) {
      analyser.getByteTimeDomainData(vadData);
      if (measureRms(vadData) > SPEECH_RMS) {
        heardVoice = true;
        lastVoiceAt = now;
      }
    }
    const silentFor = heardVoice ? now - lastVoiceAt : now - startedAt;
    const giveUp = heardVoice ? silentFor > SILENCE_MS : now - startedAt > NO_VOICE_MS;
    if (giveUp || now - startedAt > MAX_MS) {
      try {
        recorder.stop(); // onstop → finish(blob)
      } catch {
        void finish(null);
      }
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  startedAt = performance.now();
  try {
    recorder.start(250);
  } catch (err) {
    cleanup();
    opts.onError?.(
      recognitionFailure("start-failed", err instanceof Error ? err.message : String(err)),
    );
    return null;
  }
  rafId = requestAnimationFrame(tick);

  return {
    stop: () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        recorder.stop();
      } catch {
        /* déjà arrêté */
      }
    },
  };
}

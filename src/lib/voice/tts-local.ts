/**
 * Voix Kelyos — client TTS local (050/051).
 *
 * Parle au sidecar TTS (`KELYOS_TTS_URL`, bouclage uniquement) ou, à défaut,
 * à la synthèse du navigateur. Le sidecar rend un WAV : il est joué via
 * `AudioContext`, jamais injecté en HTML. Aucun texte ni audio n'est persisté.
 */

import { voiceServiceUrl, loopbackOnly } from "./stt-local";

/** URL du sidecar TTS : surchargeable, bouclage uniquement. */
export function ttsUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_KELYOS_TTS_URL ?? "http://127.0.0.1:8765").trim();
  return raw.replace(/\/+$/, "");
}

/** Modèle et voix TTS locaux (Speaches / Kokoro-82M, voix française ff_siwis). */
export const TTS_MODEL = "speaches-ai/Kokoro-82M-v1.0-ONNX";
export const TTS_VOICE = "ff_siwis";

/**
 * Préréglages de voix FR fermés (specs/057) — le proxy `/api/voice/local/speak`
 * connaît exactement ces formes `piper:<nom>` ; toute autre valeur retombe sur
 * Kokoro `ff_siwis`. La sélection vit dans `localStorage` (préférence locale,
 * jamais envoyée à un serveur).
 */
export interface TtsVoicePreset {
  id: string;
  label: string;
  /** Valeur envoyée au proxy : `ff_siwis` (Kokoro) ou `piper:<nom>` (Piper FR). */
  voice: string;
}

export const TTS_VOICE_PRESETS: readonly TtsVoicePreset[] = [
  { id: "kokoro", label: "Kokoro — ff_siwis (défaut)", voice: "ff_siwis" },
  { id: "piper-siwis", label: "Piper — siwis (féminin)", voice: "piper:siwis" },
  { id: "piper-tom", label: "Piper — tom (masculin)", voice: "piper:tom" },
  { id: "piper-mls", label: "Piper — mls (masculin)", voice: "piper:mls" },
  { id: "piper-upmc", label: "Piper — upmc (masculin)", voice: "piper:upmc" },
  { id: "piper-gilles", label: "Piper — gilles (masculin, léger)", voice: "piper:gilles" },
];

const VOICE_STORAGE_KEY = "kelyos.tts.voice";

/** Réglage courant — preset inconnu ou absent → Kokoro par défaut. */
export function currentTtsVoice(): string {
  if (typeof window === "undefined") return TTS_VOICE;
  try {
    const id = window.localStorage.getItem(VOICE_STORAGE_KEY) ?? "";
    return TTS_VOICE_PRESETS.find((p) => p.id === id)?.voice ?? TTS_VOICE;
  } catch {
    return TTS_VOICE;
  }
}

/** Réglage courant sous forme de preset (pour l'UI). */
export function currentTtsVoicePreset(): TtsVoicePreset {
  if (typeof window === "undefined") return TTS_VOICE_PRESETS[0];
  try {
    const id = window.localStorage.getItem(VOICE_STORAGE_KEY) ?? "";
    return TTS_VOICE_PRESETS.find((p) => p.id === id) ?? TTS_VOICE_PRESETS[0];
  } catch {
    return TTS_VOICE_PRESETS[0];
  }
}

/** Persiste le preset choisi — id inconnu ignoré, jamais de valeur libre. */
export function setTtsVoice(presetId: string): void {
  if (typeof window === "undefined") return;
  if (!TTS_VOICE_PRESETS.some((p) => p.id === presetId)) return;
  try {
    window.localStorage.setItem(VOICE_STORAGE_KEY, presetId);
  } catch {
    /* stockage indisponible : le choix vaut pour la session via opts.voice */
  }
}

export interface TtsSpeakOptions {
  /** Voix nommée côté moteur (défaut : voix française Kokoro). */
  voice?: string;
  /** Débit de lecture (Kokoro `speed`, défaut 0,95 — moins agressif). */
  speed?: number;
  /** Lecture seule du statut : ne joue rien, rend la disponibilité. */
  probeOnly?: boolean;
}

export interface TtsStatus {
  ok: boolean;
  /** `speaches` = Kokoro local, `sidecar` = NeuTTS, `browser` = repli navigateur. */
  engine: "speaches" | "sidecar" | "browser";
  model?: string;
  message?: string;
}

let audioCtx: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;

function browserAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function stopLocalAudio(): void {
  try {
    currentSource?.stop();
  } catch {
    /* déjà arrêté */
  }
  currentSource = null;
}

/**
 * Speaches rend un WAV « streaming » : les champs RIFF `size` et `data size`
 * valent `0xFFFFFFFF` (durée inconnue à l'en-tête). Certains décodeurs
 * (`decodeAudioData`) refusent ce format — on réécrit les deux tailles
 * réelles avant lecture. WAV bien formé : retourné tel quel.
 */
export function fixWavHeader(bytes: ArrayBuffer): ArrayBuffer {
  const view = new DataView(bytes);
  if (bytes.byteLength < 44) return bytes;
  const tag = (o: number) => String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return bytes;
  let dataPos = -1;
  for (let o = 12; o + 8 <= bytes.byteLength;) {
    const size = view.getUint32(o + 4, true);
    if (tag(o) === "data") { dataPos = o; break; }
    o += 8 + size + (size % 2);
  }
  if (dataPos < 0) return bytes;
  const riffBad = view.getUint32(4, true) === 0xffffffff;
  const dataBad = view.getUint32(dataPos + 4, true) === 0xffffffff;
  if (!riffBad && !dataBad) return bytes;
  const out = bytes.slice(0);
  const dv = new DataView(out);
  if (riffBad) dv.setUint32(4, out.byteLength - 8, true);
  if (dataBad) dv.setUint32(dataPos + 4, out.byteLength - dataPos - 8, true);
  return out;
}

async function playWav(bytes: ArrayBuffer): Promise<void> {
  if (typeof window === "undefined") return;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) throw new Error("AudioContext indisponible.");
  audioCtx = audioCtx ?? new AC();
  if (audioCtx.state === "suspended") await audioCtx.resume();
  const buf = await audioCtx.decodeAudioData(fixWavHeader(bytes.slice(0)));
  stopLocalAudio();
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.connect(audioCtx.destination);
  currentSource = src;
  await new Promise<void>((resolve, reject) => {
    src.onended = () => resolve();
    try {
      src.start();
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
  currentSource = null;
}

/**
 * Joue `text` via le sidecar local, avec repli navigateur assumé.
 * - texte vide → résolu aussitôt, rien ne joue ;
 * - sidecar KO → repli synthèse navigateur (même texte, moteur déclaré `browser`) ;
 * - `probeOnly` → rend la disponibilité sans jouer.
 */
export async function speakLocal(text: string, opts: TtsSpeakOptions = {}): Promise<TtsStatus> {
  const plain = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!plain) return { ok: true, engine: "speaches", message: "Rien à lire." };
  // Le bouclage est verifie cote serveur par le proxy same-origin.
  if (opts.probeOnly) {
    try {
      const res = await fetch("/api/voice/local/health", { method: "GET" });
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { tts?: boolean; ttsEngine?: string; ttsModel?: string } | null;
        if (body?.tts) {
          return { ok: true, engine: (body.ttsEngine === "speaches" ? "speaches" : "sidecar") as "speaches" | "sidecar", model: body.ttsModel ?? TTS_MODEL };
        }
      }
    } catch {
      /* suite : navigateur */
    }
    return { ok: false, engine: "browser", message: "Services TTS locaux injoignables." };
  }
  // 1. Speaches / Kokoro-82M via proxy same-origin — voix française, Apache-2.0.
  {
    try {
      const res = await fetch("/api/voice/local/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: plain, voice: opts.voice ?? currentTtsVoice(), speed: opts.speed }),
      });
      if (res.ok) {
        const engine = (res.headers.get("x-tts-engine") === "speaches" ? "speaches" : "sidecar") as "speaches" | "sidecar";
        const bytes = await res.arrayBuffer();
        if (bytes.byteLength >= 100) {
          await playWav(bytes);
          return { ok: true, engine, model: engine === "speaches" ? TTS_MODEL : undefined };
        }
      }
    } catch {
      /* suite : sidecar legacy */
    }
  }
  // 2. Sidecar NeuTTS legacy (8765) — toujours déployé, repli local.
  // (sidecar legacy fusionne dans le proxy same-origin ci-dessus)
  // 3. Repli assumé : la voix du navigateur lit le même texte, moteur déclaré.
  if (!browserAvailable()) {
    return { ok: false, engine: "browser", message: "Ni service local ni synthèse navigateur disponibles." };
  }
  const { speak } = await import("@/lib/voice");
  await new Promise<void>((resolve) => {
    speak(plain, { onEnd: () => resolve(), onError: () => resolve() });
  });
  return { ok: true, engine: "browser", message: "Services locaux injoignables : voix du navigateur." };
}

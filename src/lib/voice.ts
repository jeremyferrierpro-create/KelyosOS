/**
 * Feature 024 (P059) — enveloppe navigateur de la voix (Web Speech API).
 *
 * Ce fichier ne DÉCIDE rien : il rapporte. Ce qu'il a changé, et pourquoi (spec 024, D5/D7) :
 *   - la reconnaissance est en `fr-FR` (elle l'était en `en-US` codé en dur : un opérateur
 *     français dictait dans un moteur qui écoutait en anglais) ;
 *   - les voix préférées sont FRANÇAISES, et quand aucune ne l'est, l'appelant peut le DIRE
 *     (`describeSpeechVoice` → `french: false`) au lieu de faire passer une voix en-US pour du
 *     français ;
 *   - une troncature de synthèse est ANNONCÉE (`onTruncate`) au lieu d'être silencieuse ;
 *   - une synthèse qui échoue emprunte un chemin DISTINCT (`onError`) : avant, `onerror` appelait
 *     le même rappel que `onend`, donc un échec était indistinguable d'une lecture réussie ;
 *   - les erreurs de reconnaissance sont TRADUITES en français avec un code et un caractère
 *     fatal explicite : avant, `onError` ramenait l'orbe à l'état neutre sans un mot.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

/** Langue de reconnaissance ET de synthèse : constante exportée, jamais semée dans le fichier. */
export const VOICE_LANGUAGE = "fr-FR";

/** Borne de synthèse : au-delà, l'énoncé est tronqué ET la troncature est annoncée. */
export const VOICE_MAX_SPEECH_CHARS = 600;

function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " code block ")
    .replace(/[*_`#>•]/g, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export const speechSupported = (): boolean =>
  typeof window !== "undefined" && "speechSynthesis" in window;

export const recognitionSupported = (): boolean =>
  typeof window !== "undefined" &&
  ("webkitSpeechRecognition" in window || "SpeechRecognition" in window);

/* ────────────────────────────── Synthèse ────────────────────────────── */

export interface SpeechVoiceReport {
  name: string;
  lang: string;
  french: boolean;
}

export interface SpeechFailure {
  code: "unsupported" | "synthesis";
  message: string;
}

export interface SpeechTruncation {
  spoken: number;
  total: number;
}

export interface SpeechHandlers {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (failure: SpeechFailure) => void;
  onTruncate?: (info: SpeechTruncation) => void;
}

/** Voix françaises usuelles (Windows, macOS, Chrome), dans l'ordre de préférence. */
const PREFERRED_VOICE_NAMES = [
  "Microsoft Denise",
  "Microsoft Hortense",
  "Microsoft Paul",
  "Amelie",
  "Amélie",
  "Audrey",
  "Thomas",
  "Google français",
  "Google French",
  "Chantal",
  "Daniel",
];

let preferredVoice: SpeechSynthesisVoice | null = null;

function chooseVoice(): SpeechSynthesisVoice | null {
  if (!speechSupported()) return null;
  if (preferredVoice) return preferredVoice;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  for (const name of PREFERRED_VOICE_NAMES) {
    const match = voices.find((v) => v.name.includes(name));
    if (match) return (preferredVoice = match);
  }
  const french = voices.find((v) => v.lang.toLowerCase().startsWith("fr"));
  // Repli assumé : une voix non française est utilisable, mais elle est DÉCLARÉE (jamais tue).
  return (preferredVoice = french ?? voices[0]);
}

/** Le navigateur recharge sa liste de voix (`onvoiceschanged`) : le cache doit suivre. */
export function resetVoiceCache(): void {
  preferredVoice = null;
}

/** Ce que la synthèse utilise RÉELLEMENT — l'écran doit pouvoir le dire (`french: false`). */
export function describeSpeechVoice(): SpeechVoiceReport | null {
  const voice = chooseVoice();
  if (!voice) return null;
  return { name: voice.name, lang: voice.lang, french: voice.lang.toLowerCase().startsWith("fr") };
}

/** Jeton d'énoncé : une annulation incrémente le jeton, donc ses rappels sont ignorés. */
let speechToken = 0;

export function speak(text: string, handlers: SpeechHandlers = {}): void {
  const plain = stripMarkdown(typeof text === "string" ? text : "");
  if (!plain) {
    handlers.onEnd?.();
    return;
  }
  if (!speechSupported()) {
    handlers.onError?.({
      code: "unsupported",
      message: "La synthèse vocale n'est pas disponible dans ce navigateur.",
    });
    return;
  }

  window.speechSynthesis.cancel();
  speechToken += 1;
  const token = speechToken;

  const total = plain.length;
  const truncated = total > VOICE_MAX_SPEECH_CHARS;
  const uttered = truncated ? plain.slice(0, VOICE_MAX_SPEECH_CHARS) : plain;

  const utterance = new SpeechSynthesisUtterance(uttered);
  utterance.lang = VOICE_LANGUAGE;
  const voice = chooseVoice();
  if (voice) utterance.voice = voice;
  utterance.rate = 1.02;
  utterance.pitch = 1.0;

  utterance.onstart = () => {
    if (token === speechToken) handlers.onStart?.();
  };
  utterance.onend = () => {
    // Une annulation (fermeture, nouvelle réponse) n'est PAS une lecture terminée.
    if (token === speechToken) handlers.onEnd?.();
  };
  utterance.onerror = (event) => {
    if (token !== speechToken) return;
    const reason = (event as unknown as { error?: string })?.error;
    handlers.onError?.({
      code: "synthesis",
      message:
        reason === "interrupted" || reason === "canceled"
          ? "La lecture a été interrompue."
          : "La synthèse vocale a échoué : le texte reste affiché à l'écran.",
    });
  };

  if (truncated) handlers.onTruncate?.({ spoken: uttered.length, total });
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  speechToken += 1;
  if (speechSupported()) window.speechSynthesis.cancel();
}

/* ────────────────────── Étiquetage du moteur (FR-020) ────────────────────── */

/**
 * Une réponse SIMULÉE doit être dite comme telle, à l'oral comme à l'écran.
 * Le fait vient du store (`ChatMessage.engine`, décidé à la source) : aucune
 * heuristique n'est ajoutée ici — on ne fait que nommer ce qui est déjà vrai.
 */
export const SIMULATION_LABEL = "réponse simulée — aucun modèle réel n'a répondu";

export function withEngineLabel(text: string, engine?: "sim" | "real" | "local"): string {
  if (engine !== "sim") return text;
  return `${text}\n\n(${SIMULATION_LABEL})`;
}

/* ─────────────────────────── Reconnaissance ─────────────────────────── */

export type RecognitionErrorCode =
  | "unsupported"
  | "not-allowed"
  | "no-speech"
  | "audio-capture"
  | "network"
  | "language-not-supported"
  | "aborted"
  | "start-failed"
  | "timeout"
  | "unknown";

export interface RecognitionFailure {
  code: RecognitionErrorCode;
  message: string;
  /** Une erreur fatale ne doit PAS relancer l'écoute : réessayer en boucle ment sur l'état. */
  fatal: boolean;
}

export const RECOGNITION_MESSAGES: Record<RecognitionErrorCode, string> = {
  unsupported:
    "La reconnaissance vocale n'est pas disponible dans ce navigateur. Utilisez Chrome ou Edge, ou tapez la commande.",
  "not-allowed":
    "Le navigateur a refusé le micro. Cliquez sur l'icône 🔒 dans la barre d'adresse, autorisez 'Microphone', puis rechargez la page.",
  "no-speech": "Rien n'a été entendu. Parlez plus fort ou plus près du micro, ou tapez la commande.",
  "audio-capture":
    "Aucun microphone n'est détecté. Vérifiez que votre micro est branché et sélectionné dans les réglages système.",
  network:
    "La reconnaissance du navigateur n'a pas pu joindre son service. Vérifiez votre connexion Internet, ou tapez la commande.",
  "language-not-supported":
    "Ce navigateur ne reconnaît pas le français (fr-FR). Changez la langue du navigateur ou tapez la commande.",
  aborted: "Écoute arrêtée par l'utilisateur.",
  "start-failed": "Le microphone n'a pas pu démarrer. Vérifiez qu'aucune autre application n'utilise le micro.",
  timeout:
    "Aucun son détecté : le service de reconnaissance du navigateur ne répond pas. Tapez la commande ou réessayez en autorisant le micro.",
  unknown: "La reconnaissance s'est arrêtée sans raison connue. Réessayez ou tapez la commande.",
};

const FATAL_CODES: readonly RecognitionErrorCode[] = [
  "unsupported",
  "not-allowed",
  "audio-capture",
  "network",
  "language-not-supported",
  "start-failed",
  "timeout",
];

/** Traduit un code de la Web Speech API en motif français + caractère fatal. Pure. */
export function recognitionFailure(code?: string | null, detail?: string | null): RecognitionFailure {
  let mapped: RecognitionErrorCode;
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      mapped = "not-allowed";
      break;
    case "no-speech":
    case "audio-capture":
    case "network":
    case "language-not-supported":
    case "aborted":
    case "timeout":
      mapped = code;
      break;
    case "unsupported":
    case "start-failed":
      mapped = code;
      break;
    case undefined:
    case null:
    case "":
      mapped = "unknown";
      break;
    default:
      mapped = "unknown";
  }
  const suffix = detail?.trim() ? ` (${detail.trim()})` : "";
  return {
    code: mapped,
    message: `${RECOGNITION_MESSAGES[mapped]}${suffix}`,
    fatal: FATAL_CODES.includes(mapped),
  };
}

export interface Listener {
  stop: () => void;
}

export interface ListenOptions {
  onResult: (text: string, final: boolean) => void;
  onEnd?: () => void;
  onError?: (failure: RecognitionFailure) => void;
  /**
   * Inactivité max sans AUCun résultat (intermédiaire ou final) avant de déclarer
   * l'écoute morte. Le service de reconnaissance de certains navigateurs reste
   * muet indéfiniment (ni résultat, ni erreur, ni fin) : sans cette borne, l'orbe
   * afficherait « Écoute… » pour toujours. Défaut : 12 s.
   */
  timeoutMs?: number;
}

const LISTEN_TIMEOUT_MS = 12_000;

export function listen(opts: ListenOptions): Listener | null {
  if (!recognitionSupported()) {
    opts.onError?.(recognitionFailure("unsupported"));
    return null;
  }
  const Ctor =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const rec = new Ctor();
  rec.lang = VOICE_LANGUAGE;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  // Une seule issue MATÉRELINÉE par écoute : fin ou timeout. L'erreur est rapportée
  // mais ne clôt pas la session — le navigateur émet `end` après `error`, et c'est
  // `onEnd` qui laisse l'appelant décider (retry si non fatal, arrêt si fatal).
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const disarmTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const armTimer = () => {
    disarmTimer();
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        rec.stop();
      } catch {
        // stop() sur une session déjà morte lève : le timeout reste le verdict.
      }
      opts.onError?.(recognitionFailure("timeout"));
    }, opts.timeoutMs ?? LISTEN_TIMEOUT_MS);
  };
  const finish = (fn: () => void) => {
    if (settled) return;
    settled = true;
    disarmTimer();
    fn();
  };

  armTimer();
  rec.onresult = (event: any) => {
    armTimer(); // chaque morceau de parole recule l'échéance
    let interim = "";
    let final = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) final += t;
      else interim += t;
    }
    if (final) opts.onResult(final.trim(), true);
    else if (interim) opts.onResult(interim.trim(), false);
  };
  // Les deux issues sont DISTINCTES : une erreur ne doit jamais ressembler à une fin normale.
  rec.onerror = (e: any) => {
    disarmTimer(); // la session est morte : le timeout ne doit plus parler
    opts.onError?.(recognitionFailure(e?.error));
  };
  rec.onend = () => finish(() => opts.onEnd?.());

  try {
    rec.start();
  } catch (err) {
    // Avant : `catch {}` muet. Une session impossible est un FAIT à rendre, pas un silence.
    finish(() =>
      opts.onError?.(
        recognitionFailure("start-failed", err instanceof Error ? err.message : String(err)),
      ),
    );
    return null;
  }
  return {
    stop: () => {
      try {
        rec.stop();
      } catch {
        // Déjà arrêtée : `stop()` après `end` lève, il n'y a rien à rapporter.
      }
    },
  };
}

// Réchauffe la liste des voix (Chrome la charge de façon asynchrone).
if (speechSupported()) {
  window.speechSynthesis.onvoiceschanged = () => {
    resetVoiceCache();
    chooseVoice();
  };
}

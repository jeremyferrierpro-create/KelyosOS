"use client";

/**
 * KelyOS — console vocale full-duplex (spec 060, boucle US1).
 *
 * Comportement « secrétaire omniprésent » :
 *  - une fois la session ouverte, le micro reste ARMÉ en continu ;
 *  - Silero VAD (wasm, local) détecte le début et la fin de parole ainsi
 *    que les bruits parasites — pas de push-to-talk requis ;
 *  - fin de parole → commit + response.create → Kelyos répond en streaming ;
 *  - PENDANT que Kelyos parle, le VAD continue d'écouter : si tu reparles,
 *    `response.cancel` + coupure immédiate du flux audio (barge-in) puis
 *    ta nouvelle phrase est captée et envoyée — la conversation continue,
 *    le panneau ne bloque jamais les autres apps ;
 *  - push-to-talk reste disponible en repli manuel.
 *
 * Honnêteté : moteurs `unavailable` → message explicite, jamais de simulation.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { transition, type VoiceState } from "@/lib/voice/session-fsm";
import { SileroVad } from "@/lib/voice/vad";
import { useVoiceOrb, type OrbState } from "@/store/useVoiceOrb";
import { useVoiceControl } from "@/store/useVoiceControl";
import { useBriefing } from "@/store/useBriefing";
import { useOS } from "@/store/useOS";
import { useSession } from "@/lib/session/useSession";
import { resolveLocal } from "@/lib/voice/resolvers";
import { arm, consume, clear as clearExpected, type ExpectedContextStore } from "@/lib/voice/expected-context";
import { MemoryVoiceKv, kvForget, kvList, kvRemember } from "@/lib/voice/voice-kv";
import { buildVoiceInstructions } from "@/lib/voice/system-prompt";
import { decideToolCall, parseFunctionCallEvent } from "@/lib/voice/toolcall-bridge";
import { CLARIFICATION_MAX_QUESTIONS, clarificationSettled, nextClarificationStep, type ClarificationState } from "@/lib/voice/clarification";
import { voiceToolDefinitions, VOICE_CATALOGUE } from "@/lib/voice/catalog-voice";

const EMPTY_SCOPES: readonly string[] = [];
import { APP_MAP, type AppId } from "@/lib/apps";
import { appAction } from "@/lib/apps/actions";
import { executeVoiceRead, executeVoiceWrite } from "@/lib/voice/app-actions";
import { drainSentences } from "@/lib/voice/sentences";
import { SpeechBudget, SPEECH_BUDGET_CONVERSATION, SPEECH_BUDGET_SYSTEM } from "@/lib/voice/speech-budget";
import { classifyIntent } from "@/lib/voice/intent-router";
import { oralizeForSpeech, needsOralizeLlm, buildOralizePrompt } from "@/lib/voice/speech-text";
import { detectMultiStep, splitVoiceSteps } from "@/lib/voice/meta-plan";
import { evaluateProactivity, PROACTIVE_LIMITS } from "@/lib/voice/proactivity";
import { parseAmbiguityError, resolveAmbiguity } from "@/lib/voice/ambiguity";
import { describeAppActions } from "@/lib/voice/catalog-audit";
import { extractObservation, OBSERVE_THRESHOLD } from "@/lib/voice/observation";

const DEFAULT_VOICE_ID = "kelyos";
const VOICE_STORAGE_KEY = "kelyos.voice.voice";

/** Voix choisie dans Paramètres → Voix — relue à chaque prise de parole. */
function currentVoiceId(): string {
  try {
    return window.localStorage.getItem(VOICE_STORAGE_KEY) || DEFAULT_VOICE_ID;
  } catch {
    return DEFAULT_VOICE_ID;
  }
}

// Seuils VAD — Silero rend une proba de parole par trame de 32 ms.
const START_PROB = 0.5;          // détection de début de parole
const START_FRAMES = 6;          // ~192 ms de parole confirmée — filtre clics/bruits courts
const END_PROB = 0.35;           // sous ce seuil = silence
const END_HANGOVER_MS = 800;     // silence prolongé = fin de tour
const BARGE_PROB = 0.6;          // seuil plus haut pendant que Kelyos parle
const BARGE_FRAMES = 4;          // ~128 ms — évite le faux déclenchement écho
const PREROLL_CHUNKS = 3;        // ~300 ms d'audio d'avance (attaque de la parole)

type EngineState = "connected" | "unavailable" | "declared" | "auth-required";
interface StatusPayload {
  ok: boolean;
  voice: {
    llamaServer: { state: EngineState; detail: string };
    ollama: { state: EngineState; detail: string };
    bridge?: { state: EngineState; detail: string };
    stt?: { state: EngineState; detail: string };
    tts?: { state: EngineState; detail: string };
    osAgent?: { state: EngineState; detail: string };
    degraded?: string[];
    ready: boolean;
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** PCM16 16 kHz mono → blob WAV (en-tête 44 octets) pour /api/voice/transcribe. */
function pcmToWav(pcm: Int16Array): Blob {
  const n = pcm.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE");
  w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, pcm[i], true);
  return new Blob([buf], { type: "audio/wav" });
}

/**
 * Moteur vocal headless + orbe de présence (spec 060).
 *
 * Monté UNE fois dans MenuBar, sans panneau : le panneau a été retiré —
 * le contrôle vit dans Paramètres → Voix / Orbe via `useVoiceControl`.
 * Ce composant ne rend que l'orbe discrète en bas à droite ; tout le reste
 * (session, micro, VAD, transcript) est exposé par le store de contrôle.
 */
export default function VoicePanel() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [fsm, setFsm] = useState<VoiceState>("idle");
  const [vadReady, setVadReady] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [heard, setHeard] = useState(""); // dernière transcription utilisateur (scène)
  // Tour courant affiché sous l'orbe : question (ambre) → réponse (clair) →
  // disparition. `transcript` reste l'historique complet (audit + notes #09).
  const [turnHeard, setTurnHeard] = useState("");
  const [turnReply, setTurnReply] = useState("");
  const [pendingLabel, setPendingLabel] = useState<string | null>(null); // proposition #09 affichée
  const [error, setError] = useState<string | null>(null);
  const [ptt, setPtt] = useState(false); // repli manuel
  const [muted, setMuted] = useState(false); // micro coupé, session armée
  const [continuous, setContinuous] = useState(true); // écoute VAD permanente
  const mutedRef = useRef(false);
  const continuousRef = useRef(true);

  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTime = useRef(0);
  const playingSources = useRef<Set<AudioBufferSourceNode>>(new Set());
  const micStreamRef = useRef<MediaStream | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const vadRef = useRef<SileroVad | null>(null);
  const fsmRef = useRef<VoiceState>("idle");
  const startingRef = useRef(false);
  const sessionConfiguredRef = useRef(false); // session.update déjà envoyé
  const briefRequestedRef = useRef(false); // POST /api/voice/brief tenté une fois
  const clarifRef = useRef<ClarificationState | null>(null); // clarification bornée ≤5 (T023, éphémère)
  // specs/072 FR-005 — clarification d'Ambiguïté (paramètre multi-candidats,
  // ex. projet « coab » → coab/coab2) : volatile, 60 s, jamais d'exécution
  // sur le mauvais candidat.
  const pendingAmbigRef = useRef<{
    intentId: string;
    params: Record<string, string>;
    candidates: string[];
    slot: string;
    expiresAt: number;
    attempts: number;
  } | null>(null);
  // FR-014 : corrections observées comptées par session — proposition #09
  // au seuil, jamais d'apprentissage silencieux.
  const observationsRef = useRef<Map<string, { n: number; proposed: boolean }>>(new Map());
  const turnStartRef = useRef<number | null>(null); // début du tour utilisateur courant (latence T024)
  const heardRef = useRef(""); // miroir de `heard` — lisible dans les callbacks WS (audit T024)
  const turnReplyRef = useRef(""); // miroir de `turnReply` — log console du tour
  const externalTurnRef = useRef(false); // specs/068 : l'échange a mobilisé une source externe → faits untrusted
  const auditSeqRef = useRef(0); // n° de tour dans la session (corrélation audit)

  // Machine à états VAD côté client.
  const vadSpeech = useRef({ active: false, hotFrames: 0, coldFrames: 0, silentMs: 0 });
  const preroll = useRef<Uint8Array[]>([]);
  const vadNoReadyDbg = useRef(false);
  const vadLiveDbg = useRef(false);
  const audioStats = useRef({ chunks: 0, maxRms: 0, maxProb: 0 });
  const vadBusy = useRef(false); // sérialise pushAsync (modèle stateful)
  const audioSentRef = useRef(false); // au moins un append est parti ce tour
  const pttRef = useRef(false); // ref miroir — lisible dans processMicChunk
  const utterPcmRef = useRef<Int16Array[]>([]); // PCM de l'utterance courante → STT

  // Phase 2 — modules préparés (audit Jarvis) :
  const memoryKvRef = useRef<MemoryVoiceKv | null>(null);
  if (!memoryKvRef.current) memoryKvRef.current = new MemoryVoiceKv();
  const expectedCtxRef = useRef<ExpectedContextStore>({ current: null });
  const principalLabel = useSession((s) => s.state?.principal?.label ?? null);
  // `?? EMPTY` et non `?? []` : une nouvelle référence à chaque snapshot
  // ferait boucler le store zustand (getSnapshot non mémoïsé).
  const voiceScopes = useSession((s) => s.state?.scopes ?? EMPTY_SCOPES);

  /** Proposition #09 en attente de consentement vocal (T021). */
  const pendingProposalRef = useRef<{
    missionId: string;
    approvalId: string;
    intent: string;
    summary: string;
    params: Record<string, string>;
    expiresAt: string;
    requiresReinforced?: boolean;
  } | null>(null);

  /** T032 — confirmation renforcée : premier « oui » arme, second exécute. */
  const reinforcedArmedRef = useRef(false);

  // Pipeline TTS (voix FR dédiée — la voix native LFM3 a un accent
  // incorrect) : le modèle répond en TEXTE, chaque phrase est synthétisée
  // par /api/voice/speak (Piper) et jouée en continu. `speechEndRef` retient
  // la transition FSM « response-end » jusqu'à ce que la file soit vide —
  // sinon la FSM repasserait en écoute pendant que Kelyos parle encore.
  const ttsQueueRef = useRef<string[]>([]);
  const ttsPumpRef = useRef(false);
  const respTextRef = useRef("");      // texte accumulé de la réponse en cours
  const speechEndRef = useRef(false);  // response.done reçu → fin au drain
  const ttsEpochRef = useRef(0);       // invalide les fetch TTS en vol au barge-in
  const speechBudgetRef = useRef(new SpeechBudget(SPEECH_BUDGET_CONVERSATION)); // B3 : ~4 phrases/réponse
  const ttsWarnedRef = useRef(false);  // une seule bannière « TTS indisponible »
  const sttWarnedRef = useRef(false);  // une seule bannière « STT indisponible » (specs/071 T018)
  const metaDepthRef = useRef(0);      // garde anti-récursion du plan vocal (T009)
  const activeRespRef = useRef<string | null>(null); // response_id upstream en cours
  const contextRecoveryAtRef = useRef(0); // cooldown recyclage session (contexte plein)
  const restartSessionRef = useRef<() => void>(() => {}); // B4 : recyclage contexte

  const applyEvent = useCallback((ev: Parameters<typeof transition>[1]) => {
    const r = transition(fsmRef.current, ev);
    if (r.accepted) {
      fsmRef.current = r.state;
      setFsm(r.state);
      // Pont vers l'orbe 3D de fond de bureau.
      const orb: OrbState =
        r.state === "speaking" ? "speaking"
        : r.state === "thinking" || r.state === "waiting-approval" ? "thinking"
        : r.state === "listening" || r.state === "interrupted" ? "listening"
        : "idle";
      useVoiceOrb.getState().setOrbState(orb);
      if (r.state === "listening" || r.state === "idle" || r.state === "ended") {
        useVoiceOrb.getState().setVolume(0);
      }
    }
    return r;
  }, []);

  const stopAllPlayback = useCallback(() => {
    for (const src of playingSources.current) {
      try { src.stop(); } catch { /* déjà fini */ }
      try { src.disconnect(); } catch { /* noop */ }
    }
    playingSources.current.clear();
    nextPlayTime.current = 0;
    // Barge-in / interruption : la file TTS est purgée ET les synthèses en
    // vol sont invalidées par l'epoch — une phrase obsolète ne doit jamais
    // réapparaître par-dessus la parole de l'utilisateur.
    ttsEpochRef.current += 1;
    ttsQueueRef.current = [];
    respTextRef.current = "";
    speechEndRef.current = false;
  }, []);

  /**
   * specs/071 SC-004 — le texte de la réponse reste lisible après la
   * parole : `turnReply` n'est effacé que par un NOUVEAU tour
   * (setTurnReply("") aux points d'entrée) ; la disparition visuelle
   * progressive est assurée par VoiceStage (fondu ~8 s après stabilisation,
   * ≥ fin audio + 3 s exigé). Rien à minuter ici.
   */

  /**
   * Autoplay policy : un AudioContext créé hors geste utilisateur (WS ouvert
   * en async, delta audio reçu en network) démarre « suspended » — le
   * worklet ne traite alors JAMAIS et la lecture reste muette. On tente la
   * reprise à la création ET à chaque geste utilisateur (la page a déjà
   * été touchée — le clic micro — donc resume() aboutit).
   */
  const resumeAudio = useCallback(() => {
    for (const ref of [audioCtxRef, playCtxRef]) {
      const c = ref.current;
      if (c && c.state === "suspended") void c.resume().catch(() => {});
    }
  }, []);

  const sendJson = useCallback((obj: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }, []);

  /**
   * specs/071 FR-004 — arrêt explicite unifié (« stop », « tais-toi »,
   * barge-in) : cancel realtime + purge TTS locale + audio en cours.
   * Tout est local → silence effectif < 300 ms. Idempotent.
   */
  const stopSpeech = useCallback(() => {
    sendJson({ type: "response.cancel" });
    activeRespRef.current = null;
    const st = fsmRef.current;
    if (st === "speaking" || st === "thinking") applyEvent("barge-in");
    stopAllPlayback();
  }, [sendJson, applyEvent, stopAllPlayback]);

  /**
   * T024 — audit des tours vocaux (FR-012) : POST /api/voice/audit en
   * fire-and-forget. La route/kernel assainissent (kind fermé, excerpt ≤160,
   * latence ≥0) et estampillent tenant/principal DE LA SESSION — jamais du
   * corps. Un échec d'audit ne bloque JAMAIS la voix.
   */
  /** DIAG temporaire : balises `dbg-*` dans kernel_voice_turns — retirées après stabilisation. */
  const dbg = useCallback((decision: string) => {
    auditSeqRef.current += 1;
    void fetch("/api/voice/audit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "error",
        decision: `dbg-${decision}`.slice(0, 60),
        sessionRef: sessionIdRef.current,
        seq: auditSeqRef.current,
      }),
    }).catch(() => {});
    // eslint-disable-next-line no-console
    console.log("[voice-dbg]", decision);
  }, []);

  const auditTurn = useCallback((turn: {
    kind: "utterance" | "tool_call" | "clarification" | "consent" | "error" | "brief";
    intent?: string;
    decision?: string;
    field?: string;
    excerpt?: string;
    latencyMs?: number;
  }) => {
    auditSeqRef.current += 1;
    void fetch("/api/voice/audit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...turn,
        sessionRef: sessionIdRef.current,
        seq: auditSeqRef.current,
      }),
    }).catch(() => {});
  }, []);

  /**
   * FR-015 (specs/064 T011) — journal d'échecs → priorisation des capacités :
   * chaque échec d'action observé est consigné côté serveur (fire-and-forget,
   * jamais bloquant). `ref` = intent ou route, `detail` bornée par la route.
   */
  const reportFailure = useCallback((kind: string, ref: string, detail = "") => {
    void fetch("/api/voice/failures", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, ref: ref.slice(0, 120), detail: detail.slice(0, 300) }),
    }).catch(() => {});
  }, []);

  /**
   * Joue un WAV décodé en l'enchaînant sur `nextPlayTime` — continuité
   * entre les phrases synthétisées (pas de silence entre les buffers).
   */
  const playDecoded = useCallback((audioBuf: AudioBuffer) => {
    try {
      const ctx = playCtxRef.current;
      if (!ctx) return;
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.05, nextPlayTime.current);
      src.start(startAt);
      nextPlayTime.current = startAt + audioBuf.duration;
      playingSources.current.add(src);
      src.onended = () => playingSources.current.delete(src);
    } catch {
      // AudioContext refusé (autoplay policy) — le transcript reste disponible.
    }
  }, []);

  /**
   * Pompe TTS : dépile les phrases, les synthétise via /api/voice/speak et
   * les joue. Une phrase en échec est SAUTÉE (le transcript la montre) —
   * jamais de blocage de la file sur une voix indisponible.
   */
  const pumpTts = useCallback(async () => {
    if (ttsPumpRef.current) return;
    ttsPumpRef.current = true;
    const epoch = ttsEpochRef.current;
    try {
      while (ttsQueueRef.current.length > 0) {
        if (epoch !== ttsEpochRef.current) return; // barge-in pendant la synthèse
        const text = ttsQueueRef.current.shift()!;
        // specs/071 FR-008 — la phrase affichée reste intacte ; seule la
        // chaîne envoyée au TTS est compactée (markdown, puces, URLs).
        const speakText = oralizeForSpeech(text);
        if (!speakText) continue;
        let wav: ArrayBuffer | null = null;
        // Voix choisie disparue (révoquée, autre compte, service absent) :
        // 403/404 → on corrige la sélection persistée vers la voix par
        // défaut et on réessaie UNE fois — sinon chaque phrase bouclerait
        // en 403 et Kelyos resterait muet sans explication.
        let voice = currentVoiceId();
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const r = await fetch("/api/voice/speak", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ voice, text: speakText }),
            });
            if (r.ok) { wav = await r.arrayBuffer(); break; }
            if ((r.status === 403 || r.status === 404) && voice !== DEFAULT_VOICE_ID) {
              voice = DEFAULT_VOICE_ID;
              try { window.localStorage.setItem(VOICE_STORAGE_KEY, voice); } catch { /* noop */ }
              continue;
            }
            break; // 503/400/autre : pas de repli, la voix par défaut échouerait pareil
          } catch { break; /* sidecar injoignable */ }
        }
        if (epoch !== ttsEpochRef.current) return;
        if (!wav) {
          if (!ttsWarnedRef.current) {
            ttsWarnedRef.current = true;
            setError("Synthèse vocale indisponible — réponse affichée en texte.");
          }
          continue;
        }
        ttsWarnedRef.current = false;
        try {
          playCtxRef.current ??= new AudioContext();
          const ctx = playCtxRef.current;
          if (ctx.state === "suspended") await ctx.resume().catch(() => {});
          const audioBuf = await ctx.decodeAudioData(wav);
          if (epoch !== ttsEpochRef.current) return;
          playDecoded(audioBuf);
          // Réactivité « son » de l'orbe pendant la parole synthétisée.
          useVoiceOrb.getState().setVolume(0.45);
        } catch {
          if (!ttsWarnedRef.current) {
            ttsWarnedRef.current = true;
            setError("Lecture audio impossible — réponse affichée en texte.");
          }
        }
      }
    } finally {
      ttsPumpRef.current = false;
      // File regarnie pendant le dernier fetch → on repasse.
      if (ttsQueueRef.current.length > 0 && epoch === ttsEpochRef.current) {
        void pumpTts();
        return;
      }
      // File vide : si la réponse est finie, la FSM peut retourner en écoute.
      if (speechEndRef.current && epoch === ttsEpochRef.current) {
        speechEndRef.current = false;
        respTextRef.current = "";
        applyEvent("response-end");
      }
    }
  }, [playDecoded, applyEvent]);

  /**
   * Enfile du texte à prononcer : découpe en phrases et lance la pompe.
   * `final=true` marque la fin de la réponse/parole — le response-end de
   * la FSM n'est émis qu'au drain complet de la file.
   */
  const enqueueSpeech = useCallback((text: string, final: boolean, budget?: SpeechBudget) => {
    // B3 : budget de parole — au-delà, les phrases sont abandonnées et une
    // notice unique est parlée ; le transcript garde le texte intégral.
    const b = budget ?? speechBudgetRef.current;
    const { sentences, rest } = drainSentences(respTextRef.current + text);
    respTextRef.current = rest;
    for (const s of sentences) {
      if (b.accept(s)) {
        ttsQueueRef.current.push(s);
      } else {
        const n = b.notice();
        if (n) ttsQueueRef.current.push(n);
      }
    }
    if (final) {
      const tail = respTextRef.current.trim();
      respTextRef.current = "";
      if (tail) {
        if (b.accept(tail)) ttsQueueRef.current.push(tail);
        else {
          const n = b.notice();
          if (n) ttsQueueRef.current.push(n);
        }
      }
      speechEndRef.current = true;
    }
    void pumpTts();
    // Réponse sans texte ni parole (tool call pur) : la file est vide →
    // on clôt immédiatement pour ne pas rester « speaking » à vide.
    if (speechEndRef.current && ttsQueueRef.current.length === 0 && !ttsPumpRef.current) {
      speechEndRef.current = false;
      applyEvent("response-end");
    }
  }, [pumpTts, applyEvent]);

  /**
   * Réponse LOCALE parlée (brief, cascade locale, messages de gouvernance) :
   * le texte EXACT est synthétisé par la voix TTS dédiée — plus de détour
   * par le modèle (sa voix native a un accent français incorrect). La FSM
   * avance par les transitions légales : interruption → thinking →
   * speaking, puis response-end au drain de la file TTS.
   */
  const speakLocal = useCallback((answer: string, displayText?: string) => {
    const st = fsmRef.current;
    if (st === "speaking" || st === "thinking") {
      sendJson({ type: "response.cancel" });
      activeRespRef.current = null; // les deltas de la réponse annulée seront ignorés
      stopAllPlayback();
      applyEvent("barge-in");
    }
    if (fsmRef.current === "idle") applyEvent("start"); // → listening
    const cur = fsmRef.current;
    if (cur === "listening" || cur === "interrupted") applyEvent("utterance-end"); // → thinking
    applyEvent("response-start"); // thinking → speaking
    // Réponse LOCALE = réponse du tour courant (brief, gouvernance, cascade).
    // `displayText` (specs/071 T016) : l'oral peut être reformulé pour la
    // parole tandis que le tour affiché garde le texte INTÉGRAL.
    const shown = displayText ?? answer;
    setTurnReply(shown);
    turnReplyRef.current = shown;
    // Journal console du tour — copiable tel quel pour diagnostic.
    console.log(`[kelyos-vocal] Q: ${heardRef.current || "(système)"}\nR: ${answer}`);
    // B3 : les réponses système (brief, gouvernance, cascade) ont leur
    // budget propre — plus généreux que la conversation mais borné aussi.
    enqueueSpeech(answer, true, new SpeechBudget(SPEECH_BUDGET_SYSTEM));
  }, [sendJson, stopAllPlayback, applyEvent, enqueueSpeech]);

  /**
   * specs/070 — briefing/débriefing pilotés à la voix (intents
   * `briefing.read` / `briefing.generate`) : lit l'artefact persisté du
   * jour, l'énonce tel quel via speakLocal et ouvre l'overlay. La
   * génération `force` crée une nouvelle version historisée.
   */
  const runBriefingVoice = useCallback(async (generate: boolean, kindParam?: string): Promise<string> => {
    const kind = kindParam === "debriefing" ? "debriefing" : "briefing";
    const speakRecord = (rec: { id: string; spoken?: string; localDate?: string }) => {
      if (rec.spoken) {
        useBriefing.getState().setCurrent(rec.id);
        useBriefing.getState().setOpen(true);
        speakLocal(rec.spoken);
      }
    };
    try {
      if (!generate) {
        const tr = await fetch(`/api/voice/briefings/today?kind=${kind}`);
        const tj = (await tr.json().catch(() => null)) as { data?: { briefing?: { id: string; spoken?: string; localDate?: string } | null } } | null;
        const rec = tj?.data?.briefing;
        if (tr.ok && rec?.spoken) {
          speakRecord(rec);
          return `Briefing affiché et énoncé.`;
        }
      }
      const res = await fetch("/api/voice/briefings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, force: generate }),
      });
      const body = (await res.json().catch(() => null)) as
        | { data?: { briefing?: { id: string; spoken?: string; localDate?: string; status?: string; error?: string } }; error?: { message?: string } }
        | null;
      if (res.status === 409) {
        const t2 = await fetch(`/api/voice/briefings/today?kind=${kind}`);
        const tj2 = (await t2.json().catch(() => null)) as { data?: { briefing?: { id: string; spoken?: string; localDate?: string } | null } } | null;
        const rec2 = tj2?.data?.briefing;
        if (rec2?.spoken) speakRecord(rec2);
        return "Le briefing du jour existe déjà — affiché.";
      }
      const rec = body?.data?.briefing;
      if (!res.ok || !rec) {
        return `Briefing indisponible : ${body?.error?.message ?? rec?.error ?? `erreur ${res.status}`}.`;
      }
      if (rec.spoken) speakRecord(rec);
      return rec.status === "ready"
        ? "Le briefing vient d'être affiché et prononcé à l'identique — confirme en UNE phrase courte, sans le répéter."
        : `Briefing généré mais incomplet : ${rec.error ?? "sources indisponibles"}.`;
    } catch {
      return "Le service briefing est injoignable.";
    }
  }, [speakLocal]);

  /**
   * specs/068 T005 — extraction automatique : après un échange abouti,
   * on enqueue (fire-and-forget) question + réponse pour que le worker
   * en tire les faits durables. Jamais attendue, jamais bloquante.
   */
  const extractAfterTurn = useCallback((question: string, answer: string) => {
    const q = question.trim();
    const a = answer.trim();
    if (!q || !a) return;
    const external = externalTurnRef.current;
    externalTurnRef.current = false;
    void fetch("/api/voice/memory/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: q.slice(0, 2000), assistant: a.slice(0, 2000), external }),
    }).catch(() => { /* l'extraction est un confort : jamais bloquante */ });
  }, []);

  /**
   * T022 — brief proactif (US2/FR-007) : après l'ouverture de session, on
   * demande UNE fois `/api/voice/brief`. La route garantit l'unicité du jour,
   * l'opt-out et le « 0 brief sans fait » ; ici on ne fait que PRONONCER le
   * `spoken` retourné via le canal `speakLocal` déjà prouvé. Aucun fait ou
   * opt-out → rien ne se passe, jamais de blocage ni de répétition.
   */
  const speakBrief = useCallback(async () => {
    if (briefRequestedRef.current) return;
    briefRequestedRef.current = true;
    try {
      const r = await fetch("/api/voice/brief", { method: "POST" });
      if (!r.ok) return;
      const body = (await r.json()) as { brief?: { spoken?: string } | null };
      const spoken = body.brief?.spoken;
      if (spoken) speakLocal(spoken);
    } catch { /* le brief est un confort : jamais bloquant pour la session */ }
  }, [speakLocal]);

  /**
   * specs/071 FR-007 — proactivité gouvernée : sondage borné (5 min,
   * jamais au boot) des faits déclarés — routines en échec et agenda
   * < 30 min. La décision (seuils, budget 3/h, priorité) vit dans le
   * module pur `proactivity.ts` ; ici on collecte et on prononce.
   * `approval_stale` reste à 0 : aucune route plate d'approbations
   * pendantes datées n'existe encore — déclaré, pas inventé.
   */
  const proBudgetRef = useRef<{ windowStart: number; spokenThisHour: number } | null>(null);
  useEffect(() => {
    const tick = async () => {
      try {
        const now = Date.now();
        if (!proBudgetRef.current || now - proBudgetRef.current.windowStart >= PROACTIVE_LIMITS.windowMs) {
          proBudgetRef.current = { windowStart: now, spokenThisHour: 0 };
        }
        const budget = proBudgetRef.current;
        const [rr, cr] = await Promise.all([
          fetch("/api/routines").then((r) => r.json()).catch(() => null),
          fetch("/api/calendar?max=5").then((r) => r.json()).catch(() => null),
        ]);
        const routines = (rr?.data?.routines ?? []) as { id: string; enabled: boolean; lastRunStatus?: string | null }[];
        const failedRoutines = routines.filter(
          (r) => r.enabled && (r.lastRunStatus === "failed" || r.lastRunStatus === "refused"),
        ).length;
        const events = (cr?.data?.events ?? []) as { startAt?: string }[];
        let agendaInMinutes: number | null = null;
        for (const e of events) {
          const s = e.startAt ? Date.parse(e.startAt) : NaN;
          if (!Number.isNaN(s)) {
            const m = (s - now) / 60_000;
            if (m >= 0 && (agendaInMinutes === null || m < agendaInMinutes)) agendaInMinutes = m;
          }
        }
        const d = evaluateProactivity(
          { staleApprovals: 0, oldestApprovalMinutes: 0, failedRoutines, agendaInMinutes },
          budget,
          now,
        );
        if (!d) return;
        // Jamais par-dessus la parole de l'utilisateur ni une réponse en vol.
        const st = fsmRef.current;
        if (st === "speaking" || st === "thinking" || st === "interrupted" || st === "waiting-approval") return;
        budget.spokenThisHour += 1;
        auditTurn({
          kind: "utterance",
          intent: `proactive.${d.event.event}`.slice(0, 80),
          decision: "proactive",
          excerpt: d.spoken.slice(0, 160),
        });
        speakLocal(d.spoken);
      } catch { /* la proactivité est un confort : jamais bloquante */ }
    };
    const first = setTimeout(tick, 30_000); // pas de bavardage au boot
    const timer = setInterval(tick, 5 * 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [speakLocal, auditTurn]);

  /**
   * specs/072 FR-005 — arme une clarification d'ambiguïté quand une erreur
   * serveur liste plusieurs candidats réels (« coab » → coab/coab2).
   * Retourne true si la clarification est armée (l'appelant doit alors
   * formuler sa propre sortie ou laisser celle-ci parler).
   */
  const armAmbiguity = useCallback((intentId: string, params: Record<string, string>, message: string | undefined | null): boolean => {
    const candidates = parseAmbiguityError(message);
    if (!candidates.length) return false;
    pendingAmbigRef.current = {
      intentId, params, candidates, slot: "project",
      expiresAt: Date.now() + 60_000, attempts: 0,
    };
    auditTurn({ kind: "clarification", intent: intentId, decision: "ask", field: "project" });
    setTranscript((tr) => `${tr}\n[Ambiguïté ${intentId} — ${candidates.join(" | ")}]`);
    speakLocal(`Plusieurs projets correspondent : ${candidates.join(", ")}. Lequel choisir ?`);
    return true;
  }, [speakLocal, auditTurn]);

  /**
   * T021 — une action `governed` devient une vraie proposition #09 :
   * POST /api/voice/proposals → mission kernel + approbation `pending`
   * (risk=high, argsHash, TTL). Idempotent par empreinte — un rejeu de la
   * même demande retourne la même approbation.
   */
  const createVoiceProposal = useCallback(async (intent: string, params: Record<string, string>) => {
    try {
      const res = await fetch("/api/voice/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent, params }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        const reason = body?.error?.message ?? `HTTP ${res.status}`;
        setTranscript((tr) => `${tr}\n[Proposition #09 refusée par le kernel : ${reason}]`);
        return { ok: false as const, reason };
      }
      // runGuarded enveloppe : { ok:true, data:{ proposal:{…} } }.
      const env = (await res.json()) as {
        ok?: boolean;
        data?: { proposal?: { missionId: string; approvalId: string; intent: string; summary: string; params: Record<string, string>; expiresAt: string; requiresReinforcedConfirmation?: boolean } };
      };
      const p = env?.data?.proposal;
      if (!p) return { ok: false as const, reason: "réponse kernel sans proposition" };
      pendingProposalRef.current = {
        missionId: p.missionId,
        approvalId: p.approvalId,
        intent: p.intent,
        summary: p.summary,
        params: p.params,
        expiresAt: p.expiresAt,
        requiresReinforced: p.requiresReinforcedConfirmation === true,
      };
      reinforcedArmedRef.current = false;
      setPendingLabel(`Proposition #09 en attente : ${p.summary}`);
      return { ok: true as const, proposal: p };
    } catch {
      setTranscript((tr) => `${tr}\n[Proposition #09 : kernel injoignable]`);
      return { ok: false as const, reason: "kernel injoignable" };
    }
  }, []);

  /**
   * Exécute la décision #09 sur la proposition pendante — appelée par le
   * consentement vocal (transcription) ET par l'intent `consent.resolve`
   * (le modèle ENTEND le « oui »/« non » quand aucune transcription n'est
   * émise — c'est lui l'oreille, le client reste le garde-fou).
   */
  const resolvePendingProposal = useCallback(async (decision: "approve" | "deny"): Promise<void> => {
    const p = pendingProposalRef.current;
    if (!p) return;
    const approve = decision === "approve";
    // T032 — confirmation RENFORCÉE (classe `type` / injection UI) : le
    // premier « oui » ne fait qu'armer ; il faut un SECOND consentement
    // explicite pour exécuter. Un « non » annule toujours immédiatement.
    if (approve && p.requiresReinforced && !reinforcedArmedRef.current) {
      reinforcedArmedRef.current = true;
      speakLocal(`Action à risque élevé : ${p.summary}. Pour l'exécuter, confirmez en disant « confirmer ». Pour annuler, dites « non ».`);
      setTranscript((tr) => `${tr}\n[Confirmation renforcée requise — ${p.intent} : 2ᵉ accord nécessaire]`);
      return;
    }
    pendingProposalRef.current = null;
    reinforcedArmedRef.current = false;
    setPendingLabel(null);
    try {
      const res = await fetch(`/api/missions/${p.missionId}/approvals/${p.approvalId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!res.ok) {
        speakLocal(approve ? "La validation a été refusée par le système." : "L'annulation n'a pas pu être enregistrée.");
        return;
      }
      if (!approve) {
        reportFailure("approval_denied", p.intent);
        speakLocal("Compris, j'annule cette action.");
        return;
      }
      // Exécution des intents gouvernés — web.search a un vrai chemin
      // (/api/search) ; les intents os.* passent par l'agent OS borné
      // (POST /api/os/execute — le serveur rejuge portées + deny-list).
      if (p.intent.startsWith("os.")) {
        const eres = await fetch("/api/os/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: p.intent, params: p.params, approvalId: p.approvalId, sessionRef: sessionIdRef.current }),
        });
        const edata = (await eres.json().catch(() => null)) as { ok?: boolean; result?: Record<string, unknown>; error?: { message?: string } } | null;
        if (eres.ok && edata?.ok) {
          const r = edata.result ?? {};
          const detail = typeof r.content === "string" ? ` — ${String(r.content).slice(0, 200)}` : typeof r.path === "string" ? ` — ${r.path}` : typeof r.app === "string" ? ` — ${r.app}` : "";
          speakLocal(`Action ${p.intent} exécutée${detail}.`);
          setTranscript((tr) => `${tr}\n[${p.intent} exécuté après approbation #09]`);
          auditTurn({ kind: "tool_call", intent: p.intent, decision: "executed" });
        } else {
          const msg = edata?.error?.message ?? `HTTP ${eres.status}`;
          reportFailure("execute_failed", p.intent, msg);
          speakLocal(`L'action ${p.intent} n'a pas pu être exécutée : ${msg}.`);
          setTranscript((tr) => `${tr}\n[${p.intent} refusé/indisponible : ${msg}]`);
          auditTurn({ kind: "tool_call", intent: p.intent, decision: "execute-failed" });
        }
      } else if (p.intent === "web.search") {
        const q = p.params.query ?? "";
        const sres = await fetch("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q }),
        });
        const sdata = sres.ok ? ((await sres.json()) as { results?: Array<{ title?: string }> }) : null;
        if (!sres.ok) reportFailure("route_error", "/api/search", `HTTP ${sres.status}`);
        const titles = (sdata?.results ?? []).slice(0, 3).map((r) => r.title).filter(Boolean);
        speakLocal(titles.length ? `Recherche effectuée. Premiers résultats : ${titles.join(", ")}.` : "Recherche effectuée mais aucun résultat exploitable.");
        setTranscript((tr) => `${tr}\n[web.search « ${q} » → ${titles.length} résultat(s) après approbation #09]`);
      } else if (p.intent.startsWith("atelier.")) {
        // specs/069 US6 — intention Atelier approuvée #09 : apply dédié
        // (empreinte intent+params revérifiée, consommation unique,
        // fait mémoire source=action côté serveur).
        const ares = await fetch("/api/atelier/voice/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ missionId: p.missionId, approvalId: p.approvalId, intent: p.intent, params: p.params }),
        });
        const adata = (await ares.json().catch(() => null)) as { ok?: boolean; data?: { spoken?: string }; error?: { message?: string } } | null;
        if (ares.ok && adata?.ok && adata.data?.spoken) {
          speakLocal(adata.data.spoken);
          setTranscript((tr) => `${tr}\n[${p.intent} exécuté après approbation #09]`);
          auditTurn({ kind: "tool_call", intent: p.intent, decision: "executed" });
        } else {
          const msg = adata?.error?.message ?? `HTTP ${ares.status}`;
          reportFailure("execute_failed", p.intent, msg);
          // specs/072 FR-005 — « plusieurs projets » → clarification
          // conversationnelle au lieu d'un échec sec (bug « coab »).
          if (!armAmbiguity(p.intent, p.params, msg)) {
            speakLocal(`L'action ${p.intent} n'a pas pu être exécutée : ${msg}.`);
          }
          setTranscript((tr) => `${tr}\n[${p.intent} refusé après approbation : ${msg}]`);
          auditTurn({ kind: "tool_call", intent: p.intent, decision: "execute-failed" });
        }
      } else if (appAction(p.intent)?.access === "write") {
        // Phase 6 — écriture applicative approuvée #09 : exécution réelle
        // via la route gouvernée du domaine (scopes re-jugés côté serveur).
        const wr = await executeVoiceWrite(p.intent, p.params, p.approvalId);
        if (!wr.ok) reportFailure("execute_failed", p.intent, wr.detail);
        speakLocal(wr.ok ? `${wr.detail} — c'est fait.` : `L'action ${p.intent} a échoué : ${wr.detail}.`);
        setTranscript((tr) => `${tr}\n[${p.intent} ${wr.ok ? "exécuté" : "en échec"} après approbation #09]`);
        auditTurn({ kind: "tool_call", intent: p.intent, decision: wr.ok ? "executed" : "execute-failed" });
      } else {
        speakLocal(`Action approuvée : ${p.intent}. Son exécution est prévue en phase 3 — rien n'a été exécuté pour l'instant.`);
        setTranscript((tr) => `${tr}\n[${p.intent} approuvé #09 — exécution phase 3 non câblée]`);
      }
    } catch {
      speakLocal("Le système de validation est injoignable.");
    }
  }, [speakLocal, auditTurn, reportFailure, armAmbiguity]);

  /**
   * Consentement vocal #09 — appelé en tête de handleUserTranscript quand une — appelé en tête de handleUserTranscript quand une
   * proposition est pendante. « oui » → approve ; « non » → deny. La décision
   * est un CAS kernel — expirée ou déjà tranchée → refus honnête.
   */
  const decidePendingProposal = useCallback(async (utterance: string): Promise<boolean> => {
    const p = pendingProposalRef.current;
    if (!p) return false;
    if (Date.parse(p.expiresAt) < Date.now()) {
      pendingProposalRef.current = null;
      reinforcedArmedRef.current = false;
      setPendingLabel(null);
      speakLocal("Cette proposition a expiré — redemandez-moi l'action.");
      return true;
    }
    const approve = /^(?:oui|ouais|ok|d'accord|dac|valide|confirme?|exact|yes|approve)\b/i.test(utterance);
    const deny = /^(?:non|nan|annule?|refuse?|stop|no)\b/i.test(utterance);
    if (!approve && !deny) return false; // parole sans rapport → pending conservé
    void resolvePendingProposal(approve ? "approve" : "deny");
    return true;
  }, [speakLocal, resolvePendingProposal]);

  /**
   * Résout un nom d'application interne du bureau (« mail », « agenda »,
   * « crm »…) contre APP_MAP — id ou nom, insensible aux accents/casse.
   * Retourne null si rien ne correspond (l'appelant répond honnêtement).
   */
  const findAppId = useCallback((query: string): AppId | null => {
    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    // Déterminants/possessifs vocaux : « ma messagerie » → « messagerie ».
    let q = norm(query).replace(/^(?:(?:le|la|les|un|une|ma|mon|mes|des|du|de la|de l'|l')\s+)+/i, "");
    q = q.replace(/[.!?]+$/, "").trim();
    if (!q) return null;
    // Alias vocaux FR → AppId : le nom parlé n'est pas toujours le nom d'app.
    const ALIAS: [RegExp, AppId][] = [
      [/\b(messagerie|courriel|emails?|boite aux lettres|boite mail|gmail)\b/, "mail"],
      [/\b(agenda|calendrier|rendez[- ]?vous)\b/, "calendar"],
      [/\b(fichiers|explorateur|dossier)\b/, "files"],
      [/\b(reglages|parametres|preferences|configuration)\b/, "settings"],
      [/\b(tableau de bord|dashboard|home|bureau)\b/, "dashboard"],
      [/\b(espaces?|workspace)\b/, "workspaces"],
      [/\b(client|crm|relation client)\b/, "crm"],
      [/\b(facturation|compta|erp|devis|facture)\b/, "erp"],
      [/\b(code|developpement|ide|editeur)\b/, "code"],
      [/\b(terminal|console|shell|invite)\b/, "terminal"],
      [/\b(notes?|bloc[- ]?notes?|memo)\b/, "notes"],
      [/\b(production|usine|atelier)\b/, "production"],
      [/\b(diagramme)\b/, "diagrammes"],
      [/\b(maquette)\b/, "maquettes"],
      [/\b(dev|developpement web|studio dev)\b/, "dev"],
    ];
    for (const [re, id] of ALIAS) if (re.test(q)) return id;
    for (const meta of Object.values(APP_MAP)) {
      if (norm(meta.id) === q || norm(meta.name) === q) return meta.id;
    }
    for (const meta of Object.values(APP_MAP)) {
      if (norm(meta.name).includes(q) || q.includes(norm(meta.name))) return meta.id;
    }
    return null;
  }, []);

  /** specs/062 T015 : résout un nom d'espace projet parlé → UUID kernel_projects. */
  const resolveProjectId = useCallback(async (name: string): Promise<string | null> => {
    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    const q = norm(name);
    if (!q) return null;
    try {
      const res = await fetch("/api/projects?limit=100");
      const body = await res.json().catch(() => null);
      const list = (body?.data?.projects ?? body?.projects ?? []) as { id: string; name: string; slug?: string }[];
      const hit = list.find((p) => norm(p.name) === q || norm(p.slug ?? "") === q)
        ?? list.find((p) => norm(p.name).includes(q) || q.includes(norm(p.name)));
      return hit?.id ?? null;
    } catch {
      return null;
    }
  }, []);

  /** Ouvre une app interne du bureau et confirme à voix haute. */
  const openInternalApp = useCallback((appId: AppId): string => {
    useOS.getState().openApp(appId);
    return `J'ouvre ${APP_MAP[appId].name} pour vous.`;
  }, []);

  /** Ferme la fenêtre de l'app interne désignée — honnête si elle n'est pas ouverte. */
  const closeInternalApp = useCallback((appId: AppId): string => {
    const st = useOS.getState();
    const win = st.wins.find((w) => w.appId === appId);
    if (!win) return `${APP_MAP[appId].name} n'est pas ouverte.`;
    st.closeWin(win.id);
    return `Je ferme ${APP_MAP[appId].name}.`;
  }, []);

  /**
   * Pipeline d'une utterance transcrite (STT-first) :
   *   0. consentement #09 si une proposition est pendante ;
   *   1. EXPECTED_CONTEXT — une attente armée consomme la phrase ;
   *   2. commandes mémoire NL (« souviens-toi que… », « oublie… », « ta mémoire ») ;
   *   3. « ouvre X » déterministe sur les apps internes du bureau ;
   *   4. resolveLocal — cascade sans LLM (salutations, maths, conversions…) ;
   *   5. sinon → false : l'appelant route vers le cerveau (brain.answer).
   * Retourne true si l'utterance a été consommée (réponse déjà parlée).
   */
  const handleUserTranscript = useCallback(async (text: string): Promise<boolean> => {
    const t = text.trim();
    if (!t) return false;
    // 0a. specs/071 FR-001 — couche d'intention pré-LLM : classification
    // déterministe et auditée AVANT tout routage. `control.stop` est
    // prioritaire sur tout (FR-004) ; les autres intentions sont
    // journalisées (`router:<intent>` / `route:<route>`) puis le
    // pipeline déterministe existant reste l'exécuteur — le LLM
    // généraliste n'est jamais sollicité pour une intention routée.
    const intent = classifyIntent(t);
    if (intent.intent === "control.stop") {
      stopSpeech();
      auditTurn({ kind: "tool_call", intent: "router:control.stop", decision: "route:local" });
      speakLocal("Je me tais — je vous écoute.");
      return true;
    }
    if (intent.intent !== "conversation") {
      auditTurn({
        kind: "tool_call",
        intent: `router:${intent.intent}`.slice(0, 80),
        decision: `route:${intent.route}`.slice(0, 24),
      });
    }
    // 0. Consentement #09 prioritaire — « oui »/« non » répond à la proposition
    // et consomme l'utterance (le reste du pipeline ne doit pas la retraiter).
    if (await decidePendingProposal(t)) return true;

    // 0bis. specs/072 FR-005 — clarification d'ambiguïté : un paramètre
    // multi-candidats (« coab » → coab/coab2) a armé une question ; cette
    // phrase est la RÉPONSE. « le premier »/« coab2 » résout et rejoue
    // l'intention ; « non »/timeout → abandon honnête, jamais d'exécution
    // sur le mauvais candidat.
    const amb = pendingAmbigRef.current;
    if (amb) {
      if (Date.now() > amb.expiresAt) {
        pendingAmbigRef.current = null;
        speakLocal("Je laisse tomber — redemandez-moi l'action en précisant le nom.");
        return true;
      }
      const res = resolveAmbiguity(amb.candidates, t);
      if (res.kind === "resolved") {
        pendingAmbigRef.current = null;
        const params = { ...amb.params, [amb.slot]: res.value };
        auditTurn({ kind: "clarification", intent: amb.intentId, decision: "resolved", field: amb.slot });
        const act = appAction(amb.intentId);
        if (act?.access === "read") {
          speakLocal(await executeVoiceRead(amb.intentId, params));
        } else {
          const prop = await createVoiceProposal(amb.intentId, params);
          speakLocal(prop.ok
            ? `Action proposée : ${prop.proposal.summary}. Dites « oui » pour exécuter, « non » pour annuler.`
            : `La proposition n'a pas pu être préparée : ${prop.reason}.`);
        }
        return true;
      }
      if (res.kind === "clarify" && amb.attempts < 1) {
        amb.attempts += 1;
        amb.expiresAt = Date.now() + 60_000;
        speakLocal(res.prompt);
        return true;
      }
      pendingAmbigRef.current = null;
      speakLocal("Je laisse tomber cette action — précisez le nom exact dans votre demande.");
      return true;
    }
    const now = Date.now();
    const kv = memoryKvRef.current!;
    const userName = principalLabel ?? undefined;

    // 1. Attente de contexte (« change mon prénom » → cette phrase est la réponse).
    const consumed = consume(expectedCtxRef.current, t, now);
    if (consumed.type === "consumed") {
      if (consumed.kind === "user_name") {
        kvRemember(kv, "user_name", consumed.value, now);
        speakLocal(`C'est noté — je vous appellerai ${consumed.value}.`);
      } else {
        speakLocal(`Compris : ${consumed.value}.`);
      }
      return true;
    }
    // « expired » ou « none » → on continue le pipeline normal.

    // 0ter. Transcriptions non-parole / quasi vides (whisper hallucine
    // « (système) », « (musique) »… sur du bruit ; « Mérotine » = écho)
    // → jamais au cerveau : le LLM inventerait une réponse plausible.
    const letters = t.replace(/[^\p{L}\p{N}]/gu, "");
    if (/^\((?:syst|musique|bruit|silence|inaudible|applaudissements|rire)/i.test(t) || letters.length < 3) {
      speakLocal("Je n'ai pas bien compris — pouvez-vous répéter ?");
      return true;
    }

    // 0bis. « oui »/« non » secs SANS proposition pendante → réponse locale
    // honnête (avant : partait au cerveau → radotage sans rapport).
    if (/^(?:oui|ouais|ok|d'accord|dac|non|nan|annule?|exact|yes|no)\W*$/i.test(t)) {
      speakLocal("Il n'y a aucune action en attente de confirmation.");
      return true;
    }

    // 2. Mémoire vocale — coffre PERSISTANT (specs/064, /api/voice/memory,
    // isolé tenant+principal). Le kv session reste le repli honnête.
    const SENSITIVE_RE = /mot de passe|password|m[ée]dical|sant[ée]|carte bancaire|secret|confidence/i;
    // Une phrase planifiée (« souviens-toi de lire mes mails à 7h ») n'est
    // PAS un souvenir : elle tombe dans le bloc routines (5bis) plus bas.
    const looksScheduled = /(?:tous les jours|chaque (?:jour|matin|soir)|quotidien|à\s+\d{1,2}\s*(?:h|heures?)\b)/i.test(t)
      && /(?:mail|messagerie|courriel|email|agenda|calendrier|rappel|envoi|envoie)/i.test(t);
    // specs/072 — « note » n'est un verbe mémoire QUE dans « note que … » :
    // « crée une note test » est une action notes, pas un souvenir.
    const memRemember = looksScheduled ? null : t.match(/(?:(?:souviens-toi|souviens toi|m[ée]morise|memorise|retiens)\s+(?:que\s+|bien\s+que\s+)?|note\s+que\s+)(.+)/i);
    if (memRemember) {
      const fact = memRemember[1].replace(/[.!?]+$/, "").slice(0, 500);
      if (SENSITIVE_RE.test(fact)) {
        // FR-006 : fait sensible → proposition #09, jamais d'écriture directe.
        auditTurn({ kind: "tool_call", intent: "memory.sensitive.remember", decision: "governed" });
        const prop = await createVoiceProposal("memory.sensitive.remember", { fact, category: "contrainte" });
        speakLocal(prop.ok
          ? `Ce fait semble sensible — proposition soumise pour approbation : ${prop.proposal.summary}. Dites « oui » pour le mémoriser, « non » pour annuler.`
          : `La proposition n'a pas pu être préparée : ${prop.reason}.`);
        return true;
      }
      // Routine déguisée en souvenir (« souviens-toi de lire mes mails à 7h »)
      // → honnêteté : on mémorise l'INTENTION mais on ne promet pas
      // l'exécution — spec 066 pas encore implémentée.
      const isRoutineIntent = /(?:tous les jours|chaque (?:jour|matin|soir)|quotidien|à\s+\d+\s*h|\d+\s*heures?)/i.test(fact)
        && /(?:mail|messagerie|courriel|email|agenda|calendrier|rappel|envoi)/i.test(fact);
      // Multi-faits : « souviens-toi que A. B. » → chaque phrase = un fait.
      const facts = fact.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 4).slice(0, 3);
      let stored = 0;
      for (const f of facts.length ? facts : [fact]) {
        try {
          const res = await fetch("/api/voice/memory", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ fact: f.slice(0, 500), category: "fait" }),
          });
          if (res.ok) stored++;
        } catch { /* silo */ }
      }
      if (stored > 0) {
        speakLocal(isRoutineIntent
          ? `Intention notée — mais les actions planifiées arrivent avec la spec routines : je ne l'exécuterai pas encore seul à 7h.`
          : `Bien noté — ${stored > 1 ? `${stored} faits mémorisés` : "je m'en souviendrai"}.`);
      } else {
        try {
          kvRemember(kv, fact.slice(0, 48), fact, now);
          speakLocal(`Coffre indisponible — retenu en mémoire de session seulement.`);
        } catch {
          speakLocal(`Je n'ai pas pu l'enregistrer.`);
        }
      }
      return true;
    }
    const memForget = t.match(/(?:oublie\w*|oubli)\s+(?:que\s+|le\s+|la\s+|les\s+|mon\s+|ma\s+|mes\s+)?(.+)/i);
    if (memForget) {
      const key = memForget[1].replace(/[.!?]+$/, "").slice(0, 500);
      try {
        const res = await fetch("/api/voice/memory", {
          method: "DELETE", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: key }),
        });
        speakLocal(res.ok ? `C'est oublié.` : `Je n'avais pas ce fait en mémoire.`);
      } catch {
        const ok = kvForget(kv, key) || kvList(kv).some((l) => l.toLowerCase().includes(key.toLowerCase()));
        speakLocal(ok ? `C'est oublié (session).` : `Je n'avais pas ce fait en mémoire.`);
      }
      return true;
    }
    // Rappel par sujet : « que sais-tu sur X », « que retiens-tu de X ».
    const memRecall = t.match(/(?:que sais[- ]tu|que retiens[- ]tu|rappelle[- ]moi|qu'as[- ]tu retenu)\s+(?:sur|de|à propos de|concernant)\s+(.+)/i);
    if (memRecall) {
      const subject = memRecall[1].replace(/[.!?]+$/, "").slice(0, 200);
      try {
        const res = await fetch(`/api/voice/memory?q=${encodeURIComponent(subject)}`);
        const body = await res.json().catch(() => null);
        const facts = (body?.data?.facts ?? []) as { fact: string }[];
        speakLocal(facts.length
          ? `À propos de ${subject} : ${facts.slice(0, 4).map((f) => f.fact).join(" ; ")}.`
          : `Je n'ai rien retenu sur ${subject}.`);
      } catch {
        speakLocal(`Le coffre est injoignable — je ne peux pas rappeler ${subject}.`);
      }
      return true;
    }
    // Auto-capture : déclarations de préférence nettes → mémorisation directe.
    const autoPref = t.match(/^(?:j'aime|je préfère|je déteste|mon équipe préfère)\s+(.{3,200})$/i);
    if (autoPref && !SENSITIVE_RE.test(autoPref[1])) {
      const fact = autoPref[0].replace(/[.!?]+$/, "").slice(0, 500);
      try {
        await fetch("/api/voice/memory", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ fact, category: "preference" }),
        });
        auditTurn({ kind: "tool_call", intent: "memory.remember", decision: "local" });
      } catch { /* coffre injoignable → on n'interrompt pas la conversation */ }
    }
    if (/(?:ta mémoire|ce que tu (?:as |sais )?mémorisé|qu'as-tu retenu|liste.*souvenirs)/i.test(t)) {
      try {
        const res = await fetch("/api/voice/memory");
        const body = await res.json().catch(() => null);
        const facts = (body?.data?.facts ?? []) as { fact: string }[];
        speakLocal(facts.length
          ? `Voici ce que je retiens : ${facts.slice(0, 8).map((f) => f.fact).join(" ; ")}.`
          : "Ma mémoire est vide pour le moment.");
      } catch {
        const lines = kvList(kv);
        speakLocal(lines.length ? `Voici ce que je retiens (session) : ${lines.slice(0, 8).join(" ; ")}.` : "Ma mémoire est vide pour le moment.");
      }
      return true;
    }

    // 2bis. Observation → proposition #09 (FR-014) : une correction explicite
    // (« non, je voulais dire… », « je t'ai déjà dit… », « corrige : … ») est
    // comptée par session ; au seuil, Kelyos PROPOSE de mémoriser le fait —
    // jamais d'apprentissage silencieux. Un fait sensible n'est jamais
    // proposé par cette voie (il passe par memory.sensitive.remember).
    const obs = extractObservation(t);
    if (obs && !SENSITIVE_RE.test(obs.fact)) {
      const normObs = obs.fact.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").slice(0, 80);
      const cur = observationsRef.current.get(normObs) ?? { n: 0, proposed: false };
      cur.n += 1;
      observationsRef.current.set(normObs, cur);
      if (cur.n >= OBSERVE_THRESHOLD && !cur.proposed) {
        cur.proposed = true;
        auditTurn({ kind: "tool_call", intent: "memory.observe.remember", decision: "governed" });
        const prop = await createVoiceProposal("memory.observe.remember", { fact: obs.fact, category: obs.category });
        if (!prop.ok) reportFailure("proposal_failed", "memory.observe.remember", prop.reason);
        speakLocal(prop.ok
          ? `Tu m'as corrigé plusieurs fois sur ce point — je te propose de le retenir : « ${obs.fact.slice(0, 120)} ». Dis « oui » pour valider, « non » pour annuler.`
          : `La proposition n'a pas pu être préparée : ${prop.reason}.`);
        return true;
      }
    }

    // 3. EXPECTED_CONTEXT armé par la demande (« change mon prénom », « appelle-moi »).
    if (/(?:change[rz]?\s+mon\s+prénom|appelle[- ]moi|change[rz]?\s+de\s+nom)/i.test(t)) {
      arm(expectedCtxRef.current, "user_name", "Nouveau prénom ?", now, 60_000);
      speakLocal("Très bien. Quel est le prénom que je dois utiliser pour vous ?");
      return true;
    }

    // 4. « Ouvre X » déterministe : une app INTERNE du bureau s'ouvre
    // immédiatement (zéro LLM, zéro attente) ; un nom inconnu continue
    // vers le cerveau (il peut viser une app externe → os.app.open #09).
    const openMatch = t.match(/^(?:ouvre|ouvrir|lance|affiche|montre|afficher)\s+(?:l'app(?:lication)?\s+|le\s+|la\s+|les\s+|moi\s+|nous\s+)?(.+?)[.!?]*$/i);
    if (openMatch) {
      const appId = findAppId(openMatch[1]);
      if (appId) {
        const reply = openInternalApp(appId);
        auditTurn({ kind: "tool_call", intent: "app.open", decision: "local" });
        speakLocal(reply);
        return true;
      }
    }

    // 4bis. « Ferme X » déterministe : même cible qu'« ouvre X » —
    // une fenêtre du bureau se ferme sans LLM ni proposition.
    const closeMatch = t.match(/^(?:ferme|fermer|quitte|referme|cache)\s+(?:l'app(?:lication)?\s+|le\s+|la\s+|les\s+|moi\s+)?(.+?)[.!?]*$/i);
    if (closeMatch) {
      const appId = findAppId(closeMatch[1]);
      if (appId) {
        const reply = closeInternalApp(appId);
        auditTurn({ kind: "tool_call", intent: "app.close", decision: "local" });
        speakLocal(reply);
        return true;
      }
    }

    // 5. « Lis mes mails » → ouvre la boîte Mail interne — SAUF si la
    // demande contient un horaire (« à 7h », « tous les jours ») : c'est
    // une routine (spec 066, pas encore implémentée) → réponse honnête,
    // jamais une fausse promesse d'exécution planifiée.
    const hasSchedule = /(?:tous les jours|chaque (?:jour|matin|soir)|quotidien|hebdomadaire|à\s+\d+\s*h|\d+\s*heures?|tous les matins)/i.test(t);
    if (/(?:lis|lire|check|ouvre|ouvre-moi|montre).*(?:mail|messagerie|courriel|email|bo[iî]te)/i.test(t) && !hasSchedule) {
      const reply = openInternalApp("mail");
      auditTurn({ kind: "tool_call", intent: "app.open", decision: "local" });
      speakLocal(reply);
      return true;
    }
    // 5bis-0. Briefing/débriefing persistés (specs/070) — AVANT les
    // routines : « briefing » seul ne doit PAS créer une routine.
    // « refais/nouveau/génère » → force ; « montre/lis » → lecture du jour.
    const wantsDebrief = /d[ée]brief|bilan de la (?:journ[ée]e|soir[ée]e)|r[ée]capitulatif/i.test(t);
    const briefingWord = /\bbriefings?\b/i.test(t);
    const briefingForce = /(?:refais|refaire|r[ée]g[ée]n[èe]re|nouveau|nouvelle|mets?.?\s*[àa]\s*jour|force|relance)/i.test(t);
    const briefingReadOnly = /(?:montre|affiche|ouvre|lis|rappelle|le|mon|du jour)/i.test(t) && !briefingForce;
    if (wantsDebrief || (briefingWord && (briefingForce || briefingReadOnly || /^briefings?[.!?\s]*$/i.test(t)))) {
      const kind = wantsDebrief ? "debriefing" : "briefing";
      const generate = briefingForce || wantsDebrief && /(?:fais|g[ée]n[èe]re|lance|refais)/i.test(t);
      auditTurn({ kind: "tool_call", intent: generate ? "briefing.generate" : "briefing.read", decision: "local" });
      const out = await runBriefingVoice(generate, kind);
      speakLocal(out || (generate ? "Briefing régénéré et affiché." : "Briefing affiché."));
      return true;
    }

    // 5bis. Routines planifiées (specs/066) — AVANT le métier générique :
    // « crée une routine qui lit mes mails à 7h », « mes routines ».
    const ROUTINE_ACTIONS: [RegExp, string][] = [
      [/briefing|point du jour|r[eé]sum[eé] du jour/i, "briefing.daily"],
      [/\bmails?\b|messagerie|courriel|email/i, "mail.list"],
      [/agenda|calendrier|rendez[- ]?vous/i, "calendar.list"],
      [/\bcrm\b|pipeline|contacts?/i, "crm.pipeline.summary"],
      [/notifications?|alertes?/i, "notif.list"],
    ];
    const routineList = /(?:mes|quelles|liste|montre|affiche).{0,25}routines?|routines?\s+(?:actives?|en cours|programm)/i.test(t);
    const wantsRoutine = !routineList && /(routine|tous les jours|chaque (?:jour|matin|soir)|quotidien|hebdomadaire|planifi[cs]?\b|à\s+\d{1,2}\s*(?:h|heures?)\b)/i.test(t)
      && ROUTINE_ACTIONS.some(([re]) => re.test(t));
    const atLaunchRoutine = /au lancement|à l'ouverture|au démarrage|quand (?:tu|kelyos) (?:démarre|ouvre|lance)/i.test(t);
    if (routineList || wantsRoutine || (atLaunchRoutine && ROUTINE_ACTIONS.some(([re]) => re.test(t)))) {
      auditTurn({ kind: "tool_call", intent: "routine.manage", decision: "governed" });
      try {
        if (routineList) {
          const res = await fetch("/api/routines");
          const body = await res.json().catch(() => null) as { ok?: boolean; data?: { routines?: { label: string; triggerKind: string; triggerTime: string | null; enabled: boolean; actionId: string }[] } } | null;
          const rs = body?.data?.routines ?? [];
          speakLocal(rs.length
            ? `${rs.length} routine${rs.length > 1 ? "s" : ""} : ${rs.slice(0, 4).map((r) => `${r.label} (${r.triggerKind === "at_launch" ? "au lancement" : r.triggerTime})`).join(", ")}.`
            : "Aucune routine pour l'instant — dis « crée une routine qui lit mes mails à 7h ».");
          return true;
        }
        const hit = ROUTINE_ACTIONS.find(([re]) => re.test(t));
        if (!hit) { speakLocal("Quelle action doit exécuter cette routine ?"); return true; }
        const timeM = t.match(/(\d{1,2})\s*(?:h|heures?)\b|(\d{1,2}):(\d{2})/i);
        const triggerKind = atLaunchRoutine ? "at_launch" : timeM ? "schedule" : null;
        if (!triggerKind) { speakLocal("À quel moment ? Par exemple « à 7h » ou « au lancement »."); return true; }
        const triggerTime = triggerKind === "schedule"
          ? `${String(timeM?.[1] ?? timeM?.[2]).padStart(2, "0")}:${timeM?.[3] ?? "00"}`
          : null;
        const res = await fetch("/api/routines", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({
            label: `${hit[1]} ${triggerKind === "at_launch" ? "au lancement" : `à ${triggerTime}`}`,
            actionId: hit[1], triggerKind, triggerTime, runNow: true,
          }),
        });
        const body = await res.json().catch(() => null) as { ok?: boolean; error?: { message?: string }; data?: { run?: string | null } } | null;
        if (!res.ok || body?.ok === false) {
          speakLocal(`La routine n'a pas pu être créée : ${body?.error?.message ?? `erreur ${res.status}`}.`);
          return true;
        }
        const runNote = body?.data?.run === "ok" ? " Je viens de l'exécuter une première fois." : body?.data?.run ? ` Premier essai : ${body.data.run}.` : "";
        speakLocal(`Routine créée${triggerKind === "at_launch" ? " pour le lancement" : ` pour ${triggerTime}`}.${runNote}`);
        return true;
      } catch {
        speakLocal("Le service des routines est injoignable.");
        return true;
      }
    }

    // 6. Recherche web gouvernée : « recherche… », « météo », « actualités »
    // → proposition #09 web.search ; le « oui » vocal l'exécutera via
    // /api/search (resolvePendingProposal). Honnête si refusée.
    if (/(?:recherche|cherche|météo|meteo|actualit|news|dernière|minuit|soleil)/i.test(t)) {
      externalTurnRef.current = true; // specs/068 : réponse appuyée sur l'extérieur → faits untrusted
      auditTurn({ kind: "tool_call", intent: "web.search", decision: "governed" });
      const prop = await createVoiceProposal("web.search", { query: t.slice(0, 400) });
      speakLocal(prop.ok
        ? `Recherche demandée : ${prop.proposal.summary}. Dites « oui » pour la lancer, « non » pour annuler.`
        : `La recherche n'a pas pu être préparée : ${prop.reason}.`);
      return true;
    }

    // 6bis. Outils dev bornés (specs/062) : statut git / schéma SQL du
    // workspace projet — lectures auto `project:read`, jamais d'exécution.
    if (/(?:statut\s+)?git|d[ée]p[ôo]t|branche|commit/i.test(t) && /projet|workspace|git/i.test(t)) {
      auditTurn({ kind: "tool_call", intent: "dev.git.status", decision: "local" });
      speakLocal(await executeVoiceRead("dev.git.status"));
      return true;
    }
    if (/(?:tables?|sch[ée]ma|base de donn[ée]es|sql)\b/i.test(t) && /projet|workspace|base/i.test(t)) {
      auditTurn({ kind: "tool_call", intent: "dev.db.schema", decision: "local" });
      speakLocal(await executeVoiceRead("dev.db.schema"));
      return true;
    }

    // 6ter. Cycle de vie des environnements (specs/062 T015) : « lance /
    // démarre / arrête les environnements (du projet X) » → proposition
    // #09 `dev.envs.action` — jamais d'exécution sans « oui ».
    const ENVS_M = t.match(/(?:lance|d[ée]marre|arr[êe]te|stoppe|relance|restart)\w*\s+(?:les\s+|des\s+|mes\s+)?environnements?\b(.*)/i);
    if (ENVS_M) {
      const action = /arr[êe]te|stoppe/i.test(t) ? "down" : /relance|restart/i.test(t) ? "restart" : "up";
      const pname = ENVS_M[1].replace(/^(?:\s*(?:du|de|des|le|la|les|mon|ma|mes|projet|workspace|atelier))+\s*/i, "").replace(/[.!?]+$/, "").trim();
      const pid = await resolveProjectId(pname);
      auditTurn({ kind: "tool_call", intent: "dev.envs.action", decision: "governed" });
      if (!pid) {
        speakLocal("Je ne connais pas cet espace projet — ouvrez l'application Dev pour choisir le projet, ou nommez-le exactement.");
      } else {
        const prop = await createVoiceProposal("dev.envs.action", { project: pid, action });
        speakLocal(prop.ok
          ? `Action proposée : docker compose ${action} sur l'espace projet. Dites « oui » pour exécuter, « non » pour annuler.`
          : `La proposition n'a pas pu être préparée : ${prop.reason}.`);
      }
      return true;
    }

    // 6quater. Skills AIDF (specs/064) : « quel skill pour X », « skills pour X ».
    const SKILL_M = t.match(/(?:skill|savoir[- ]faire|comp[ée]tence)\w*\s+(?:pour|sur|de|concernant)\s+(.+)/i);
    if (SKILL_M && /skill|savoir/i.test(t)) {
      auditTurn({ kind: "tool_call", intent: "skill.search", decision: "local" });
      speakLocal(await executeVoiceRead("skill.search", { q: SKILL_M[1].slice(0, 200) }));
      return true;
    }

    // 6quinquies. Catalogue consultable (specs/072 FR-007) : « que sais-tu
    // faire ? », « que peux-tu faire sur le CRM ? » → réponse depuis le
    // registre réel (catalog-audit), zéro invention.
    if (/(?:que|quoi|qu'est-ce que).{0,30}(?:sais|peux|saurais|est-ce que tu peux).{0,20}faire|catalogue d'actions|actions? vocales?\b/i.test(t)) {
      const appId = findAppId(t);
      auditTurn({ kind: "tool_call", intent: "catalog.describe", decision: "local" });
      speakLocal(describeAppActions(appId ?? "all"));
      return true;
    }

    // 7. Intents métier du registre des apps (Phase 6 + specs/072) :
    // lectures auto-approuvées (`*:read` + audit) ; écritures → #09.
    const WRITE_VERB = /(?:cr[eé]e|ajoute|ajouter|planifie|enregistre|envo[ie]|r[eé]ponds|note|saisis)/i;
    // specs/072 — verbe d'écriture FORT pour les domaines où le nom est un
    // nom (notes/fichiers/projets) : « montre mes notes » ne doit PAS
    // déclencher note.create (« note » est aussi un nom).
    const STRONG_WRITE = /(?:cr[eé]e|ajoute|ajouter|[ée]cri(?:s|re|vez|vez)?|enregistre|nouvelle?|g[ée]n[èe]re|fais)\b/i;
    const METIER: [RegExp, string][] = [
      [/agenda|calendrier|rendez[- ]?vous/i, "calendar"],
      [/\bmails?\b|messagerie|courriel|bo[iî]te/i, "mail"],
      [/\bcrm\b|contacts?|pipeline|clients?\b/i, "crm"],
      [/factures?|erp|finances?|devis|paiements?/i, "erp"],
      [/notifications?|alertes?/i, "notif"],
      [/\bnotes?\b|bloc[- ]?notes?|memos?\b/i, "note"],
      [/\bfichiers?\b|artefacts?\b/i, "file"],
      [/\bespaces?\b|workspaces?\b/i, "workspace"],
      [/\bdiagrammes?\b/i, "diagram"],
      [/\bmaquettes?\b/i, "mockup"],
    ];
    // Garde anti-faux-positif : une LECTURE métier exige un signal de
    // demande (question, verbe d'action, « ? ») — sinon « Jérémy est un
    // client » déclenchait le pipeline CRM à tort.
    const asksForInfo = /\?|(?:^|\s)(?:liste|lister|montre|affiche|combien|résume|quels?|quelles?|quel|donne|check|lis|lire|regarde|état|statut|santé)\b/i.test(t);
    const domain = METIER.find(([re]) => re.test(t))?.[1];
    // specs/072 — domaines dont le nom est aussi un nom courant : le verbe
    // d'écriture doit être FORT (« crée/écris/enregistre »), sinon « montre
    // mes notes » déclencherait note.create à tort.
    const STRONG_DOMAINS = new Set(["note", "file", "workspace", "diagram", "mockup"]);
    const writeVerb = domain && STRONG_DOMAINS.has(domain) ? STRONG_WRITE : WRITE_VERB;
    const READ_ACTION: Record<string, string> = {
      calendar: "calendar.list", mail: "mail.list", crm: "crm.pipeline.summary",
      erp: "erp.finance.summary", notif: "notif.list",
      note: "note.list", file: "files.list", workspace: "workspace.list",
      diagram: "diagram.list", mockup: "mockup.list",
    };
    const WRITE_ACTION: Record<string, string> = {
      calendar: "calendar.event.create", mail: "mail.reply", crm: "crm.contact.create",
      note: "note.create", file: "file.write", workspace: "project.create",
    };
    if (domain && (writeVerb.test(t) || asksForInfo)) {
      const isWrite = writeVerb.test(t);
      const actionId = isWrite ? (WRITE_ACTION[domain] ?? null) : (READ_ACTION[domain] ?? null);
      if (isWrite && !WRITE_ACTION[domain]) {
        // Pas d'écriture déclarée pour ce domaine — honnêteté, pas de repli.
        auditTurn({ kind: "tool_call", intent: `${domain}.write`, decision: "rejected" });
        speakLocal(`Je ne sais pas encore écrire dans cette application à la voix — je peux seulement la lire.`);
        return true;
      }
      if (actionId) {
        auditTurn({ kind: "tool_call", intent: actionId, decision: isWrite ? "governed" : "local" });
        if (isWrite) {
          // Extraction minimaliste des paramètres — le catalogue borne ;
          // un paramètre manquant tombera en clarification #09 honnête.
          // Extraction : on retire verbe + déterminants (« crée un nouveau
          // client » → « client ») — le nom propre réel reste difficile à
          // extraire sans NER ; le #09 affiche les paramètres exacts pour
          // que l'utilisateur vérifie avant de dire « oui ».
          const title = t.replace(writeVerb, "")
            .replace(/^(?:\s*(?:un|une|le|la|les|des|du|de|nouveau|nouvelle|nouvel|mon|ma|mes|dans|pour|avec|au|aux|à|ce|cette|son|sa|ses|une?|des?|le|la)) +/gi, "")
            .replace(/[.!?]+$/, "").trim().slice(0, 200) || t.slice(0, 200);
          const params: Record<string, string> = domain === "calendar"
            ? { title: title || "Rendez-vous", start: new Date(Date.now() + 86400_000).toISOString().slice(0, 16) }
            : domain === "crm" ? { name: title || "Contact" }
            : domain === "note" || domain === "file" ? { title, content: title }
            : domain === "workspace" ? { name: title || "Nouveau projet" }
            : { messageId: "", text: title };
          const prop = await createVoiceProposal(actionId, params);
          speakLocal(prop.ok
            ? `Action proposée : ${prop.proposal.summary}. Dites « oui » pour exécuter, « non » pour annuler.`
            : `L'action n'a pas pu être préparée : ${prop.reason}.`);
        } else {
          speakLocal(await executeVoiceRead(actionId));
        }
        return true;
      }
    }

    // 8. Cascade locale sans LLM.
    const local = resolveLocal(t, { userName, now: new Date(now) });
    if (local) {
      speakLocal(local);
      return true;
    }
    return false;
  }, [principalLabel, speakLocal, decidePendingProposal, findAppId, openInternalApp, closeInternalApp, auditTurn, createVoiceProposal, resolveProjectId, reportFailure, runBriefingVoice, stopSpeech]);

  /**
   * Appel d'outil du modèle (function_call realtime) → toolcall-bridge.
   * Protocole Realtime : après un function_call, le client DOIT répondre par
   * `function_call_output` + `response.create`, sinon le tour reste ouvert.
   *   local    → exécution immédiate (mémoire KV), résultat rendu au modèle ;
   *   governed → proposition #09 AFFICHÉE, jamais exécutée — le modèle reçoit
   *              un résultat honnête « en attente de validation » ;
   *   declared → « pas encore câblé » ; rejected → raison du refus.
   */
  /**
   * Cerveau configuré (Réglages → Modèle converse) via la route gouvernée
   * /api/brain/ollama — utilisé par chat.local, system.info et la saisie
   * texte. Refus honnête, jamais de repli silencieux.
   */
  const answerViaBrain = useCallback(async (text: string): Promise<string> => {
    try {
      const converse = useOS.getState().settings.brainModels?.converse;
      const res = await fetch("/api/brain/ollama", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // T021 — borne dure : un cerveau bloqué ne fige jamais le tour.
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          system: "Tu es Kelyos, tu es le clone numérique de Jérémy, pas un secrétaire générique. Réponds en français, en 3 phrases maximum, ton direct et chaleureux et rigolo.",
          prompt: text,
          role: "converse",
          model: converse || undefined,
        }),
      });
      // runGuarded enveloppe : { ok:true, data:{ text, model, source } }.
      const env = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { text?: string }; error?: { message?: string }; message?: string }
        | null;
      const answer = env?.data?.text;
      if (!res.ok || !env?.ok || !answer) {
        return `cerveau injoignable (${env?.error?.message ?? env?.message ?? `HTTP ${res.status}`})`;
      }
      return answer.slice(0, 1200);
    } catch {
      return "cerveau injoignable";
    }
  }, []);

  /**
   * specs/071 T016 — passage « oralise » niveau 2 (FR-008) : réponse
   * plus longue que le budget de parole → reformulation LLM bornée
   * (≤ 4 phrases) pour la SYNTÈSE seule ; le texte intégral reste
   * affiché. Échec → on parle le texte complet (jamais de silence).
   */
  const oralizeViaBrain = useCallback(async (full: string): Promise<string | null> => {
    try {
      const { system, prompt } = buildOralizePrompt(full);
      const converse = useOS.getState().settings.brainModels?.converse;
      const res = await fetch("/api/brain/ollama", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ system, prompt, role: "converse", model: converse || undefined }),
      });
      const env = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { text?: string } }
        | null;
      const text = env?.data?.text?.trim();
      return res.ok && env?.ok && text ? text.slice(0, 700) : null;
    } catch {
      return null;
    }
  }, []);

  /** Parole d'une réponse cerveau : oralise si > budget, affiche toujours l'intégral. */
  const speakBrainAnswer = useCallback(async (full: string) => {
    let spoken = full;
    if (needsOralizeLlm(full)) {
      const oral = await oralizeViaBrain(full);
      if (oral) spoken = oral;
    }
    speakLocal(spoken, full);
  }, [oralizeViaBrain, speakLocal]);

  /**
   * specs/071 T009 — méta-cognition bornée (FR-003) : demande
   * multi-étapes → décomposition en sous-buts, chaque étape rejouée
   * dans le pipeline gouverné et journalisée (`meta.step.N`). Les
   * étapes non gérées localement sont regroupées et répondues une
   * seule fois par le cerveau. Profondeur 1 : une étape n'est jamais
   * re-planifiée (pas de récursion de plan).
   */
  const runMetaPlan = useCallback(async (text: string): Promise<boolean> => {
    if (metaDepthRef.current > 0 || !detectMultiStep(text)) return false;
    const steps = splitVoiceSteps(text);
    if (steps.length < 2) return false;
    metaDepthRef.current += 1;
    try {
      auditTurn({ kind: "tool_call", intent: "router:meta.plan", decision: `steps:${steps.length}` });
      setTranscript((tr) => `${tr}\n[Plan vocal : ${steps.length} étapes]`);
      const leftovers: string[] = [];
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        auditTurn({ kind: "tool_call", intent: `meta.step.${i + 1}`, decision: step.slice(0, 40) });
        const ok = await handleUserTranscript(step); // ordonné : chaque étape finit avant la suivante
        if (!ok) leftovers.push(step);
      }
      if (leftovers.length) {
        auditTurn({ kind: "tool_call", intent: "router:meta.plan", decision: "leftovers:brain" });
        const ans = await answerViaBrain(leftovers.join(" puis "));
        await speakBrainAnswer(ans);
      }
      return true;
    } finally {
      metaDepthRef.current -= 1;
    }
  }, [auditTurn, handleUserTranscript, answerViaBrain, speakBrainAnswer]);

  /**
   * STT-first : transcrit l'utterance PCM via le STT local (VoiceStudio) puis route le texte
   * dans le pipeline (consentement → mémoire → app.open → cascade locale →
   * cerveau). Si la STT échoue ou ne rend rien, on REPREND le modèle audio
   * en repli honnête (response.create) — jamais de silence.
   */
  const runSttTurn = useCallback(async () => {
    const chunks = utterPcmRef.current;
    utterPcmRef.current = [];
    if (!chunks.length) return;
    let total = 0;
    for (const c of chunks) total += c.length;
    const pcm = new Int16Array(total);
    let off = 0;
    for (const c of chunks) { pcm.set(c, off); off += c.length; }
    let text = "";
    try {
      // Le STT peut être encore en chauffe au démarrage (503) : une
      // micro-retry avant de dégrader vers le modèle audio (hallucine).
      for (let attempt = 0; attempt < 2 && !text; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 1500));
        // T021 — borne dure : un STT bloqué ne fige jamais le tour.
        const r = await fetch("/api/voice/transcribe", {
          method: "POST",
          body: pcmToWav(pcm),
          signal: AbortSignal.timeout(30000),
        });
        // runGuarded enveloppe : { ok:true, data:{ text } }.
        const body = (await r.json().catch(() => null)) as { ok?: boolean; data?: { text?: string } } | null;
        if (r.ok && body?.ok) text = (body.data?.text ?? "").trim();
        else if (r.status !== 503) break; // erreur franche → repli immédiat
      }
    } catch { /* STT injoignable → repli modèle */ }
    if (!text) {
      // T018 (FR-005/FR-009) — STT indisponible : nommé UNE fois, avec
      // action corrective ; le repli modèle audio reste annoncé, jamais
      // de repli silencieux.
      if (!sttWarnedRef.current) {
        sttWarnedRef.current = true;
        setError("Reconnaissance vocale indisponible — vérifiez le backend VoiceStudio (:3900) ou KELYOS_STT_URL. Repli sur le modèle audio.");
        auditTurn({ kind: "error", decision: "stt-unavailable" });
      }
      // Repli : le modèle audio répond à l'audio brut (dégradé, pas muet).
      const fsmEnd = fsmRef.current;
      if (fsmEnd === "thinking" || fsmEnd === "listening" || fsmEnd === "interrupted") {
        sendJson({ type: "response.create" });
      }
      return;
    }
    setHeard(text);
    heardRef.current = text;
    setTurnHeard(text);
    setTurnReply("");
    turnReplyRef.current = "";
    externalTurnRef.current = false; // specs/068 : nouveau tour → source externe réinitialisée
    auditTurn({ kind: "utterance", excerpt: text.slice(0, 160) });
    const handled = await handleUserTranscript(text);
    if (!handled) {
      // T009 (FR-003) — multi-étapes : plan vocal journalisé, chaque
      // étape rejouée dans le pipeline gouverné.
      if (!(await runMetaPlan(text))) {
        // T019 (FR-006) — accusé parlé pendant l'appel cerveau (chemin
        // lent) ; les intents locaux répondent en <1,5 s sans doubler
        // la voix. L'orbe « thinking » + la question affichée sont
        // l'accusé visuel dès la réception de la transcription.
        speakLocal("J'écoute, je réfléchis…");
        const ans = await answerViaBrain(text);
        await speakBrainAnswer(ans);
        extractAfterTurn(text, ans);
      }
    }
  }, [sendJson, handleUserTranscript, answerViaBrain, speakLocal, speakBrainAnswer, runMetaPlan, auditTurn, extractAfterTurn]);

  /** Question tapée : même pipeline que la voix (cascade → cerveau → TTS). */
  const askText = useCallback(
    async (text: string) => {
      const q = text.trim();
      if (!q) return;
      heardRef.current = q;
      setHeard(q);
      setTurnHeard(q);
      setTurnReply("");
      turnReplyRef.current = "";
      externalTurnRef.current = false;
      auditTurn({ kind: "utterance", excerpt: q.slice(0, 160) });
      const handled = await handleUserTranscript(q);
      if (!handled && !(await runMetaPlan(q))) {
        const ans = await answerViaBrain(q);
        await speakBrainAnswer(ans);
        extractAfterTurn(q, ans);
      }
    },
    [handleUserTranscript, answerViaBrain, speakBrainAnswer, runMetaPlan, auditTurn, extractAfterTurn],
  );

  const handleToolCall = useCallback(async (msg: unknown) => {
    const call = parseFunctionCallEvent(msg);
    if (!call) return;
    // B1 (audit) : TOUT le dispatch sous garde — une exception ne doit
    // JAMAIS laisser le function_call ouvert (session muette : le modèle
    // attend une réponse qui ne vient pas). Le catch final répond au
    // modèle pour clore le tour et le journalise honnêtement.
    try {
    const decision = decideToolCall(call);
    // T024 — le appel d'outil et son verdict entrent au journal (intent +
    // décision, jamais les arguments ni le résultat).
    auditTurn({
      kind: "tool_call",
      intent: decision.tool?.id ?? call.name,
      decision: decision.kind,
    });
    const now = Date.now();
    const kv = memoryKvRef.current!;
    let output: string;
    // T023 : une intention qui produit un verdict (local/governed/declared)
    // solde sa clarification ; un rejet peut au contraire l'ouvrir.
    if (decision.kind !== "rejected") clarifRef.current = clarificationSettled(clarifRef.current, decision.tool.id);
    if (decision.kind === "local") {
      const { tool, params } = decision;
      if (tool.id === "memory.remember") {
        kvRemember(kv, params.key, params.value, now);
        output = `Mémorisé : ${params.key} = ${params.value}`;
      } else if (tool.id === "memory.forget") {
        output = kvForget(kv, params.key) ? `Oublié : ${params.key}` : `Rien à oublier pour ${params.key}`;
      } else if (tool.id === "memory.list") {
        const lines = kvList(kv);
        output = lines.length ? `Mémoire : ${lines.slice(0, 8).join(" ; ")}` : "Mémoire vide.";
      } else if (tool.id === "consent.resolve") {
        // Le modèle a entendu le « oui »/« non » — on ne résout QUE la
        // proposition pendante et SEULEMENT si l'approvalId correspond :
        // un consent.resolve inventé sans proposition est ignoré.
        const p = pendingProposalRef.current;
        const d = params.decision === "approve" || params.decision === "deny" ? params.decision : null;
        if (p && d && p.approvalId === params.approvalId) {
          void resolvePendingProposal(d);
          output = `Consentement ${d === "approve" ? "accordé" : "refusé"} pour ${p.intent}.`;
          auditTurn({ kind: "consent", intent: "consent.resolve", decision: d });
        } else {
          output = "Aucune proposition #09 en attente ne correspond — consentement ignoré.";
        }
      } else if (tool.id === "system.info") {
        const v = status?.voice;
        const word = (s?: string) =>
          s === "connected" ? "connecté" : s === "unavailable" ? "indisponible" : s === "declared" ? "non configuré" : (s ?? "inconnu");
        const deg = v?.degraded?.length ? `, dégradés : ${v.degraded.join(", ")}` : "";
        output = `Moteur vocal : llama-server ${word(v?.llamaServer.state)}, Ollama ${word(v?.ollama.state)}${deg}.`;
      } else if (tool.id === "briefing.read" || tool.id === "briefing.generate") {
        // specs/070 — artefact persisté : énonciation exacte + overlay.
        output = await runBriefingVoice(tool.id === "briefing.generate", params.kind);
      } else if (tool.id === "chat.local") {
        // Conversation réelle : le texte part au cerveau configuré
        // (Réglages → modèle converse) — la réponse revient au modèle qui
        // la reformule puis elle est parlée par la voix TTS.
        output = await answerViaBrain(params.text ?? "");
      } else if (tool.id === "app.open") {
        // Application INTERNE du bureau : résolution contre APP_MAP,
        // ouverture immédiate — pas de proposition #09 (zéro risque).
        const appId = findAppId(params.app ?? "");
        output = appId
          ? openInternalApp(appId)
          : `Application interne inconnue : « ${params.app} ». Connues : ${Object.values(APP_MAP).map((m) => m.name).join(", ")}.`;
      } else if (tool.id === "app.close") {
        const appId = findAppId(params.app ?? "");
        output = appId
          ? closeInternalApp(appId)
          : `Application interne inconnue : « ${params.app} ».`;
      } else if (tool.id === "catalog.describe") {
        // specs/072 FR-007 — « que sais-tu faire ? » : réponse générée
        // depuis le registre réel (catalog-audit), jamais inventée.
        const raw = (params.app ?? "").trim();
        const appId = raw ? findAppId(raw) : null;
        output = describeAppActions(appId ?? (raw && !/tous|toutes|global/i.test(raw) ? raw.toLowerCase() : "all"));
      } else if (tool.id.startsWith("atelier.") && tool.status === "local") {
        // specs/069 US6 — lectures Atelier : le serveur répond en
        // phrases FAITES (étape courante, artefacts, blocages mesurés).
        try {
          const vres = await fetch("/api/atelier/voice", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ intent: tool.id, params }),
          });
          const vdata = (await vres.json().catch(() => null)) as { ok?: boolean; data?: { spoken?: string }; error?: { message?: string } } | null;
          if (!vres.ok || !vdata?.ok) {
            reportFailure("route_error", "/api/atelier/voice", vdata?.error?.message ?? `HTTP ${vres.status}`);
            // specs/072 FR-005 — ambiguïté projet → question de clarification
            // avec noms réels (déjà posée par armAmbiguity via speakLocal).
            if (armAmbiguity(tool.id, params, vdata?.error?.message)) {
              output = "Une question de clarification a été posée à l'utilisateur — attends sa réponse, ne réponds rien d'autre.";
            } else {
              output = `Je n'ai pas pu consulter l'Atelier : ${vdata?.error?.message ?? `erreur ${vres.status}`}.`;
            }
          } else {
            output = vdata.data?.spoken ?? "Réponse Atelier vide.";
          }
        } catch {
          output = "Le service Atelier est injoignable.";
        }
      } else if (appAction(tool.id)?.access === "read") {
        // Phase 6 — lecture métier auto-approuvée sous scope `*:read`
        // (décision propriétaire 16/11) : la route applique les portées,
        // le client résume. Journalisée par l'audit tool_call amont.
        output = await executeVoiceRead(tool.id, params);
      } else {
        output = `${tool.id} : exécution locale non gérée par ce client.`;
      }
    } else if (decision.kind === "governed") {
      // Le modèle confond souvent app INTERNE et app EXTERNE : « ouvre ma
      // messagerie » devient os.app.open (exigerait os:execute, absent de la
      // session démo → échec en boucle). Si le nom résout une app du bureau,
      // on l'ouvre directement — c'est un fenêtre, pas une action OS.
      const inner = decision.tool.id === "os.app.open" ? findAppId(decision.params.app ?? "") : null;
      if (inner) {
        output = openInternalApp(inner);
      } else {
        // Vraie proposition #09 : mission kernel + approbation pending.
        // Le modèle est instruit de demander le consentement (« oui »/« non ») ;
        // handleUserTranscript capte la réponse et appelle l'endpoint decision.
        setTranscript((tr) => `${tr}\n[Proposition #09 créée — en attente de consentement] ${decision.proposal.summary}`);
        const prop = await createVoiceProposal(decision.tool.id, decision.params);
        if (!prop.ok) reportFailure("proposal_failed", decision.tool.id, prop.reason);
        output = prop.ok
          ? `Proposition #09 créée pour ${decision.proposal.summary} (approvalId=${prop.proposal.approvalId}). Dis à l'utilisateur qu'elle attend son approbation : s'il dit « oui », appelle consent.resolve avec decision="approve" et cet approvalId ; s'il dit « non », decision="deny". Ne l'exécute pas toi-même.`
          : `La proposition #09 pour ${decision.proposal.summary} a été refusée : ${prop.reason}. Dis-le honnêtement à l'utilisateur — ne prétends pas que l'action est en attente.`;
      }
    } else if (decision.kind === "declared") {
      reportFailure("declared_intent", decision.tool.id);
      output = `${decision.tool.id} est déclaré mais son exécution n'est pas encore câblée.`;
    } else {
      // T023 — clarification bornée : un paramètre manquant/invalide n'est
      // PAS un refus sec tant que la borne de 5 questions n'est pas atteinte.
      // Le modèle reçoit la question à poser (champ nommé) ; l'écran montre
      // « clarification N/5 — champ ». Au-delà : abandon honnête, jamais de
      // boucle muette ni de valeur devinée.
      const { step, next } = decision.tool && decision.failure
        ? nextClarificationStep(clarifRef.current, decision.tool, decision.failure)
        : { step: { action: "reject" as const, reason: decision.reason }, next: null };
      clarifRef.current = next;
      if (step.action === "ask") {
        output = `${step.question} (précision ${step.asked}/${CLARIFICATION_MAX_QUESTIONS})`;
        setTranscript((tr) => `${tr}\n[Clarification ${step.asked}/${CLARIFICATION_MAX_QUESTIONS} — ${step.field || "paramètre"}] ${step.question}`);
        auditTurn({ kind: "clarification", intent: decision.tool?.id, decision: "ask", field: step.field });
      } else if (step.action === "exhausted") {
        reportFailure("rejected_intent", decision.tool?.id ?? call.name, step.reason);
        output = `${step.reason}. Dis à l'utilisateur que tu abandonnes cette demande — ne devine aucune valeur.`;
        setTranscript((tr) => `${tr}\n[Abandon — ${step.reason}]`);
        auditTurn({ kind: "clarification", intent: decision.tool?.id, decision: "exhausted", field: decision.failure?.field });
      } else {
        // Vrai rejet (hors catalogue ou validation sans clarification possible)
        // → journal FR-015 ; une clarification « ask » n'est PAS un échec.
        reportFailure("rejected_intent", decision.tool?.id ?? call.name, decision.reason);
        output = `Appel refusé : ${decision.reason}`;
        setTranscript((tr) => `${tr}\n[Appel vocal refusé : ${decision.reason}]`);
      }
    }
    // Réponse au modèle pour clore le function_call (sinon le tour reste ouvert).
    if (call.callId) {
      sendJson({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: call.callId, output },
      });
      sendJson({ type: "response.create" });
    } else {
      // Sans call_id impossible de répondre au bon appel — on parle le résultat.
      speakLocal(output);
    }
    } catch (err) {
      // Secours systématique : le function_call_output part QUAND MÊME —
      // sinon le tour reste ouvert indéfiniment et Kelyos se tait sans
      // explication (cause racine des E2E « session muette »).
      reportFailure("tool_exception", call.name, err instanceof Error ? err.message : String(err));
      auditTurn({ kind: "error", decision: "tool-exception" });
      const fallback = "Erreur interne pendant le traitement — l'action n'a pas été exécutée. Dis-le honnêtement à l'utilisateur.";
      if (call.callId) {
        sendJson({
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: call.callId, output: fallback },
        });
        sendJson({ type: "response.create" });
      } else {
        speakLocal(fallback);
      }
    }
  }, [speakLocal, sendJson, createVoiceProposal, resolvePendingProposal, auditTurn, reportFailure, status, answerViaBrain, findAppId, openInternalApp, closeInternalApp, runBriefingVoice, armAmbiguity]);

  const endServerSession = useCallback(() => {
    if (sessionIdRef.current) {
      const id = sessionIdRef.current;
      sessionIdRef.current = null;
      void fetch(`/api/voice/session?id=${id}`, { method: "DELETE" }).catch(() => {});
    }
  }, []);

  const teardown = useCallback(async () => {
    stopAllPlayback();
    try { workletRef.current?.disconnect(); } catch { /* noop */ }
    try { sourceRef.current?.disconnect(); } catch { /* noop */ }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    workletRef.current = null;
    sourceRef.current = null;
    try { wsRef.current?.close(); } catch { /* noop */ }
    wsRef.current = null;
    setWsOpen(false);
    // Libère aussi les AudioContexts — sinon ils survivent à la session.
    try { void audioCtxRef.current?.close(); } catch { /* noop */ }
    try { void playCtxRef.current?.close(); } catch { /* noop */ }
    audioCtxRef.current = null;
    playCtxRef.current = null;
    nextPlayTime.current = 0;
    endServerSession();
    vadRef.current?.reset();
    clearExpected(expectedCtxRef.current);
    pendingProposalRef.current = null;
    reinforcedArmedRef.current = false;
    sessionConfiguredRef.current = false;
    // Nouvelle session → on re-interroge le brief : la ROUTE tranche
    // (alreadySpoken du jour, opt-out, faits) — jamais de répétition côté client.
    briefRequestedRef.current = false;
    clarifRef.current = null; // clarification éphémère : perdue à la session, comme prévu (051 D-3)
    vadSpeech.current = { active: false, hotFrames: 0, coldFrames: 0, silentMs: 0 };
    preroll.current = [];
    ttsWarnedRef.current = false;
    activeRespRef.current = null;
    setPtt(false);
    pttRef.current = false;
    setVadReady(false);
    // teardown = RESET, pas fin de session : « ended » est terminal dans la
    // FSM et rendrait toute session suivante muette (start rejeté → plus
    // jamais de response.create). On revient à « idle » — état de départ
    // honnête d'une NOUVELLE session. « ended » reste réservé à l'événement
    // « end » de la FSM.
    fsmRef.current = "idle";
    setFsm("idle");
    useVoiceOrb.getState().setOrbState("idle");
    useVoiceOrb.getState().setVolume(0);
  }, [stopAllPlayback, endServerSession]);

  // Statut moteurs + VAD au MONTRAGE — le composant est toujours monté par
  // MenuBar : le moteur survit à l'ouverture/fermeture du panneau (orb).
  // Le statut est RE-sondé toutes les 5 s : une session ouverte après le
  // specs/070 — briefing de lancement : l'artefact PERSISTÉ du jour est
  // lu (GET today) ; s'il n'existe pas, POST auto — la contrainte SQL
  // `voice_briefings_auto_dedup` garantit UN SEUL auto/jour/kind même si
  // le composant est remonté ou deux onglets courent. Fini le briefing
  // régénéré à chaque montage. Le débriefing suit la même règle mais ne
  // se déclenche qu'après l'heure de coupure (`pastCutoff` serveur) —
  // briefing prioritaire si les deux manquent (research R-5).
  const greetedRef = useRef(false);
  useEffect(() => {
    // Sans `voice:read`, la lecture `/today` répondrait 403 à CHAQUE montage
    // (bruit console mesuré sur les E2E à portées réduites) : on ne sonde pas.
    if (greetedRef.current || !principalLabel || !voiceScopes.includes("voice:read")) return;
    greetedRef.current = true;
    const canWrite = voiceScopes.includes("voice:write");
    void (async () => {
      // `present` distingue « artefact créé à l'instant » (1er lancement
      // du jour → on l'ouvre et on le prononce) d'un artefact DÉJÀ là
      // (rechargement dans la journée → on le référence sans modal ni
      // re-lecture : sinon chaque lancement rejoue le briefing et bloque
      // le bureau — mesuré sur les E2E, l'overlay interceptait le dock).
      const present = (rec: { id: string; spoken?: string } | null | undefined, isNew: boolean) => {
        if (!rec) return false;
        useBriefing.getState().setCurrent(rec.id);
        if (!isNew || !rec.spoken) return false;
        useBriefing.getState().setOpen(true);
        speakLocal(rec.spoken);
        return true;
      };
      const ensure = async (kind: "briefing" | "debriefing"): Promise<boolean> => {
        try {
          const t = await fetch(`/api/voice/briefings/today?kind=${kind}`);
          const tj = (await t.json().catch(() => null)) as
            | { data?: { briefing?: { id: string; spoken?: string } | null; pastCutoff?: boolean } }
            | null;
          // 401/403 = session sans portée voix : la feature est indisponible,
          // on ne tente PAS le POST (évite des 403 en console à chaque montage).
          if (!t.ok) return false;
          const rec = tj?.data?.briefing;
          if (rec) return present(rec, false); // déjà persisté : référencé, pas représenté
          if (kind === "debriefing" && tj?.data?.pastCutoff === false) return false; // avant coupure : pas d'auto
          if (!canWrite) return false; // lecture seule : jamais de POST → pas de 403
          const r = await fetch("/api/voice/briefings", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ kind }),
          });
          if (r.status === 409) {
            // Un pair a gagné la course : l'artefact existe, on ne le représente pas.
            const t2 = await fetch(`/api/voice/briefings/today?kind=${kind}`);
            const tj2 = (await t2.json().catch(() => null)) as { data?: { briefing?: { id: string; spoken?: string } | null } } | null;
            return present(tj2?.data?.briefing, false);
          }
          const body = (await r.json().catch(() => null)) as { data?: { briefing?: { id: string; spoken?: string; status?: string } } } | null;
          return present(body?.data?.briefing, true);
        } catch { return false; /* jamais de blocage au lancement */ }
      };
      // Briefing d'abord ; débriefing seulement si l'heure de coupure est passée.
      const done = await ensure("briefing");
      void ensure("debriefing"); // non bloquant : le briefing passe avant
      void done;
    })();
  }, [principalLabel, speakLocal, voiceScopes]);

  // montage (401 → login) ou un moteur démarré plus tard doit être vu —
  // sinon enginesReady restait figé à faux et le micro ne faisait rien.
  useEffect(() => {
    let cancelled = false;
    // Sans `voice:read`, `/api/voice/status` répond 403 — et le polling 5 s
    // allumait une erreur console par tick (mesuré : workspace-root.spec).
    // On nomme le manque sans jamais appeler : zéro bruit, même message.
    if (!voiceScopes.includes("voice:read")) {
      setStatusError("Session requise pour la voix — connectez-vous ou activez la démo via le menu session (en haut à droite).");
      return;
    }
    const refreshStatus = () => {
      fetch("/api/voice/status")
        .then(async (r) => {
          const body = (await r.json()) as StatusPayload & { error?: { message?: string } };
          if (cancelled) return;
          if (!r.ok || body.ok !== true) {
            // 401/403 = pas de session (ou portée manquante) : le message brut
            // « HTTP 401 » ne dit pas quoi faire — on nomme l'action exacte.
            setStatusError(
              r.status === 401 || r.status === 403
                ? "Session requise pour la voix — connectez-vous ou activez la démo via le menu session (en haut à droite)."
                : (body.error?.message ?? `HTTP ${r.status}`),
            );
            return;
          }
          setStatus(body);
          setStatusError(null);
        })
        .catch((e) => !cancelled && setStatusError(e instanceof Error ? e.message : "statut injoignable"));
    };
    refreshStatus();
    const statusTimer = setInterval(refreshStatus, 5000);

    // VAD Silero — chargé une fois, indépendant de la session vocale.
    const vad = new SileroVad();
    vadRef.current = vad;
    vad.load()
      .then(() => !cancelled && setVadReady(true))
      .catch(() => !cancelled && setError("VAD Silero indisponible — push-to-talk seulement"));

    // Autoplay policy : tout geste utilisateur réveille les AudioContexts
    // suspendus (capture micro + lecture) — filet de sécurité si la reprise
    // à la création a été refusée faute d'activation transitoire.
    const onGesture = () => resumeAudio();
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("keydown", onGesture);

    return () => {
      cancelled = true;
      clearInterval(statusTimer);
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
      void teardown();
    };
  }, [teardown, resumeAudio, voiceScopes]);

  /**
   * Cœur de la boucle : appelé pour chaque chunk PCM16 16 kHz du micro.
   * VAD → décision d'envoi / barge-in / fin de tour.
   */
  const processMicChunk = useCallback(async (pcm: Int16Array) => {
    if (vadBusy.current) return;
    // Micro coupé ou écoute continue désactivée sans PTT → on jette le chunk.
    if (mutedRef.current || (!continuousRef.current && !pttRef.current)) return;
    // STT-first : on conserve le PCM de l'utterance pour la transcription
    // STT (VoiceStudio) — le modèle audio ne fait plus que de repli si la STT échoue.
    utterPcmRef.current.push(pcm.slice());
    // ~15 s max : whisper-medium sur CPU timeout au-delà — des utterances
    // longues faisaient échouer la STT (→ repli audio = hallucinations)
    // et donnaient l'impression que le système « s'épuise ».
    if (utterPcmRef.current.length > 150) utterPcmRef.current.shift();
    const vad = vadRef.current;
    if (!vad?.ready) {
      if (!vadNoReadyDbg.current) { vadNoReadyDbg.current = true; dbg("vad-not-ready"); }
      // Repli PTT sans VAD : on relaie l'audio brut, la décision
      // début/fin appartient au push-to-talk.
      if (pttRef.current) {
        sendJson({ type: "input_audio_buffer.append", audio: bytesToBase64(new Uint8Array(pcm.buffer)) });
        audioSentRef.current = true;
      }
      return;
    }
    vadBusy.current = true;
    try {
      const probs = await vad.pushAsync(pcm);
      if (probs.length === 0) return;
      if (!vadLiveDbg.current) { vadLiveDbg.current = true; dbg("vad-live"); }
      // DIAG : niveau micro réel + probabilité VAD max — distingue
      // « micro muet » (rms≈0) de « parole non détectée » (rms haut, prob basse).
      const ast = audioStats.current;
      ast.chunks += 1;
      let sum = 0;
      for (let i = 0; i < pcm.length; i += 16) { const v = pcm[i] / 0x8000; sum += v * v; }
      const rms = Math.sqrt(sum / Math.ceil(pcm.length / 16));
      if (rms > ast.maxRms) ast.maxRms = rms;
      const mp = Math.max(...probs);
      if (mp > ast.maxProb) ast.maxProb = mp;
      if (ast.chunks % 50 === 0) {
        dbg(`audio rms=${ast.maxRms.toFixed(4)} prob=${ast.maxProb.toFixed(3)}`);
        ast.maxRms = 0; ast.maxProb = 0;
      }
      // Barge-in possible pendant `speaking` ET `thinking` : une réponse
      // est en vol dans les deux cas — il faut response.cancel sinon le
      // serveur rejette le response.create suivant ("active response").
      const fsmNow = fsmRef.current;
      const interruptible = fsmNow === "speaking" || fsmNow === "thinking";
      const avg = probs.reduce((a, b) => a + b, 0) / probs.length;
      const st = vadSpeech.current;

      if (!st.active) {
        // Détection de début de parole.
        if (avg >= (interruptible ? BARGE_PROB : START_PROB)) {
          st.hotFrames += probs.length;
          if (st.hotFrames >= (interruptible ? BARGE_FRAMES : START_FRAMES)) {
            st.active = true;
            st.silentMs = 0;
            // STT : on ne garde que ~2 s d'historique (pré-enroulé + attaque)
            // — le reste est du silence ambiant qui polluerait Whisper.
            utterPcmRef.current = utterPcmRef.current.slice(-20);
            // Nouveau tour utilisateur : la réponse affichée/précédente
            // s'efface — sinon les tours s'accumulent indéfiniment.
            setTurnReply("");
            turnReplyRef.current = "";
            if (interruptible) {
              // BARGE-IN : on coupe la réponse en cours puis on repart
              // en capture — la parole de l'utilisateur est déjà là.
              sendJson({ type: "response.cancel" });
              activeRespRef.current = null;
              stopAllPlayback();
              applyEvent("barge-in"); // speaking/thinking → interrupted
              vad.reset();
            } else {
              applyEvent("start"); // idle → listening si besoin
            }
            // flush du pré-enroulé (attaque de la parole)
            for (const c of preroll.current) {
              sendJson({ type: "input_audio_buffer.append", audio: bytesToBase64(c) });
            }
            preroll.current = [];
            sendJson({ type: "input_audio_buffer.append", audio: bytesToBase64(new Uint8Array(pcm.buffer)) });
            audioSentRef.current = true;
          }
        } else {
          st.hotFrames = 0;
          // Pré-enroulé : on garde les derniers chunks pour l'attaque.
          preroll.current.push(new Uint8Array(pcm.buffer));
          if (preroll.current.length > PREROLL_CHUNKS) preroll.current.shift();
        }
        return;
      }

      // Parole en cours : on continue d'envoyer + on guette la fin.
      sendJson({ type: "input_audio_buffer.append", audio: bytesToBase64(new Uint8Array(pcm.buffer)) });
      audioSentRef.current = true;
      // Pendant un appui PTT manuel, le VAD ne doit PAS couper le tour :
      // seul le relâchement (pttUp) termine la prise de parole.
      if (!pttRef.current && avg < END_PROB) {
        st.silentMs += probs.length * 32;
        if (st.silentMs >= END_HANGOVER_MS) {
          st.active = false;
          st.silentMs = 0;
          st.hotFrames = 0;
          sendJson({ type: "input_audio_buffer.commit" });
          // STT-first : le tour part en transcription STT → pipeline.
          // Le modèle audio n'est sollicité (response.create) QUE si la STT
          // échoue — plus jamais de réponse improvisée sur de l'audio brut.
          const fsmEnd = fsmRef.current;
          if (fsmEnd === "listening" || fsmEnd === "interrupted") {
            turnStartRef.current = Date.now(); // T024 — début de la latence du tour
            applyEvent("utterance-end"); // → thinking pendant la transcription
            void runSttTurn();
          }
          audioSentRef.current = false;
        }
      } else {
        st.silentMs = 0;
      }
    } finally {
      vadBusy.current = false;
    }
  }, [sendJson, stopAllPlayback, applyEvent, dbg, runSttTurn]);

  const startSession = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    setConnecting(true);
    setError(null);
    setTranscript("");
    setHeard("");
    setPendingLabel(null);
    try {
      const r = await fetch("/api/voice/session", { method: "POST" });
      const body = (await r.json()) as {
        ok?: boolean;
        session?: { id: string; wsUrl: string; expiresAt: string };
        error?: { message?: string };
      };
      if (!r.ok || !body.session) {
        setError(body.error?.message ?? `session refusée (HTTP ${r.status})`);
        return;
      }
      sessionIdRef.current = body.session.id;
      sessionConfiguredRef.current = false; // nouvelle session amont → re-config
      // Défense en profondeur : une session fraîche repart TOUJOURS d'idle —
      // un état résiduel (thinking/speaking/waiting-approval/ended) bloquerait
      // le response.create des commits suivants.
      fsmRef.current = "idle";
      setFsm("idle");
      const ws = new WebSocket(body.session.wsUrl);
      wsRef.current = ws;
      ws.onopen = () => setWsOpen(true);

      ws.onmessage = (ev) => {
        let msg: { type?: string; delta?: string; error?: { message?: string } };
        try { msg = JSON.parse(ev.data as string); } catch { return; }
        switch (msg.type) {
          case "session.created":
          case "session.updated":
            applyEvent("start");
            // Config obligatoire : sans elle le moteur répond en texte
            // seul et en anglais (défauts llama-server). Une seule fois.
            if (!sessionConfiguredRef.current) {
              sessionConfiguredRef.current = true;
              // Instructions injectables (phase 2) : persona + date + mémoire KV.
              sendJson({
                type: "session.update",
                session: {
                  instructions: buildVoiceInstructions({
                    userName: principalLabel ?? undefined,
                    memory: memoryKvRef.current!,
                    // T065 — capacités DÉRIVÉES du catalogue (registre des apps
                    // inclus) : le prompt reflète toujours le réel, jamais une
                    // liste écrite à la main qui dérive (FR-026/028).
                    capabilities: [
                      ...VOICE_CATALOGUE.filter((t) => t.status === "local").map((t) => t.id),
                      ...VOICE_CATALOGUE.filter((t) => t.status === "governed").map((t) => `${t.id} (proposition #09, exécution après « oui »)`),
                    ],
                  }),
                  // Outils déclarés = catalogue fermé uniquement ; le bridge
                  // re-assainit côté serveur et decideToolCall re-valide.
                  tools: voiceToolDefinitions(),
                  // Sortie TEXTE seule : la voix native LFM3 a un accent
                  // français incorrect — chaque phrase est synthétisée en
                  // français par la voix TTS choisie (/api/voice/speak).
                  output_modalities: ["text"],
                },
              });
              // Brief proactif DÉSACTIVÉ : remplacé par le briefing de
              // lancement specs/066 (/api/voice/briefing au montage) —
              // l'ancien digest de notifications (« Relevé du jour »)
              // doublait l'accueil et était moins riche. La route
              // /api/voice/brief reste disponible à la demande.
              // void speakBrief();
            }
            break;
          case "response.output_text.delta": {
            const rid = (msg as { response_id?: string }).response_id;
            // Deltas d'une réponse ANNULÉE (barge-in, speakLocal) : le
            // transcript les montre mais ils ne doivent JAMAIS être prononcés.
            const stale = typeof rid === "string" && activeRespRef.current !== null && rid !== activeRespRef.current;
            if (msg.delta) {
              setTranscript((t) => t + msg.delta);
              // Réponse du TOUR courant (sous l'orbe) : les deltas d'une
              // réponse annulée n'y figurent pas — affichage = parole réelle.
              if (!stale) {
                setTurnReply((t) => t + msg.delta);
                turnReplyRef.current += msg.delta;
              }
              // La réponse part en PAROLE phrase par phrase : les fins de
              // phrase complètes sont synthétisées pendant que le modèle
              // écrit encore — latence perçue ≈ temps de génération.
              const st = fsmRef.current;
              if (!stale && (st === "speaking" || st === "thinking")) enqueueSpeech(msg.delta, false);
            }
            break;
          }
          case "response.created": {
            const rid = (msg as { response?: { id?: string } }).response?.id;
            if (typeof rid === "string") activeRespRef.current = rid;
            speechBudgetRef.current.reset(); // B3 : nouveau tour parlé → budget neuf
            // Suite d'un tool call : la FSM peut être revenue en écoute —
            // on la refait passer par thinking pour que response-start
            // mène légalement à speaking (sinon la réponse serait muette).
            const st = fsmRef.current;
            if (st === "listening" || st === "interrupted") applyEvent("utterance-end");
            applyEvent("response-start");
            break;
          }
          case "response.done": {
            // Flush final : le reste du tampon part en parole, puis la FSM
            // ne revient en écoute qu'au drain complet de la file TTS.
            // Un done de réponse annulée est ignoré (pas de double fin).
            const rid = (msg as { response?: { id?: string } }).response?.id;
            const staleDone = typeof rid === "string" && activeRespRef.current !== null && rid !== activeRespRef.current;
            if (!staleDone) {
              enqueueSpeech("", true);
              if (typeof rid === "string") activeRespRef.current = null;
              // Journal console du tour — question + réponse complètes,
              // copiable depuis la console navigateur pour diagnostic.
              if (turnReplyRef.current.trim()) {
                console.log(`[kelyos-vocal] Q: ${heardRef.current || "(système)"}\nR: ${turnReplyRef.current.trim()}`);
                // specs/068 : la réponse du modèle est arrivée → on
                // enqueue l'extraction de faits (fire-and-forget).
                extractAfterTurn(heardRef.current, turnReplyRef.current);
              }
              // T024 — latence du tour utilisateur : utterance-end → response.done.
              // Uniquement pour les tours VOCaux (turnStart posé au commit) ;
              // les réponses système (brief, speakLocal) n'ont pas de latence de parole.
              if (turnStartRef.current !== null) {
                auditTurn({
                  kind: "utterance",
                  decision: "completed",
                  excerpt: heardRef.current || undefined,
                  latencyMs: Date.now() - turnStartRef.current,
                });
                turnStartRef.current = null;
              }
            }
            break;
          }
          case "conversation.item.input_audio_transcription.completed": {
            // Phase 2 — la transcription arrive PENDANT que le modèle
            // répond : la cascade locale peut encore prendre le relais
            // (response.cancel + réponse locale parlée) si elle frappe.
            const tr = (msg as { transcript?: string }).transcript;
            if (typeof tr === "string") {
              setHeard(tr); // flux « VOUS › » de la scène (FR-024)
              heardRef.current = tr;
              // Nouveau tour : la question s'affiche (ambre), la réponse
              // précédente s'efface — le modèle répond par-dessus.
              setTurnHeard(tr);
              setTurnReply("");
              turnReplyRef.current = "";
              externalTurnRef.current = false;
              // Même pipeline que la STT : non géré → plan multi-étapes
              // puis cerveau (oralise niveau 2 si réponse longue).
              void handleUserTranscript(tr).then(async (handled) => {
                if (handled || (await runMetaPlan(tr))) return;
                const ans = await answerViaBrain(tr);
                await speakBrainAnswer(ans);
                extractAfterTurn(tr, ans);
              });
            }
            break;
          }
          case "response.output_item.done":
            void handleToolCall(msg).catch(() => { /* B1 : jamais de rejet non géré — le catch interne a déjà répondu au modèle */ });
            break;
          case "error": {
            const engineMsg = msg.error?.message ?? "erreur moteur";
            setError(engineMsg);
            applyEvent("error");
            auditTurn({ kind: "error", decision: "engine-error" });
            // B4 : « conversation does not fit in the context » amont =
            // session irrécupérable (historique + audio > n_ctx). Sans
            // ça Kelyos reste muet jusqu'à fermeture manuelle — on
            // recycle la session une fois (cooldown 90 s) pour repartir
            // sur un contexte frais, et on le DIT à l'utilisateur.
            if (/context|fit|n_ctx|conversation/i.test(engineMsg)) {
              restartSessionRef.current();
            }
            break;
          }
          default:
            break;
        }
      };
      ws.onclose = () => {
        // Perte du WS → on démonte TOUT (micro, worklet, sessions) :
        // sinon le micro resterait armé sans personne pour envoyer.
        setError("session vocale fermée");
        void teardown();
      };
      ws.onerror = () => setError("connexion au bridge vocal perdue");
    } finally {
      startingRef.current = false;
      setConnecting(false);
    }
  }, [applyEvent, enqueueSpeech, endServerSession, teardown, speakBrief, auditTurn, handleUserTranscript, answerViaBrain, speakLocal, speakBrainAnswer, runMetaPlan, extractAfterTurn, runBriefingVoice]);

  const startMic = useCallback(async () => {
    if (micStreamRef.current) return; // déjà armé — pas de double contexte
    dbg("mic-request");
    // Entrée audio choisie dans Paramètres → Voix (localStorage). Un périphérique
    // disparu ou refusé retombe sur le défaut système — jamais de silence muet.
    const wanted = (() => { try { return window.localStorage.getItem("kelyos.voice.mic") ?? ""; } catch { return ""; } })();
    const audioBase = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } as MediaTrackConstraints;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: wanted ? { ...audioBase, deviceId: { exact: wanted } } : audioBase,
      });
    } catch (e) {
      if (!wanted || (e as DOMException)?.name !== "OverconstrainedError") throw e;
      dbg("mic-device-missing→default");
      stream = await navigator.mediaDevices.getUserMedia({ audio: audioBase });
    }
    const track = stream.getAudioTracks()[0];
    dbg(`mic-granted ${track?.label ?? "?"} muted=${track?.muted ?? "?"} state=${track?.readyState ?? "?"}`);
    // Un track coupé par Windows (périph. débranché, mode exclusif, muet
    // système) livre des zéros sans erreur — on le journalise honnêtement.
    track?.addEventListener("mute", () => dbg("mic-track-muted"));
    track?.addEventListener("unmute", () => dbg("mic-track-unmuted"));
    micStreamRef.current = stream;
    const ctx = new AudioContext();
    audioCtxRef.current = ctx;
    // Contexte possiblement suspended (créé hors geste direct) : on tente
    // la reprise — le geste « micro » a déjà eu lieu, la page est « active ».
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    dbg(`ctx-${ctx.state}`);
    await ctx.audioWorklet.addModule("/voice-capture-worklet.js");
    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, "kelyos-voice-capture");
    let chunkSeen = false;
    worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      if (!chunkSeen) { chunkSeen = true; dbg(`chunk-first ctx=${ctx.state}`); }
      const pcm = new Int16Array(ev.data);
      void processMicChunk(pcm);
    };
    source.connect(worklet);
    workletRef.current = worklet;
    sourceRef.current = source;
  }, [processMicChunk, dbg]);

  // Le micro s'arme automatiquement dès que le WS est ouvert — écoute
  // permanente, pas de push-to-talk. Le repli manuel existe via pttDown/Up.
  useEffect(() => {
    if (!wsOpen || micStreamRef.current) return;
    startMic().catch(() => setError("micro inaccessible — autorisez l'accès au microphone"));
  }, [wsOpen, startMic]);

  const pttDown = useCallback(async () => {
    // Repli manuel : force la capture immédiate sans attendre le VAD.
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (!micStreamRef.current) {
      try { await startMic(); } catch { setError("micro inaccessible"); return; }
    }
    setPtt(true);
    pttRef.current = true;
    audioSentRef.current = false;
    utterPcmRef.current = []; // STT : utterance PTT repart de zéro
    vadSpeech.current.active = true;
    // Flush du pré-enroulé : l'attaque de la parole précède le clic.
    const hadPreroll = preroll.current.length > 0;
    for (const c of preroll.current) {
      sendJson({ type: "input_audio_buffer.append", audio: bytesToBase64(c) });
    }
    preroll.current = [];
    if (hadPreroll) audioSentRef.current = true;
    applyEvent("start");
  }, [startMic, applyEvent, sendJson]);

  const pttUp = useCallback(() => {
    if (!ptt) return;
    setPtt(false);
    pttRef.current = false;
    vadSpeech.current.active = false;
    vadSpeech.current.silentMs = 0;
    vadSpeech.current.hotFrames = 0;
    // Fin de tour immédiate SI du l'audio est réellement parti — sinon un
    // commit vide créerait un item sans parole et une réponse au silence.
    if (audioSentRef.current) {
      sendJson({ type: "input_audio_buffer.commit" });
      const fsmEnd = fsmRef.current;
      if (fsmEnd === "listening" || fsmEnd === "interrupted") {
        turnStartRef.current = Date.now(); // T024 — début de la latence du tour
        applyEvent("utterance-end");
        void runSttTurn();
      }
      audioSentRef.current = false;
    }
  }, [ptt, sendJson, applyEvent, runSttTurn]);

  const enginesReady = status?.voice.ready === true;
  const sessionActive = wsOpen;
  const autostartTried = useRef(false);

  // B4 — recyclage sur contexte plein : démontage complet puis nouvelle
  // session (nouveau WS → nouvelle conversation amont, contexte neuf).
  // Cooldown 90 s : si le débordement se reproduit immédiatement (prompt
  // structurellement trop gros), on n'aligne pas les sessions en boucle.
  useEffect(() => {
    restartSessionRef.current = () => {
      const now = Date.now();
      if (now - contextRecoveryAtRef.current < 90_000) return;
      contextRecoveryAtRef.current = now;
      setError("Conversation trop longue pour le modèle — je repars sur un contexte neuf.");
      void teardown().then(() => startSession());
    };
  }, [teardown, startSession]);

  /** Config « démarrer l'écoute à l'ouverture » (Paramètres → Voix) :
   *  une seule tentative par montage, jamais en boucle. */
  useEffect(() => {
    if (autostartTried.current || !enginesReady || sessionActive || connecting) return;
    autostartTried.current = true;
    try {
      if (window.localStorage.getItem("kelyos.voice.autostart") === "1") void startSession();
    } catch { /* storage indisponible → pas d'autostart */ }
  }, [enginesReady, sessionActive, connecting, startSession]);

  /** Micro coupé : pistes désactivées — la session et le WS restent ouverts. */
  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      mutedRef.current = next;
      micStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
      return next;
    });
  }, []);

  const setContinuousMode = useCallback((on: boolean) => {
    continuousRef.current = on;
    setContinuous(on);
    if (!on) {
      // Écoute continue coupée : une parole VAD en vol ne doit pas
      // continuer à remplir le buffer — on purge l'état de capture.
      vadSpeech.current = { active: false, hotFrames: 0, coldFrames: 0, silentMs: 0 };
      preroll.current = [];
      audioSentRef.current = false;
    }
  }, []);

  const pttToggle = useCallback(() => {
    if (pttRef.current) pttUp();
    else void pttDown();
  }, [pttDown, pttUp]);

  // ── Pont vers Paramètres (useVoiceControl) : l'onglet Voix/Orbe pilote
  //    CE moteur — une seule session, jamais de doublon micro/WS.
  const setApi = useVoiceControl((s) => s.setApi);
  const setSnap = useVoiceControl((s) => s.setSnap);
  useEffect(() => {
    setApi({
      start: () => { if (enginesReady && !connecting && !sessionActive) void startSession(); },
      stop: () => void teardown(),
      pttToggle,
      toggleMute,
      setContinuous: setContinuousMode,
      askText: (t: string) => void askText(t),
    });
    return () => setApi(null);
  }, [setApi, enginesReady, connecting, sessionActive, startSession, teardown, pttToggle, toggleMute, setContinuousMode, askText]);

  useEffect(() => {
    setSnap({
      enginesReady,
      connecting,
      sessionActive,
      fsm,
      muted,
      continuous,
      ptt,
      vadReady,
      error: error ?? statusError,
      transcript,
      heard,
      turnHeard,
      turnReply,
      llamaState: status?.voice.llamaServer.state ?? "declared",
      ollamaState: status?.voice.ollama.state ?? "declared",
      degraded: status?.voice.degraded ?? [],
      pendingLabel,
    });
  }, [setSnap, enginesReady, connecting, sessionActive, fsm, muted, continuous, ptt, vadReady, error, transcript, heard, turnHeard, turnReply, status, statusError, pendingLabel]);

  // Aucune sortie visible : la scène (horloge, réponses, icônes)
  // vit dans VoiceStage ; ce composant ne fait que le moteur.
  return null;
}

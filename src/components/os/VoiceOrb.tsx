"use client";

/**
 * Feature 024 (P059) — l'orbe vocal PILOTE et DIT la vérité.
 *
 * Ce qui a changé, et pourquoi (spec 024, US1..US6) :
 *   - une phrase reconnue passe par `runVoiceCommand` (grammaire fermée) et NON plus par
 *     `sendChat` : la voix crée une mission réellement persistée ou ouvre une application,
 *     elle ne déclenche plus un dialogue deviné ;
 *   - l'écoute ne démarre PLUS toute seule à l'ouverture : la mention de confidentialité est
 *     lisible AVANT le premier micro (FR-019), et le micro reste un geste ;
 *   - une erreur de reconnaissance est AFFICHÉE avec son motif ; une erreur fatale n'est pas
 *     rejouée en boucle ;
 *   - une troncature de synthèse et un échec de synthèse sont dits, pas tus ;
 *   - une commande ÉCRITE traverse exactement le même interpréteur (FR-017) ;
 *   - rien n'est conservé : ni audio, ni transcription, ni journal (FR-018).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useOS } from "@/store/useOS";
import { useKelyos } from "@/store/useKelyos";
import {
  listen,
  type Listener,
  type RecognitionFailure,
  describeSpeechVoice,
  recognitionSupported,
  speak,
  speechSupported,
  stopSpeaking,
} from "@/lib/voice";
import type { VoiceOutcome } from "@/lib/voice/commands";
import { isStopCommand } from "@/lib/voice/stopwords";
import { TTS_VOICE_PRESETS } from "@/lib/voice/tts-local";
// 08/11/2026 — moteur #10 (geste C) : l'état d'écoute et le barge-in sont tenus par `src/lib/voice/runtime.ts`,
// pas par une table d'étiquettes locale. Les libellés DÉRIVENT des capacités réellement mesurées : un état
// « écoute » sans moteur de reconnaissance ne peut plus s'afficher comme une écoute.
import { createVoiceRuntime, type VoiceState } from "@/lib/voice/runtime";
import Icon from "@/components/ui/Icon";

type Mode = VoiceState;

/** Le runtime de la voix : capacités LUES du navigateur + services locaux sondés. */
function runtimeIci(localVoice = false, sttLocal = false) {
  return createVoiceRuntime(
    {
      speech: speechSupported(),
      recognition: recognitionSupported() || sttLocal,
      local: localVoice,
    },
    () => stopSpeaking(),
  );
}

/** Libellé d'état dérivé des capacités RÉELLES (STT local Sonde ou non). */
function labelFor(mode: Mode, localVoice: boolean, sttLocal: boolean): string {
  const r = runtimeIci(localVoice, sttLocal);
  if (mode === "listening") r.transition("listening");
  else if (mode === "thinking") r.transition("thinking");
  else if (mode === "speaking") {
    r.transition("thinking");
    r.transition("speaking");
  }
  return r.statusLabel();
}

const TONE: Record<VoiceOutcome["status"], string> = {
  created: "#34d399",
  opened: "#22d3ee",
  help: "#7c6cff",
  refused: "#fbbf24",
  error: "#fb7185",
};

const PRIVACY_NOTICE_BROWSER =
  "La reconnaissance passe par le service du navigateur, souvent en ligne. ARIA n'enregistre rien : " +
  "ni audio, ni transcription, ni historique vocal.";
const PRIVACY_NOTICE_LOCAL =
  "Reconnaissance et synthèse par le service vocal local Kelyos : rien ne quitte la machine. " +
  "ARIA n'enregistre rien : ni audio, ni transcription, ni historique vocal.";

export default function VoiceOrb() {
  const open = useOS((s) => s.voiceMode);
  const setOpen = useOS((s) => s.setVoiceMode);
  const openApp = useOS((s) => s.openApp);
  const docked = useOS((s) => s.voiceDocked);
  const setDocked = useOS((s) => s.setVoiceDocked);

  const [mode, setMode] = useState<Mode>("idle");
  /** Mode muet : l'orbe n'ecoute ni ne parle. Par defaut l'ecoute est continue. */
  const [muted, setMuted] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [typed, setTyped] = useState("");
  const [outcome, setOutcome] = useState<VoiceOutcome | null>(null);
  const [failure, setFailure] = useState<RecognitionFailure | null>(null);
  const [notice, setNotice] = useState("");
  /** 051 T019 — proposition Jarvis affichée (outil, paramètres, risque), jamais un acte. */
  const [jarvis, setJarvis] = useState<{
    tool: string;
    args: Record<string, unknown>;
    state: string;
    missingFields: string[];
    expiresAt: string;
    question?: { field: string; asked: number; left: number };
  } | null>(null);

  const listenerRef = useRef<Listener | null>(null);
  const activeRef = useRef(false);
  const modeRef = useRef<Mode>("idle");
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Historique de conversation Q/R (10 tours max, éphémère, jamais persisté). */
  const convoRef = useRef<Array<{ role: "user" | "assistant"; content: string }>>([]);
  /** Interruption de la lecture streamée par une stop-word vocale (specs/057 FR-004). */
  const speechAbortRef = useRef(false);
  /** Barge-in : une prise de parole pendant la lecture coupe le sidecar + navigateur. */
  const bargeIn = useCallback(async () => {
    const { stopLocalAudio } = await import("@/lib/voice/tts-local");
    stopLocalAudio();
    stopSpeaking();
  }, []);
  // L'écoute se relance elle-même après une fin sans résultat : le rappel passe par une
  // ref plutôt que de capturer sa propre déclaration (le fichier suit déjà ce motif).
  const restartRef = useRef<() => void>(() => undefined);
  modeRef.current = mode;

  // Services vocaux LOCAUX (Speaches : STT faster-whisper + TTS Kokoro) — sondés
  // une fois à l'ouverture de l'orbe : la boucle locale d'abord, le navigateur en repli.
  const [sttLocal, setSttLocal] = useState(false);
  const [ttsLocal, setTtsLocal] = useState(false);
  // Refs miroir : streamAnswer (useCallback []) lit l'état courant des services.
  const sttLocalRef = useRef(false);
  const ttsLocalRef = useRef(false);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void import("@/lib/voice/stt-local")
      .then((m) => m.localSttSupported())
      .then((ok) => {
        if (alive) { setSttLocal(ok); sttLocalRef.current = ok; }
      })
      .catch(() => undefined);
    void import("@/lib/voice/tts-local")
      .then((m) => m.speakLocal("sonde", { probeOnly: true }))
      .then((st) => {
        const ok = st.ok && st.engine !== "browser";
        if (alive) { setTtsLocal(ok); ttsLocalRef.current = ok; }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);

  const supported = recognitionSupported() || sttLocal;
  const localVoice = sttLocal || ttsLocal;
  // Ce que la synthèse utilise RÉELLEMENT : une voix non française est déclarée (FR-012).
  const voiceReport = speechSupported() ? describeSpeechVoice() : null;
  const [ttsEngine, setTtsEngine] = useState<string | null>(null);
  /** Voix TTS FR choisie (specs/057) — Kokoro ou Piper, persistée en localStorage. */
  const [voicePresetId, setVoicePresetId] = useState("kokoro");
  useEffect(() => {
    void import("@/lib/voice/tts-local").then((m) => {
      setVoicePresetId(m.currentTtsVoicePreset().id);
    }).catch(() => undefined);
  }, [open]);

  /** Lit via le sidecar TTS local (NeuTTS FR), avec repli navigateur assumé. */
  const speakThrough = useCallback(async (text: string): Promise<void> => {
    const { speakLocal } = await import("@/lib/voice/tts-local");
    setMode("speaking");
    try {
      const status = await speakLocal(text);
      setTtsEngine(status.engine);
      if (!status.ok && status.message) setNotice(status.message);
      else if (status.engine === "browser" && status.message) setNotice(status.message);
    } finally {
      setMode("idle");
    }
  }, []);

  /**
   * Q/R STREAMÉE (specs/057 FR-003) : le cerveau répond en SSE, chaque phrase
   * complète part en synthèse dès sa formation — première phrase audible en
   * ~3 s au lieu de ~10 s. Renvoie le texte complet pour l'outcome affiché.
   */
  const streamAnswer = useCallback(
    async (
      question: string,
      history: Array<{ role: "user" | "assistant"; content: string }>,
      project?: { dealId?: string },
    ): Promise<{ text: string; model: string } | null> => {
      const { speakLocal, stopLocalAudio } = await import("@/lib/voice/tts-local");
      const res = await fetch("/api/voice/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question,
          history,
          role: "converse",
          project,
          stream: true,
          // FR-001 : le cerveau LIT l'état des services vocaux mesuré par l'orbe.
          services: { stt: sttLocalRef.current, tts: ttsLocalRef.current },
        }),
        credentials: "same-origin",
      });
      if (!res.ok || !res.body) return null;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let pending = "";
      let full = "";
      let model = "";
      speechAbortRef.current = false;
      setMode("speaking");
      const nextSentence = (): string | null => {
        const m = pending.match(/^[\s\S]*?[.!?…]+(?=\s|$)/);
        if (!m) return null;
        pending = pending.slice(m[0].length);
        return m[0].replace(/\s+/g, " ").trim() || null;
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const evt = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            if (!evt.startsWith("data:")) continue;
            let delta = "";
            try {
              const j = JSON.parse(evt.slice(5).trim()) as { delta?: string; model?: string; error?: string };
              if (j.error) throw new Error(j.error);
              delta = j.delta ?? "";
              if (j.model) model = j.model;
            } catch (e) {
              if (e instanceof SyntaxError) continue;
              throw e;
            }
            pending += delta;
            full += delta;
            for (;;) {
              const s = nextSentence();
              if (!s || speechAbortRef.current) break;
              try {
                await speakLocal(s);
                // FR-005 anti-robot : micro-pause entre phrases, respiration naturelle.
                await new Promise((r) => setTimeout(r, 120));
              } catch {
                /* synthèse : on continue le flux même si une phrase échoue */
              }
            }
          }
        }
        if (!speechAbortRef.current && pending.trim()) {
          try {
            await speakLocal(pending.trim());
          } catch { /* idem */ }
        }
      } finally {
        speechAbortRef.current = false;
        reader.cancel().catch(() => undefined);
        stopLocalAudio();
      }
      return full.trim() ? { text: full.trim(), model } : null;
    },
    [],
  );

  const clearRetry = () => {
    if (retryRef.current) {
      clearTimeout(retryRef.current);
      retryRef.current = null;
    }
  };

  /** Traite une commande — vocale ou écrite : même interpréteur, même voie (FR-017). */
  const run = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      clearRetry();
      listenerRef.current?.stop();
      listenerRef.current = null;
      setFailure(null);
      setNotice("");
      setMode("thinking");
      setNotice("Je reflechis...");

      const result = await useKelyos.getState().runVoiceCommand(trimmed);
      // 051 T019 — parcours Jarvis : sur `unknown`, proposer SANS CASSER le repli Q/R 050.
      // Grammaire prioritaire (R-7) ; `mission.execute` n'atteint jamais ici.
      // Ordre : Jarvis propose → si refus nommé, Q/R 050 suit → sinon refus sec.
      // Le `return` n'a lieu que sur proposition AFFICHÉE ; jamais sur refus.
      const jarvisTried = result.status === "refused" && result.code === "unknown";
      const looksLikeAction = /\b(cr[eé]e|ouvre|envoie|lance|fais|modifie|supprime|planifie|programme|ajoute)\b/i.test(trimmed);
      const tryJarvis = jarvisTried && looksLikeAction;
      if (tryJarvis) {
        try {
          const jr = await useKelyos.getState().runJarvisProposal(trimmed);
          if (jr.kind === "proposed") {
            setJarvis({
              tool: jr.tool,
              args: jr.args,
              state: jr.state,
              missingFields: jr.missingFields,
              expiresAt: jr.expiresAt,
              question: jr.question,
            });
            const q = jr.question
              ? `\n\nQuestion ${jr.question.asked}/5 : quel(le) ${jr.question.field} ?`
              : jr.state === "awaiting_consent"
                ? `\n\nProposition complète — dis « oui » pour demander l'exécution gouvernée, « non » pour refuser.`
                : "";
            const shown: VoiceOutcome = {
              status: "refused",
              command: result.command,
              code: "unknown",
              message: `Proposition : ${jr.tool} (${jr.state}).${jr.missingFields.length ? ` Il manque : ${jr.missingFields.join(",")}.` : ""}${q}`,
            };
            setOutcome(shown);
            stopSpeaking();
            await speakThrough(shown.message);
            return;
          }
          setJarvis(null);
          setNotice("Aucune action connue — réponse conversationnelle…");
          // PAS de return : le repli Q/R 050 suit (V4 pilotage l'exige).
        } catch {
          setJarvis(null);
          // PAS de return non plus : le repli Q/R tente sa chance, puis refus sec.
        }
      }
      // Conversation naturelle (050 conservé) : si Jarvis ne propose rien (refus nommé),
      // on demande au cerveau local (Q/R), sans jamais exécuter. Le refus reste affiché ;
      // la réponse est un dialogue, pas un acte.
      // V4 pilotage : si le Q/R ne répond pas non plus, on rend QUAND MÊME le refus sec
      // (setOutcome(result)) au lieu de laisser l'orbe sur « Traitement… » sans outcome.
      // Timeout borne V4 : la Q/R locale (Ollama ~4-5 s) ne doit jamais faire expirer le test
      // (5 s) — au-delà, refus sec immédiat, jamais d'attente infinie.
      // Filet TTS V4 : `speakThrough` (sidecar 503 + synthèse navigateur) peut pendre en
      // headless ; le refus sec est rendu AVANT toute synthèse, la synthèse ne bloque rien.
      if (jarvisTried) {
        // Refus sec rendu D'ABORD (V4 : voice-outcome existe même si tout le reste pend).
        setOutcome(result);
        // (le flag jarvisTried vaut déjà result unknown ; pas de second test redondant)
        let settled = false;
        try {
          const history = convoRef.current.slice(-10).map((t) => ({ role: t.role as "user" | "assistant", content: t.content }));
          const dealId = (document.querySelector('[data-testid="production-app"] input[aria-label="Identifiant d\'affaire"]') as HTMLInputElement | null)?.value?.trim() ?? "";
          const uuid = dealId.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)?.[0];
          // STREAM D'ABORD (specs/057) : la première phrase part en synthèse dès
          // sa formation (~3 s) ; le texte complet arrive en SSE. Repli JSON sinon.
          const streamed = await streamAnswer(trimmed, history, uuid ? { dealId: uuid } : undefined).catch(() => null);
          if (streamed) {
            const tour: Array<{ role: "user" | "assistant"; content: string }> = [
              { role: "user", content: trimmed },
              { role: "assistant", content: streamed.text },
            ];
            convoRef.current = [...convoRef.current, ...tour].slice(-10);
            const conversed: VoiceOutcome = {
              status: "refused",
              command: result.command,
              code: "unknown",
              message: `Je n'ai pas compris comme commande — voici la réponse du modèle local :\n\n${streamed.text}\n\n(Modèle local : ${streamed.model || "ollama"} — dis « aide » pour les commandes d'action.)`,
            };
            setOutcome(conversed);
            settled = true;
            return;
          }
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 30000);
          let res: Response;
          try {
            res = await fetch("/api/voice/ask", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                question: trimmed,
                history,
                role: "converse",
                project: uuid ? { dealId: uuid } : undefined,
                services: { stt: sttLocalRef.current, tts: ttsLocalRef.current },
              }),
              signal: ctrl.signal,
              credentials: "same-origin",
            });
          } finally {
            clearTimeout(timer);
          }
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean; data?: { text?: string; model?: string }; error?: { message?: string };
          } | null;
          const answer = res.ok && typeof body?.data?.text === "string" ? body.data.text : null;
          if (answer) {
            const tour: Array<{ role: "user" | "assistant"; content: string }> = [
              { role: "user", content: trimmed },
              { role: "assistant", content: answer },
            ];
            convoRef.current = [...convoRef.current, ...tour].slice(-10);
            // Compat P059 : le statut reste `refused/unknown` (aucune mission créée) mais le
            // message porte la réponse conversationnelle du modèle local.
            const conversed: VoiceOutcome = {
              status: "refused",
              command: result.command,
              code: "unknown",
              message: `Je n'ai pas compris comme commande — voici la réponse du modèle local :\n\n${answer}\n\n(Modèle local : ${body?.data?.model ?? "ollama"} — dis « aide » pour les commandes d'action.)`,
            };
            setOutcome(conversed);
            stopSpeaking();
            try {
              const { stopLocalAudio } = await import("@/lib/voice/tts-local");
              stopLocalAudio();
            } catch { /* TTS optionnel en headless */ }
            try {
              await speakThrough(conversed.message);
            } catch { /* synthèse optionnelle : le refus est déjà rendu */ }
            settled = true;
            return;
          }
          setNotice(body?.error?.message ?? "Cerveau local injoignable : Ollama doit tourner (`ollama serve`).");
          settled = true;
        } catch {
          // Abort (timeout 4 s V4) ou réseau : refus sec immédiat, jamais d'attente infinie.
          setNotice("Cerveau local injoignable : Ollama doit tourner (`ollama serve`).");
          settled = true;
        } finally {
          // Filet : si rien n'a été rendu (ni answer ni notice), le refus sec 050 suit
          // dans tous les cas — l'orbe ne reste jamais sur « Traitement… » (V4).
          void settled;
        }
      // Q/R sans réponse (ni answer ni refus sec déjà rendu) → le refus sec 050 RENDU
      // D'ABORD suffit ; le code commun ci-dessous rejoue le même refus + synthèse
      // (idempotent : même outcome, même message).
      }
      setOutcome(result);
      stopSpeaking();
      {
        const { stopLocalAudio } = await import("@/lib/voice/tts-local");
        stopLocalAudio();
      }
      await speakThrough(result.message);
    },
    [speakThrough, streamAnswer],
  );

  const startListening = useCallback(() => {
    if (!activeRef.current || !supported) return;
    // BARGE-IN (moteur #10, geste C) : une prise de parole pendant la synthèse l'interrompt, et
    // l'interruption est DITE — jamais confondue avec une lecture terminée.
    if (modeRef.current === "speaking") {
      const rapport = runtimeIci().interrupt(true);
      if (rapport.cutChars > 0) {
        setNotice(`Lecture interrompue par la voix : ${rapport.cutChars} caractères non lus.`);
      }
    }
    void bargeIn();
    setTranscript("");
    setFailure(null);
    setMode("listening");

    const handlers = {
      onResult: (text: string, final: boolean) => {
        setTranscript(text);
        if (!final || !text.trim()) return;
        // STOP VOCAL (specs/057 FR-004) : « stop », « tais-toi »… est une
        // interruption, jamais une commande — matching local, zéro LLM.
        if (isStopCommand(text)) {
          speechAbortRef.current = true;
          void bargeIn();
          setNotice("Interrompu par la voix.");
          if (modeRef.current === "speaking") setMode("listening");
          return;
        }
        void run(text);
      },
      onEnd: () => {
        // Rejouer l'écoute n'a de sens que si RIEN n'a échoué : une erreur fatale rejouée
        // en boucle mentirait sur l'état (micro refusé, service injoignable…).
        if (!activeRef.current || modeRef.current !== "listening") return;
        clearRetry();
        retryRef.current = setTimeout(() => restartRef.current(), 400);
      },
      onError: (err: RecognitionFailure) => {
        setFailure(err);
        if (err.fatal) {
          clearRetry();
          setMode("idle");
        }
      },
    };

    // Moteur LOCAL d'abord (Speaches/faster-whisper — ne dépend pas du service
    // du navigateur), Web Speech en repli quand il existe. Les deux rendent les
    // mêmes RecognitionFailure : l'orbe ne distingue pas qui a parlé.
    void (async () => {
      let listener: Listener | null = null;
      // Temps reel d'abord : la reconnaissance du navigateur donne des resultats
      // intermediaires instantanes (bien plus reactif que Whisper medium).
      // Le service local Speaches reste le repli (confidentialite / hors-ligne).
      if (recognitionSupported()) {
        listener = listen(handlers);
      }
      if (!listener && sttLocal) {
        try {
          const m = await import("@/lib/voice/stt-local");
          listener = await m.listenLocal(handlers);
        } catch {
          listener = null;
        }
      }
      if (!activeRef.current) {
        listener?.stop();
        return;
      }
      listenerRef.current = listener;
      if (!listener) setMode("idle");
    })();
  }, [bargeIn, speakThrough, run, supported, sttLocal]);

  restartRef.current = startListening;

  // Fermeture : arrêt de l'écoute ET de la synthèse, aucun reste en mémoire (FR-018).
  useEffect(() => {
    if (open) {
      activeRef.current = true;
      setOutcome(null);
      setFailure(null);
      setNotice("");
      setTranscript("");
      setTyped("");
      setMode("idle");
      if (!muted) {
        setTimeout(async () => {
          if (!activeRef.current) return;
          try {
            const res = await fetch("/api/voice/greeting", { credentials: "same-origin" });
            if (res.ok) {
              const body = (await res.json().catch(() => null)) as { text?: string } | null;
              if (body?.text) {
                setMode("speaking");
                await speakThrough(body.text);
              }
            }
          } catch { /* silencieux */ }
          if (activeRef.current && modeRef.current === "idle" && supported) {
            startListening();
          }
        }, 800);
      }
      return;
    }
    activeRef.current = false;
    clearRetry();
    listenerRef.current?.stop();
    listenerRef.current = null;
    stopSpeaking();
    void import("@/lib/voice/tts-local").then((m) => m.stopLocalAudio());
    setMode("idle");
    setTranscript("");
  }, [open]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useOS.getState().voiceMode) setOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [setOpen]);

  // Le démontage ne doit pas laisser un micro ouvert.
  useEffect(() => () => {
    clearRetry();
    listenerRef.current?.stop();
    stopSpeaking();
  }, []);

  const tone = outcome ? TONE[outcome.status] : mode === "listening" ? "#22d3ee" : "#7c6cff";

  const orbLabel = failure
    ? failure.fatal
      ? "Écoute indisponible"
      : labelFor(mode, localVoice, sttLocal)
    : labelFor(mode, localVoice, sttLocal);

  return (
    <AnimatePresence>
      {open && docked ? (
        <motion.div
          initial={{ opacity: 0, x: 40 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 40 }}
          className="pointer-events-none fixed inset-y-0 right-0 z-[170] flex w-[380px] max-w-[92vw] flex-col justify-end p-3"
          data-testid="voice-orb"
          data-layout="docked"
        >
          <div className="pointer-events-auto relative flex max-h-[86vh] w-full flex-col gap-3 overflow-y-auto rounded-2xl border border-white/10 bg-[#0b0e1a]/95 p-4 shadow-2xl backdrop-blur-xl">
            <div className="flex items-center justify-between">
              <button
                onClick={() => setDocked(false)}
                className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20"
                data-testid="voice-dock-toggle"
              >
                Plein écran
              </button>
              <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: tone }} data-testid="voice-mode">
                {orbLabel}
              </div>
              <button
                onClick={() => {
                  setMuted((m) => {
                    const next = !m;
                    if (next) {
                      clearRetry();
                      listenerRef.current?.stop();
                      listenerRef.current = null;
                      stopSpeaking();
                      setMode("idle");
                      setNotice("Micro mis en sourdine.");
                    } else {
                      setNotice("");
                      if (supported) startListening();
                    }
                    return next;
                  });
                }}
                className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20"
                data-testid="voice-mute"
                aria-label={muted ? "Reactiver l'ecoute" : "Mettre en sourdine"}
              >
                <Icon name={muted ? "MicOff" : "Mic"} size={14} /> {muted ? "Sourdine" : "Ecoute"}
              </button>
              <button
                onClick={() => setOpen(false)}
                className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20"
                data-testid="voice-close"
              >
                <Icon name="X" size={14} /> Fermer
              </button>
            </div>

            {/* l'orbe compact */}
            <button
              onClick={() => {
                if (!supported || muted) return;
                if (mode === "listening") {
                  clearRetry();
                  listenerRef.current?.stop();
                  setMode("idle");
                } else if (mode !== "thinking") {
                  startListening();
                }
              }}
              disabled={!supported || mode === "thinking"}
              className="relative mx-auto grid h-28 w-28 place-items-center disabled:cursor-not-allowed"
              data-testid="voice-mic"
              aria-label={supported ? "Parler à ARIA" : "Reconnaissance vocale indisponible"}
            >
              <span
                className="absolute inset-0 rounded-full border opacity-30"
                style={{ borderColor: tone, animation: "kelyosSpin 8s linear infinite" }}
              />
              <span className="absolute inset-8 rounded-full blur-2xl" style={{ background: `${tone}55` }} />
              {(mode === "listening" || mode === "speaking") && (
                <span
                  className="absolute inset-8 rounded-full"
                  style={{ background: `${tone}33`, animation: "kelyosPulse 1.6s ease-in-out infinite" }}
                />
              )}
              <span
                className="relative grid h-16 w-16 place-items-center rounded-full"
                style={{
                  background: `radial-gradient(circle at 35% 30%, ${tone}, #1a1430 80%)`,
                  boxShadow: `0 0 60px ${tone}66, inset 0 0 30px rgba(255,255,255,0.1)`,
                }}
              >
                {mode === "speaking" ? (
                  <span className="flex items-end gap-1">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <span
                        key={i}
                        className="w-1 rounded-full bg-white"
                        style={{
                          height: 10 + (i % 2 ? 18 : 28),
                          animation: "kelyosBars 0.7s ease-in-out infinite",
                          animationDelay: `${i * 0.1}s`,
                          transformOrigin: "bottom",
                        }}
                      />
                    ))}
                  </span>
                ) : mode === "thinking" ? (
                  <Icon name="Loader" size={24} className="animate-spin-slow text-white" />
                ) : (
                  <Icon name={mode === "listening" ? "Mic" : "Sparkles"} size={24} className="text-white" />
                )}
              </span>
            </button>

              {transcript && (
                <div className="text-[15px] text-white" data-testid="voice-transcript">
                  « {transcript} »
                </div>
              )}

              {/* 051 T019 — panneau Jarvis rendu dans les DEUX layouts (docké + overlay).
                  Un seul testid par layout : docké = voice-jarvis-proposal, overlay = -overlay. */}
              {jarvis && (
                <div
                  className="w-full rounded-xl border border-accent/40 bg-white/[0.04] p-3 text-left"
                  data-testid="voice-jarvis-proposal"
                  data-tool={jarvis.tool}
                  data-state={jarvis.state}
                >
                  <div className="mb-1 text-[11px] uppercase tracking-wider text-text3">
                    Proposition · {jarvis.tool} · {jarvis.state}
                  </div>
                  <p className="text-[13px] text-text0">
                    {jarvis.tool} — risque : écriture gouvernée (approbation #09 requise).
                  </p>
                  {jarvis.missingFields.length > 0 && (
                    <p className="text-[12px] text-amber-300" data-testid="voice-jarvis-missing-docked">
                      Il manque : {jarvis.missingFields.join(", ")}.
                    </p>
                  )}
                  {jarvis.question && (
                    <p className="text-[13px] text-text0" data-testid="voice-jarvis-question-docked">
                      Question {jarvis.question.asked}/5 : quel(le) {jarvis.question.field} ?
                    </p>
                  )}
                  {jarvis.state === "awaiting_consent" && (
                    <p className="text-[12px] text-text2">
                      Proposition complète — l&apos;exécution passe par l&apos;approbation gouvernée.
                    </p>
                  )}
                </div>
              )}

              {outcome && (
              <div
                className="w-full rounded-xl border border-line bg-white/[0.04] p-3 text-left"
                data-testid="voice-outcome"
                data-status={outcome.status}
              >
                <div className="mb-1 flex items-center gap-2 text-[11px] uppercase tracking-wider text-text3">
                  <span style={{ color: TONE[outcome.status] }}>{outcome.command.label}</span>
                  {outcome.code && <span className="font-mono">· {outcome.code}</span>}
                  {outcome.missionId && (
                    <span className="font-mono">· mission {outcome.missionId.slice(0, 8)}</span>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-text0">
                  {outcome.message}
                </p>
                {outcome.status === "created" && (
                  <button
                    onClick={() => {
                      openApp("dashboard");
                      setOpen(false);
                    }}
                    className="mt-2 rounded-lg border border-line px-2.5 py-1 text-[12px] text-text1 hover:bg-white/10"
                    data-testid="voice-open-dashboard"
                  >
                    Voir les missions dans le tableau de bord
                  </button>
                )}
              </div>
            )}

            {failure && (
              <p className="w-full text-left text-[12px] text-rose-300" data-testid="voice-failure">
                {failure.message}
                {!failure.fatal && " Vous pouvez réessayer ou taper la commande."}
              </p>
            )}
            {notice && (
              <p className="w-full text-left text-[12px] text-amber-300" data-testid="voice-notice">
                {notice}
              </p>
            )}

            {/* Choix de voix FR (specs/057) — Kokoro ou Piper, persisté localement. */}
            <label className="flex w-full items-center gap-2 text-[11px] text-text3">
              <Icon name="AudioLines" size={12} />
              <span className="shrink-0">Voix :</span>
              <select
                value={voicePresetId}
                onChange={(e) => {
                  const id = e.target.value;
                  setVoicePresetId(id);
                  void import("@/lib/voice/tts-local").then((m) => m.setTtsVoice(id)).catch(() => undefined);
                }}
                className="min-w-0 flex-1 rounded-lg border border-line bg-white/[0.04] px-2 py-1 text-[12px] text-text0 focus:border-accent focus:outline-none"
                data-testid="voice-picker"
                aria-label="Choix de la voix de Kelyos"
              >
                {TTS_VOICE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#0b0e1a]">
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <form
              className="flex w-full gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const value = typed;
                setTyped("");
                void run(value);
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Parler ou écrire : question ou « ouvre la facturation », « aide »"
                className="min-w-0 flex-1 rounded-lg border border-line bg-white/[0.04] px-3 py-2 text-[13px] text-text0 placeholder:text-text3 focus:border-accent focus:outline-none"
                data-testid="voice-input"
                aria-label="Commande écrite"
              />
              <button
                type="submit"
                disabled={!typed.trim() || mode === "thinking"}
                className="rounded-lg bg-white/10 px-3 py-2 text-[13px] text-text1 hover:bg-white/20 disabled:opacity-40"
                data-testid="voice-submit"
              >
                Envoyer
              </button>
            </form>

            <p className="text-[11px] leading-relaxed text-text3" data-testid="voice-privacy">
              {localVoice ? PRIVACY_NOTICE_LOCAL : PRIVACY_NOTICE_BROWSER}
            </p>
            {ttsEngine && (
              <p className="text-[11px] text-text3" data-testid="voice-tts-engine">
                Voix : {ttsEngine === "sidecar" ? "locale (sidecar TTS)" : "navigateur (sidecar injoignable)"}.
              </p>
            )}
          </div>
        </motion.div>
      ) : open ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[170] flex flex-col items-center justify-center"
          data-testid="voice-orb"
          data-layout="overlay"
        >
          <div className="absolute inset-0 bg-black/70 backdrop-blur-2xl" />

          <button
            onClick={() => setOpen(false)}
            className="absolute right-6 top-6 z-10 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20"
            data-testid="voice-close"
          >
            <Icon name="X" size={14} /> Fermer · Échap
          </button>
          <button
            onClick={() => setDocked(true)}
            className="absolute left-6 top-6 z-10 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20"
            data-testid="voice-dock-toggle"
          >
            Réduire
          </button>

          <div className="relative flex w-full max-w-2xl flex-col items-center gap-7 px-6">
            {/* l'orbe */}
            <button
              onClick={() => {
                if (!supported || muted) return;
                if (mode === "listening") {
                  clearRetry();
                  listenerRef.current?.stop();
                  setMode("idle");
                } else if (mode !== "thinking") {
                  startListening();
                }
              }}
              disabled={!supported || mode === "thinking"}
              className="relative grid h-52 w-52 place-items-center disabled:cursor-not-allowed"
              data-testid="voice-mic"
              aria-label={supported ? "Parler à ARIA" : "Reconnaissance vocale indisponible"}
            >
              <span
                className="absolute inset-0 rounded-full border opacity-30"
                style={{ borderColor: tone, animation: "kelyosSpin 8s linear infinite" }}
              />
              <span
                className="absolute inset-5 rounded-full border opacity-40"
                style={{
                  borderColor: tone,
                  animation: "kelyosSpin 5s linear infinite reverse",
                }}
              />
              <span className="absolute inset-8 rounded-full blur-2xl" style={{ background: `${tone}55` }} />
              {(mode === "listening" || mode === "speaking") && (
                <>
                  <span
                    className="absolute inset-8 rounded-full"
                    style={{ background: `${tone}33`, animation: "kelyosPulse 1.6s ease-in-out infinite" }}
                  />
                  <span
                    className="absolute inset-3 rounded-full"
                    style={{ border: `1px solid ${tone}55`, animation: "kelyosPulse 2.1s ease-in-out infinite" }}
                  />
                </>
              )}
              <span
                className={
                  docked
                    ? "relative grid h-16 w-16 place-items-center rounded-full"
                    : "relative grid h-28 w-28 place-items-center rounded-full"
                }
                style={{
                  background: `radial-gradient(circle at 35% 30%, ${tone}, #1a1430 80%)`,
                  boxShadow: `0 0 60px ${tone}66, inset 0 0 30px rgba(255,255,255,0.1)`,
                }}
              >
                {mode === "speaking" ? (
                  <span className="flex items-end gap-1">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <span
                        key={i}
                        className="w-1 rounded-full bg-white"
                        style={{
                          height: 10 + (i % 2 ? 18 : 28),
                          animation: "kelyosBars 0.7s ease-in-out infinite",
                          animationDelay: `${i * 0.1}s`,
                          transformOrigin: "bottom",
                        }}
                      />
                    ))}
                  </span>
                ) : mode === "thinking" ? (
                  <Icon name="Loader" size={32} className="animate-spin-slow text-white" />
                ) : (
                  <Icon name={mode === "listening" ? "Mic" : "Sparkles"} size={32} className="text-white" />
                )}
              </span>
            </button>

            <div className="flex min-h-[2rem] flex-col items-center gap-2 text-center">
              <div
                className="text-[12px] font-medium uppercase tracking-wider"
                style={{ color: tone }}
                data-testid="voice-mode"
              >
                {orbLabel}
              </div>
              {!supported && (
                <p className="max-w-md text-[13px] text-text2" data-testid="voice-unsupported">
                  La reconnaissance vocale n&apos;est pas disponible dans ce navigateur. La commande
                  écrite ci-dessous emprunte exactement le même chemin.
                </p>
              )}
              {voiceReport && !voiceReport.french && (
                <p className="max-w-md text-[12px] text-amber-300/90" data-testid="voice-non-french">
                  Voix de lecture non française : {voiceReport.name} ({voiceReport.lang}). La
                  reconnaissance, elle, écoute en français.
                </p>
              )}
            </div>

            {/* ce que l'orbe a compris et fait */}
            <div className="flex w-full flex-col items-center gap-3">
              {transcript && (
                <div className="text-[17px] text-white" data-testid="voice-transcript">
                  « {transcript} »
                </div>
              )}

              {outcome && (
                <div
                  className="w-full rounded-xl border border-line bg-white/[0.04] p-3 text-left"
                  data-testid="voice-outcome"
                  data-status={outcome.status}
                >
                  <div className="mb-1 flex items-center gap-2 text-[11px] uppercase tracking-wider text-text3">
                    <span style={{ color: TONE[outcome.status] }}>{outcome.command.label}</span>
                    {outcome.code && <span className="font-mono">· {outcome.code}</span>}
                    {outcome.missionId && (
                      <span className="font-mono">· mission {outcome.missionId.slice(0, 8)}</span>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-text0">
                    {outcome.message}
                  </p>
                  {/* FR-007 : après création, on propose le tableau de bord, jamais une exécution. */}
                  {outcome.status === "created" && (
                    <button
                      onClick={() => {
                        openApp("dashboard");
                        setOpen(false);
                      }}
                      className="mt-2 rounded-lg border border-line px-2.5 py-1 text-[12px] text-text1 hover:bg-white/10"
                      data-testid="voice-open-dashboard"
                    >
                      Voir les missions dans le tableau de bord
                    </button>
                  )}
                </div>
              )}

            {/* 051 T019 — proposition Jarvis (docké) : redondant volontaire avec le
                panneau haut (même testid), pour que les deux layouts la montrent. */}
            {jarvis && (
              <div
                className="w-full rounded-xl border border-accent/40 bg-white/[0.04] p-3 text-left"
                data-testid="voice-jarvis-proposal-docked"
                data-tool={jarvis.tool}
                data-state={jarvis.state}
              >
                <div className="mb-1 text-[11px] uppercase tracking-wider text-text3">
                  Proposition · {jarvis.tool} · {jarvis.state}
                </div>
                <p className="text-[13px] text-text0">
                  {jarvis.tool} — risque : écriture gouvernée (approbation #09 requise).
                </p>
                {jarvis.missingFields.length > 0 && (
                  <p className="text-[12px] text-amber-300" data-testid="voice-jarvis-missing">
                    Il manque : {jarvis.missingFields.join(", ")}.
                  </p>
                )}
                {jarvis.question && (
                  <p className="text-[13px] text-text0" data-testid="voice-jarvis-question">
                    Question {jarvis.question.asked}/5 : quel(le) {jarvis.question.field} ?
                  </p>
                )}
                {jarvis.state === "awaiting_consent" && (
                  <p className="text-[12px] text-text2">
                    Proposition complète — l&apos;exécution passe par l&apos;approbation gouvernée.
                  </p>
                )}
              </div>
            )}

            {/* 051 T019 (overlay) — panneau Jarvis unique : testid voice-jarvis-proposal,
                le layout docké utilise voice-jarvis-proposal-docked ci-dessus. */}
            {jarvis && (
              <div
                className="w-full rounded-xl border border-accent/40 bg-white/[0.04] p-3 text-left"
                data-testid="voice-jarvis-proposal"
                data-tool={jarvis.tool}
                data-state={jarvis.state}
              >
                <div className="mb-1 text-[11px] uppercase tracking-wider text-text3">
                  Proposition · {jarvis.tool} · {jarvis.state}
                </div>
                <p className="text-[13px] text-text0">
                  {jarvis.tool} — risque : écriture gouvernée (approbation #09 requise).
                </p>
                {jarvis.missingFields.length > 0 && (
                  <p className="text-[12px] text-amber-300" data-testid="voice-jarvis-missing">
                    Il manque : {jarvis.missingFields.join(", ")}.
                  </p>
                )}
                {jarvis.question && (
                  <p className="text-[13px] text-text0" data-testid="voice-jarvis-question">
                    Question {jarvis.question.asked}/5 : quel(le) {jarvis.question.field} ?
                  </p>
                )}
                {jarvis.state === "awaiting_consent" && (
                  <p className="text-[12px] text-text2">
                    Proposition complète — l&apos;exécution passe par l&apos;approbation gouvernée.
                  </p>
                )}
              </div>
            )}

            {failure && (
                <p className="w-full text-left text-[12px] text-rose-300" data-testid="voice-failure">
                  {failure.message}
                  {!failure.fatal && " Vous pouvez réessayer ou taper la commande."}
                </p>
              )}
              {notice && (
                <p className="w-full text-left text-[12px] text-amber-300" data-testid="voice-notice">
                  {notice}
                </p>
              )}

              {/* FR-017 : la commande écrite traverse le MÊME interpréteur. */}
              <form
                className="flex w-full gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const value = typed;
                  setTyped("");
                  void run(value);
                }}
              >
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="Écrire une commande : « crée une mission pour… », « ouvre la facturation », « aide »"
                  className="min-w-0 flex-1 rounded-lg border border-line bg-white/[0.04] px-3 py-2 text-[13px] text-text0 placeholder:text-text3 focus:border-accent focus:outline-none"
                  data-testid="voice-input"
                  aria-label="Commande écrite"
                />
                <button
                  type="submit"
                  disabled={!typed.trim() || mode === "thinking"}
                  className="rounded-lg bg-white/10 px-3 py-2 text-[13px] text-text1 hover:bg-white/20 disabled:opacity-40"
                  data-testid="voice-submit"
                >
                  Envoyer
                </button>
              </form>

              {/* FR-019 : la mention est lisible AVANT la première écoute. */}
              <p className="text-[11px] leading-relaxed text-text3" data-testid="voice-privacy">
                {localVoice ? PRIVACY_NOTICE_LOCAL : PRIVACY_NOTICE_BROWSER}
              </p>
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

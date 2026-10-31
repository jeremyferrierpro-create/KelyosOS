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
import Icon from "@/components/ui/Icon";

type Mode = "idle" | "listening" | "thinking" | "speaking";

const LABELS: Record<Mode, string> = {
  idle: "Prêt",
  listening: "Écoute…",
  thinking: "Traitement…",
  speaking: "Lecture…",
};

const TONE: Record<VoiceOutcome["status"], string> = {
  created: "#34d399",
  opened: "#22d3ee",
  help: "#7c6cff",
  refused: "#fbbf24",
  error: "#fb7185",
};

const PRIVACY_NOTICE =
  "La reconnaissance passe par le service du navigateur, souvent en ligne. ARIA n'enregistre rien : " +
  "ni audio, ni transcription, ni historique vocal.";

export default function VoiceOrb() {
  const open = useOS((s) => s.voiceMode);
  const setOpen = useOS((s) => s.setVoiceMode);
  const openApp = useOS((s) => s.openApp);

  const [mode, setMode] = useState<Mode>("idle");
  const [transcript, setTranscript] = useState("");
  const [typed, setTyped] = useState("");
  const [outcome, setOutcome] = useState<VoiceOutcome | null>(null);
  const [failure, setFailure] = useState<RecognitionFailure | null>(null);
  const [notice, setNotice] = useState("");

  const listenerRef = useRef<Listener | null>(null);
  const activeRef = useRef(false);
  const modeRef = useRef<Mode>("idle");
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // L'écoute se relance elle-même après une fin sans résultat : le rappel passe par une
  // ref plutôt que de capturer sa propre déclaration (le fichier suit déjà ce motif).
  const restartRef = useRef<() => void>(() => undefined);
  modeRef.current = mode;

  const supported = recognitionSupported();
  // Ce que la synthèse utilise RÉELLEMENT : une voix non française est déclarée (FR-012).
  const voiceReport = speechSupported() ? describeSpeechVoice() : null;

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

      const result = await useKelyos.getState().runVoiceCommand(trimmed);
      setOutcome(result);
      setMode("speaking");
      speak(result.message, {
        onEnd: () => setMode("idle"),
        onError: (err) => {
          // Un échec de synthèse est affiché, et le texte RESTE à l'écran (FR-014).
          setNotice(err.message);
          setMode("idle");
        },
        onTruncate: (info) =>
          setNotice(
            `Lecture tronquée : ${info.spoken} caractères lus sur ${info.total}. Le texte complet reste affiché.`,
          ),
      });
    },
    [],
  );

  const startListening = useCallback(() => {
    if (!activeRef.current || !supported) return;
    stopSpeaking();
    setTranscript("");
    setFailure(null);
    setMode("listening");

    const listener = listen({
      onResult: (text, final) => {
        setTranscript(text);
        if (final && text.trim()) void run(text);
      },
      onEnd: () => {
        // Rejouer l'écoute n'a de sens que si RIEN n'a échoué : une erreur fatale rejouée
        // en boucle mentirait sur l'état (micro refusé, service injoignable…).
        if (!activeRef.current || modeRef.current !== "listening") return;
        clearRetry();
        retryRef.current = setTimeout(() => restartRef.current(), 400);
      },
      onError: (err) => {
        setFailure(err);
        if (err.fatal) {
          clearRetry();
          setMode("idle");
        }
      },
    });

    listenerRef.current = listener;
    if (!listener) setMode("idle");
  }, [run, supported]);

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
      return;
    }
    activeRef.current = false;
    clearRetry();
    listenerRef.current?.stop();
    listenerRef.current = null;
    stopSpeaking();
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
      : LABELS[mode]
    : LABELS[mode];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[170] flex flex-col items-center justify-center"
          data-testid="voice-orb"
        >
          <div className="absolute inset-0 bg-black/70 backdrop-blur-2xl" />

          <button
            onClick={() => setOpen(false)}
            className="absolute right-6 top-6 z-10 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20"
            data-testid="voice-close"
          >
            <Icon name="X" size={14} /> Fermer · Échap
          </button>

          <div className="relative flex w-full max-w-2xl flex-col items-center gap-7 px-6">
            {/* l'orbe */}
            <button
              onClick={() => {
                if (!supported) return;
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
                className="relative grid h-28 w-28 place-items-center rounded-full"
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
                {PRIVACY_NOTICE}
              </p>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

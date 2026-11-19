"use client";

/**
 * KelyOS — scène vocale ultra-épurée (spec 060, US6 / FR-017..025).
 *
 *_overlay plein écran sans carte ni panneau_ : heure + date au-dessus de
 * l'orbe, zone de statut sous l'orbe (deux flux façon Jarvis : transcription
 * « VOUS › » puis réponse avec curseur et libellé d'état), et les 3 icônes
 * de contrôle (`VoiceControls`) tout en dessous. Tout est posé directement
 * sur le wallpaper — aucun fond, contour ou ombre de carte.
 *
 * Source unique : `useVoiceControl.snap` (état publié par VoicePanel).
 */
import { useEffect, useState } from "react";
import { useVoiceControl } from "@/store/useVoiceControl";
import VoiceControls from "./VoiceControls";

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const PHASE_LABEL: Record<string, string> = {
  idle: "prêt",
  listening: "écoute",
  thinking: "réflexion…",
  speaking: "réponse",
  "waiting-approval": "validation #09 requise",
  interrupted: "écoute",
  ended: "session terminée",
};

export default function VoiceStage() {
  const snap = useVoiceControl((s) => s.snap);
  const now = useClock();
  // Disparition progressive : le tour (question + réponse) reste lisible
  // ~8 s après la fin de la parole, puis s'estompe — jamais de accumulation.
  const [gone, setGone] = useState(false);
  const turnKey = `${snap.turnHeard}${snap.turnReply}`;
  useEffect(() => setGone(false), [turnKey]);

  const phase = PHASE_LABEL[snap.fsm] ?? snap.fsm;
  const streaming = snap.fsm === "thinking" || snap.fsm === "speaking";
  const heard = snap.turnHeard.trim();
  const reply = snap.turnReply.trim();
  const degraded = snap.degraded ?? [];
  const settled =
    !streaming &&
    snap.fsm !== "waiting-approval" &&
    !snap.pendingLabel &&
    !snap.error &&
    (heard.length > 0 || reply.length > 0);
  useEffect(() => {
    if (!settled) { setGone(false); return; }
    const t = setTimeout(() => setGone(true), 8000);
    return () => clearTimeout(t);
  }, [settled, turnKey]);

  const visible = heard || reply || streaming || snap.error || snap.pendingLabel || degraded.length > 0;

  return (
    <>
      {/* Heure + date — calque BAS (sous les fenêtres, comme un widget de
          bureau) : une application ouverte ne doit jamais passer dessous. */}
      <div className="pointer-events-none fixed inset-0 z-[6]">
        <div className="absolute left-1/2 top-[14%] -translate-x-1/2 text-center">
          <div
            className="text-[64px] font-semibold leading-none tracking-tight tabular-nums text-white"
            style={{ textShadow: "0 2px 32px rgba(0,0,0,0.5)" }}
          >
            {now ? now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--:--"}
          </div>
          <div className="mt-2.5 text-[15px] font-medium tracking-wide text-white/65">
            {now
              ? now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })
              : ""}
          </div>
        </div>
      </div>

      {/* Zone de statut sous l'orbe — tour Q/R (question ambre → réponse
          claire → estompage) + contrôles. Calque HAUT, posé sur le fond. */}
      <div className="pointer-events-none fixed inset-0 z-[109]">
      {visible && (
        <div
          data-testid="voice-turn-zone"
          className={`absolute left-1/2 top-[71%] w-[min(680px,88vw)] -translate-x-1/2 text-center transition-opacity duration-700 ${gone ? "opacity-0" : "opacity-100"}`}
        >
          {heard && (
            <div
              className="text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-200/85"
              style={{ textShadow: "0 0 12px rgba(0,0,0,0.5)" }}
            >
              VOUS › {heard}
            </div>
          )}
          <div
            className="mt-2 text-[18px] font-medium leading-snug text-white/90"
            style={{ textShadow: "0 1px 18px rgba(0,0,0,0.55)" }}
          >
            {reply || (
              <span className="text-white/45">{snap.connecting ? "connexion…" : phase}</span>
            )}
            {streaming && (
              <span className="ml-1 inline-block h-[1em] w-[9px] translate-y-[2px] animate-pulse bg-cyan-300/90" />
            )}
          </div>
          {snap.pendingLabel && (
            <div className="mt-2 text-[12px] tracking-wide text-violet-200/80">{snap.pendingLabel}</div>
          )}
          {snap.error && !reply && (
            <div className="mt-2 text-[12px] tracking-wide text-rose-200/80">{snap.error}</div>
          )}
          {degraded.length > 0 && (
            <div className="mt-2 text-[11px] tracking-wide text-amber-200/70">
              ⚠ {degraded.join(" · ")} indisponible(s) — mode dégradé honnête
            </div>
          )}
        </div>
      )}

      {/* 3 icônes de contrôle — sous la zone de statut (FR-020). */}
      <div className="absolute left-1/2 top-[83%] -translate-x-1/2">
        <VoiceControls />
      </div>
      </div>
    </>
  );
}

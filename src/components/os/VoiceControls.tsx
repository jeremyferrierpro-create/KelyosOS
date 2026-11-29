"use client";

/**
 * KelyOS — contrôles vocaux (spec 060, US6 / FR-020).
 *
 * Trois icônes SEULES, sans texte ni console : micro (activer/stop session),
 * mute (couper le micro, session armée), écoute continue (VAD on/off).
 * État actif reflété par un anneau ; actions via `useVoiceControl.api` —
 * une seule session micro/WS, jamais de doublon (FR-023).
 */
import { useState } from "react";
import { useVoiceControl } from "@/store/useVoiceControl";
import { useBriefing } from "@/store/useBriefing";
import Icon from "@/components/ui/Icon";

function ControlButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`pointer-events-auto grid h-11 w-11 place-items-center rounded-full border transition-all duration-200 ${
        disabled
          ? "cursor-default border-white/5 text-white/25"
          : active
            ? "border-white/25 bg-white/10 text-white shadow-[0_0_18px_rgba(140,180,255,0.25)]"
            : "border-white/10 text-white/60 hover:border-white/25 hover:bg-white/10 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

export default function VoiceControls() {
  const snap = useVoiceControl((s) => s.snap);
  const api = useVoiceControl((s) => s.api);
  // Saisie texte : même cerveau + même voix TTS que la parole — utile quand
  // le micro est indisponible ou pour coller une demande longue.
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState("");

  const enginesReady = snap.enginesReady;
  const sessionOn = snap.sessionActive || snap.connecting;

  const submit = () => {
    const q = draft.trim();
    if (!q) return;
    api?.askText(q);
    setDraft("");
    setTyping(false);
  };

  return (
    <div className="flex flex-col items-center gap-2">
    {typing && (
      <form
        className="pointer-events-auto flex items-center gap-2"
        onSubmit={(e) => { e.preventDefault(); submit(); }}
      >
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Écrire à Kelyos…"
          className="w-64 rounded-full border border-white/15 bg-black/50 px-4 py-2 text-[13px] text-white placeholder-white/35 outline-none backdrop-blur-md focus:border-cyan-300/50"
          data-testid="voice-text-input"
        />
        <button
          type="submit"
          aria-label="Envoyer la question écrite"
          className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-white/10 text-white/80 transition hover:bg-white/20"
        >
          <Icon name="Send" size={15} strokeWidth={1.8} />
        </button>
      </form>
    )}
    <div className="flex items-center gap-3" role="toolbar" aria-label="Contrôles vocaux">
      {/* Micro — activer / arrêter la session vocale. */}
      <ControlButton
        label={sessionOn ? "Arrêter la session vocale" : "Activer la session vocale"}
        active={sessionOn}
        disabled={!enginesReady && !sessionOn}
        onClick={() => {
          if (!api) return;
          if (sessionOn) api.stop();
          else api.start();
        }}
      >
        {snap.connecting ? (
          <Icon name="Loader" size={17} className="animate-spin-slow" />
        ) : (
          <Icon name="Mic" size={17} strokeWidth={1.8} />
        )}
      </ControlButton>

      {/* Mute — coupe le micro, la session reste armée. */}
      <ControlButton
        label={snap.muted ? "Rétablir le micro" : "Couper le micro"}
        active={snap.muted}
        disabled={!sessionOn}
        onClick={() => api?.toggleMute()}
      >
        <Icon name={snap.muted ? "MicOff" : "Mic"} size={17} strokeWidth={1.8} />
      </ControlButton>

      {/* Écoute continue — VAD permanente on/off. */}
      <ControlButton
        label={snap.continuous ? "Désactiver l'écoute continue" : "Activer l'écoute continue"}
        active={snap.continuous}
        disabled={!sessionOn}
        onClick={() => api?.setContinuous(!snap.continuous)}
      >
        <Icon name="AudioLines" size={17} strokeWidth={1.8} />
      </ControlButton>

      {/* Clavier — poser une question ÉCRITE : même cerveau, même voix. */}
      <ControlButton
        label={typing ? "Refermer la saisie" : "Poser une question écrite"}
        active={typing}
        onClick={() => setTyping((v) => !v)}
      >
        <Icon name="Keyboard" size={17} strokeWidth={1.8} />
      </ControlButton>

      {/* Briefing — specs/070 : ré-ouvre l'overlay sur l'artefact persisté
          du jour (jamais régénéré). */}
      <ControlButton
        label="Briefing du jour"
        onClick={() => void useBriefing.getState().openToday("briefing")}
      >
        <Icon name="Sunrise" size={17} strokeWidth={1.8} />
      </ControlButton>
    </div>
    </div>
  );
}

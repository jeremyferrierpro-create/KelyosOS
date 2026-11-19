"use client";

/**
 * KelyOS — CONFIGURATION vocale (Paramètres → Voix, spec 060 phase 2 +
 * bibliothèque de voix).
 *
 * Uniquement des réglages persistés — les CONTRÔLES (micro, muet, écoute
 * continue, transcript) vivent sur la console vocale permanente, pas ici.
 *
 * Bibliothèque de voix : catalogue FERMÉ servi par /api/voice/library,
 * prévisualisation réelle via /api/voice/speak (Piper FR local). La voix
 * choisie est persistée (`kelyos.voice.voice`) et lue par VoicePanel à
 * chaque prise de parole — le changement s'applique sans redémarrage.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useVoiceControl } from "@/store/useVoiceControl";
import VoiceStudioPanel from "@/components/apps/VoiceStudioPanel";

const AUTOSTART_KEY = "kelyos.voice.autostart";
const VOICE_KEY = "kelyos.voice.voice";
const DEFAULT_VOICE = "kelyos";

interface LibraryVoice {
  id: string;
  label: string;
  gender: "female" | "male" | "unknown";
  lang: string;
  engine: string;
  description: string;
  isDefault: boolean;
  sampleText: string;
  available: boolean;
}

interface LibraryPayload {
  ok: boolean;
  defaultVoice: string;
  tts: { state: string; detail: string };
  voicestudio?: { state: string; engine: string | null; detail: string };
  voices: LibraryVoice[];
}

export default function VoiceSettings() {
  const snap = useVoiceControl((s) => s.snap);
  const [autostart, setAutostart] = useState(false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState("");
  const [voiceId, setVoiceId] = useState(DEFAULT_VOICE);
  const [library, setLibrary] = useState<LibraryVoice[] | null>(null);
  const [ttsState, setTtsState] = useState<string>("declared");
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewCtx = useRef<AudioContext | null>(null);
  const [micLevel, setMicLevel] = useState<number | null>(null); // RMS 0..1 pendant le test
  const [micTesting, setMicTesting] = useState(false);
  const [micDiag, setMicDiag] = useState<string>(""); // état piste/contexte affiché
  const micTestStop = useRef<(() => void) | null>(null);

  /** Recharge la bibliothèque — appelée aussi après une action VoiceStudio. */
  const loadLibrary = useCallback(async () => {
    try {
      const r = await fetch("/api/voice/library");
      if (!r.ok) return;
      const body = (await r.json()) as LibraryPayload;
      if (body.ok) {
        setLibrary(body.voices);
        setTtsState(body.tts.state);
        // La voix persistée peut avoir disparu du catalogue → défaut.
        if (body.defaultVoice && !body.voices.some((v) => v.id === voiceId)) {
          setVoiceId(body.defaultVoice);
        }
      }
    } catch { setLibrary([]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      setAutostart(window.localStorage.getItem(AUTOSTART_KEY) === "1");
      setMicId(window.localStorage.getItem("kelyos.voice.mic") ?? "");
      const saved = window.localStorage.getItem(VOICE_KEY);
      if (saved) setVoiceId(saved);
    } catch { /* storage indisponible */ }
    const load = async () => {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        setMics(devs.filter((d) => d.kind === "audioinput"));
      } catch { /* permissions absentes → liste vide */ }
    };
    void load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);

    // Bibliothèque de voix — catalogue + disponibilité mesurée côté serveur.
    void loadLibrary();
    return () => {
      navigator.mediaDevices?.removeEventListener?.("devicechange", load);
      micTestStop.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chooseMic = (id: string) => {
    setMicId(id);
    try { window.localStorage.setItem("kelyos.voice.mic", id); } catch { /* noop */ }
  };

  const preview = useCallback(async (v: LibraryVoice) => {
    if (previewing) return;
    setPreviewing(v.id);
    setPreviewError(null);
    try {
      previewCtx.current ??= new AudioContext();
      const ctx = previewCtx.current;
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ voice: v.id, text: v.sampleText }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ab = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(ab);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start();
    } catch {
      setPreviewError(`Aperçu impossible pour ${v.label} — moteur TTS indisponible.`);
    } finally {
      setPreviewing(null);
    }
  }, [previewing]);

  const chooseVoice = useCallback((v: LibraryVoice) => {
    setVoiceId(v.id);
    try { window.localStorage.setItem(VOICE_KEY, v.id); } catch { /* noop */ }
    // La voix de l'assistante se démontre : sa sélection lance le test audio.
    if (v.id === "kelyos") void preview(v);
  }, [preview]);

  /**
   * Test micro en direct : capture 6 s du périphérique choisi et affiche
   * le niveau RMS réel — distingue « périphérique muet » (barre plate)
   * de « parole non détectée ». Zéro navigateur→OS→matériel.
   */
  const testMic = useCallback(async () => {
    if (micTesting) { micTestStop.current?.(); return; }
    setMicTesting(true);
    setMicLevel(0);
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    const cleanup = () => {
      cancelAnimationFrame(raf);
      try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
      void ctx?.close().catch(() => {});
      setMicTesting(false);
      setMicLevel(null);
      micTestStop.current = null;
    };
    micTestStop.current = cleanup;
    try {
      const base = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } as MediaTrackConstraints;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: micId ? { ...base, deviceId: { exact: micId } } : base,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: base });
      }
      const tr = stream.getAudioTracks()[0];
      const settings = tr?.getSettings() ?? {};
      setMicDiag(`piste: ${tr?.label ?? "?"} · muted=${tr?.muted} · ${tr?.readyState} · ${settings.sampleRate ?? "?"}Hz/${settings.channelCount ?? "?"}ch`);
      tr?.addEventListener("mute", () => setMicDiag((d) => `${d} · ⚠ COUPÉE`));
      tr?.addEventListener("unmute", () => setMicDiag((d) => `${d} · rétablie`));
      ctx = new AudioContext();
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      setMicDiag((d) => `${d} · ctx=${ctx?.state}`);
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const t0 = Date.now();
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        setMicLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4)); // ×4 : parole ~0,05→0,2 visible
        if (Date.now() - t0 < 6000) raf = requestAnimationFrame(tick);
        else cleanup();
      };
      raf = requestAnimationFrame(tick);
    } catch {
      cleanup();
    }
  }, [micTesting, micId]);

  // Si le test avec traitement audio (EC/NS/AGC) reste muet, on retente
  // SANS traitement : certains périphériques USB sont réduits au silence
  // par le module de traitement Chrome — diagnostic + piste de secours.
  const testMicRaw = useCallback(async () => {
    if (micTesting) { micTestStop.current?.(); return; }
    setMicTesting(true);
    setMicLevel(0);
    setMicDiag("test SANS traitement audio…");
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    const cleanup = () => {
      cancelAnimationFrame(raf);
      try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
      void ctx?.close().catch(() => {});
      setMicTesting(false);
      setMicLevel(null);
      micTestStop.current = null;
    };
    micTestStop.current = cleanup;
    try {
      const dev = micId ? { deviceId: { exact: micId } } : {};
      stream = await navigator.mediaDevices.getUserMedia({ audio: dev });
      const tr = stream.getAudioTracks()[0];
      setMicDiag(`brut: ${tr?.label ?? "?"} · muted=${tr?.muted} · ${tr?.readyState}`);
      ctx = new AudioContext();
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      setMicDiag((d) => `${d} · ctx=${ctx?.state}`);
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const t0 = Date.now();
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        setMicLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        if (Date.now() - t0 < 6000) raf = requestAnimationFrame(tick);
        else cleanup();
      };
      raf = requestAnimationFrame(tick);
    } catch {
      cleanup();
    }
  }, [micTesting, micId]);

  const toggleAutostart = () => {
    setAutostart((v) => {
      const next = !v;
      try { window.localStorage.setItem(AUTOSTART_KEY, next ? "1" : "0"); } catch { /* noop */ }
      return next;
    });
  };

  return (
    <div className="space-y-3 py-1">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[12px] text-text0">Démarrer l&apos;écoute au lancement</div>
          <div className="text-[10px] text-text3">
            Active la session vocale dès que les moteurs sont prêts — Kelyos vous écoute sans manipulation.
          </div>
        </div>
        <button
          onClick={toggleAutostart}
          role="switch"
          aria-checked={autostart}
          className={`relative h-6 w-11 shrink-0 rounded-full transition ${autostart ? "bg-accent" : "bg-white/10"}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${autostart ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[12px] text-text0">Micro</div>
          <div className="text-[10px] text-text3">
            Entrée audio de la session vocale — prend effet à la prochaine session.
          </div>
        </div>
        <select
          value={micId}
          onChange={(e) => chooseMic(e.target.value)}
          className="w-52 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
          data-testid="voice-mic-device"
        >
          <option value="" className="bg-bg2">Défaut système</option>
          {mics.map((m) => (
            <option key={m.deviceId} value={m.deviceId} className="bg-bg2">
              {m.label || `Micro ${m.deviceId.slice(0, 8)}`}
            </option>
          ))}
        </select>
      </div>

      {/* Test micro en direct — niveau RMS réel du périphérique choisi.
          Barre plate en parlant = périphérique muert (Windows/matériel). */}
      <div className="flex items-center gap-3" data-testid="voice-mic-test">
        <button
          onClick={() => void testMic()}
          className={`rounded-lg border px-3 py-1.5 text-[11px] transition ${micTesting ? "border-red-400/60 text-red-300" : "border-line text-text1 hover:border-accent/60"}`}
        >
          {micTesting ? "Stop" : "Tester le micro"}
        </button>
        <button
          onClick={() => void testMicRaw()}
          disabled={micTesting}
          className="rounded-lg border border-line px-3 py-1.5 text-[11px] text-text2 transition hover:border-accent/60 disabled:opacity-40"
          title="Capture sans annulation d'écho / bruit / gain — isole le traitement Chrome"
        >
          Test brut
        </button>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/5">
          <div
            className={`h-full rounded-full transition-[width] duration-75 ${micLevel !== null && micLevel > 0.02 ? "bg-emerald-400" : "bg-accent/70"}`}
            style={{ width: `${Math.round((micLevel ?? 0) * 100)}%` }}
          />
        </div>
        {micLevel !== null && (
          <span className="w-10 text-right text-[10px] text-text3">
            {micLevel < 0.005 ? "muet" : `${Math.round(micLevel * 100)}%`}
          </span>
        )}
      </div>
      {micDiag && <div className="text-[10px] text-text3" data-testid="voice-mic-diag">{micDiag}</div>}

      {/* Bibliothèque de voix — voix française synthétisée localement (Piper).
          La voix choisie est utilisée par TOUTES les réponses vocales. */}
      <div className="border-t border-line pt-2">
        <div className="flex items-center justify-between">
          <div className="text-[12px] text-text0">Voix de Kelyos</div>
          <div className={`text-[10px] ${ttsState === "connected" ? "text-good" : "text-warn"}`}>
            {ttsState === "connected" ? "● synthèse FR disponible" : "○ synthèse indisponible"}
          </div>
        </div>
        <div className="mt-0.5 text-[10px] text-text3">
          La voix du moteur LLM est remplacée par une voix française dédiée — écoutez avant de choisir.
        </div>
        {previewError && <div className="mt-1 text-[10px] text-bad">{previewError}</div>}
        <div className="mt-2 grid grid-cols-2 gap-1.5" data-testid="voice-library">
          {(library ?? []).map((v) => {
            const selected = v.id === voiceId;
            return (
              <button
                key={v.id}
                onClick={() => chooseVoice(v)}
                disabled={!v.available}
                className={`group rounded-lg border px-2.5 py-2 text-left transition ${
                  selected
                    ? "border-accent bg-accent/10"
                    : v.available
                      ? "border-line bg-black/20 hover:border-accent/50"
                      : "border-line bg-black/10 opacity-50"
                }`}
                data-testid={`voice-card-${v.id}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[12px] text-text0">
                      {v.label}
                      {v.isDefault && <span className="ml-1.5 text-[9px] text-accent">défaut</span>}
                    </div>
                    <div className="text-[9px] text-text3">
                      {v.gender === "female" ? "féminine" : v.gender === "male" ? "masculine" : "externe"} · {v.lang}
                      {!v.available && " · indisponible"}
                    </div>
                  </div>
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`Écouter ${v.label}`}
                    onClick={(e) => { e.stopPropagation(); void preview(v); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); void preview(v); } }}
                    className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[10px] text-text2 transition hover:border-accent hover:text-accent"
                  >
                    {previewing === v.id ? "…" : "▶"}
                  </span>
                </div>
                <div className="mt-1 line-clamp-2 text-[9px] leading-snug text-text3">{v.description}</div>
              </button>
            );
          })}
          {library === null && (
            <div className="col-span-2 text-[10px] text-text3">Chargement de la bibliothèque…</div>
          )}
          {library !== null && library.length === 0 && (
            <div className="col-span-2 text-[10px] text-warn">Bibliothèque vide ou session requise.</div>
          )}
        </div>
      </div>

      {/* specs/067 — voix externes VoiceStudio : inventaire, consentement,
          enregistrement #09, création clone/design, révocation. */}
      <VoiceStudioPanel onVoicesChanged={() => void loadLibrary()} />

      <div className="space-y-1 border-t border-line pt-2 text-[11px]">
        <div className={snap.enginesReady ? "text-good" : "text-warn"}>
          {snap.enginesReady ? "●" : "○"} Moteurs vocaux — {snap.enginesReady ? "prêts" : "indisponibles"}
        </div>
        <div className={snap.vadReady ? "text-good" : "text-warn"}>
          {snap.vadReady ? "●" : "○"} VAD Silero — {snap.vadReady ? "détection parole active" : "chargement…"}
        </div>
        <div className="text-text3">
          Session : {snap.sessionActive ? "active" : "inactive"} — {snap.fsm}
        </div>
        {snap.error && <div className="text-bad">{snap.error}</div>}
        {(snap.degraded ?? []).length > 0 && (
          <div className="text-warn">
            ⚠ Dégradé : {snap.degraded.join(" · ")} — la voix reste utilisable en mode réduit.
          </div>
        )}
      </div>

      <p className="text-[10px] leading-relaxed text-text3">
        Les contrôles de session (micro, muet, écoute continue) et le transcript
        se trouvent sur la console vocale en bas à droite de l&apos;écran — la même
        que l&apos;orbe du bureau.
      </p>
    </div>
  );
}

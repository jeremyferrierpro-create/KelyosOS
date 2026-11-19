"use client";

/**
 * KelyOS — pont de contrôle vocal (spec 060 phase 2).
 *
 * `VoicePanel` (monté une seule fois dans MenuBar, headless) expose ici son
 * API et son état : les onglets Paramètres (« Voix », « Orbe ») pilotent la
 * session sans monter une seconde instance du moteur — une seule session
 * micro/WebSocket/orbe à la fois, jamais de doublon.
 */
import { create } from "zustand";

export interface VoiceControlApi {
  /** Active la session vocale (WS + micro + VAD). */
  start: () => void;
  /** Ferme la session et libère micro/WebSocket. */
  stop: () => void;
  /** Push-to-talk à bascule : appui = parle, second appui = envoie. */
  pttToggle: () => void;
  /** Coupe/remet le micro (la session et l'écoute restent armées). */
  toggleMute: () => void;
  /** Écoute continue VAD on/off — off = seul le PTT capte. */
  setContinuous: (on: boolean) => void;
  /** Question TAPÉE : répondue par le cerveau configuré puis parlée (TTS). */
  askText: (text: string) => void;
}

export interface VoiceSnapshot {
  /** Moteurs prêts (llama-server + session kernel). */
  enginesReady: boolean;
  connecting: boolean;
  sessionActive: boolean;
  fsm: string;
  muted: boolean;
  continuous: boolean;
  ptt: boolean;
  vadReady: boolean;
  error: string | null;
  /** Réponse de Kelyos en cours/dernier texte (delta output_text). */
  transcript: string;
  /** Dernière transcription brute de l'utilisateur (flux « VOUS › »). */
  heard: string;
  /** Tour courant — question utilisateur (couleur ambre sous l'orbe). */
  turnHeard: string;
  /** Tour courant — réponse parlée (couleur claire, disparaît après le tour). */
  turnReply: string;
  /** États honnêtes des moteurs (probe /api/voice/status). */
  llamaState: string;
  ollamaState: string;
  /** T042 — composants vocaux dégradés/absents, nommés (jamais masqués). */
  degraded: string[];
  /** Proposition #09 en attente de consentement (libellé court). */
  pendingLabel: string | null;
}

interface VoiceControlState {
  api: VoiceControlApi | null;
  snap: VoiceSnapshot;
  setApi: (api: VoiceControlApi | null) => void;
  setSnap: (snap: Partial<VoiceSnapshot>) => void;
}

const EMPTY_SNAP: VoiceSnapshot = {
  enginesReady: false,
  connecting: false,
  sessionActive: false,
  fsm: "idle",
  muted: false,
  continuous: true,
  ptt: false,
  vadReady: false,
  error: null,
  transcript: "",
  heard: "",
  turnHeard: "",
  turnReply: "",
  llamaState: "declared",
  ollamaState: "declared",
  degraded: [],
  pendingLabel: null,
};

export const useVoiceControl = create<VoiceControlState>((set) => ({
  api: null,
  snap: EMPTY_SNAP,
  setApi: (api) => set({ api }),
  setSnap: (snap) => set((s) => ({ snap: { ...s.snap, ...snap } })),
}));

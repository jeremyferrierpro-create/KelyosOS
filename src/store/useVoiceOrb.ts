/**
 * KelyOS — pont vocal ↔ orbe 3D (spec 060).
 *
 * Store minimal partagé entre VoicePanel (qui connaît la FSM et le niveau
 * audio) et KelyosOrb (qui pilote le moteur Three.js des orbes Jarvis).
 * `api` = l'objet retourné par createOrb() — injecté par KelyosOrb.
 */
import { create } from "zustand";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

export interface OrbApi {
  setState(s: string): void;
  setVolume(v: number): void;
  triggerDemo(): void;
  destroy(): void;
  setTheme(theme: string): void;
  triggerEchoConstruction?(duration?: number): void;
}

interface VoiceOrbState {
  orbState: OrbState;
  /** Niveau audio normalisé 0..1 — pilote la réactivité « son » de l'orbe. */
  volume: number;
  api: OrbApi | null;
  setOrbState: (s: OrbState) => void;
  setVolume: (v: number) => void;
  setApi: (api: OrbApi | null) => void;
}

export const useVoiceOrb = create<VoiceOrbState>((set) => ({
  orbState: "idle",
  volume: 0,
  api: null,
  setOrbState: (orbState) => set({ orbState }),
  setVolume: (volume) => set({ volume }),
  setApi: (api) => set({ api }),
}));

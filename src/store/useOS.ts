"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { nanoid } from "nanoid";
import { APP_MAP, type AppId, type WallpaperId } from "@/lib/apps";
import type { NavTarget } from "@/lib/navigation/target";

export interface Win {
  id: string;
  appId: AppId;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  minimized: boolean;
  maximized: boolean;
  prev?: { x: number; y: number; w: number; h: number };
  launchAt: number;
}

export interface Notif {
  id: string;
  title: string;
  body: string;
  icon?: string;
  color?: string;
  ts: number;
}

export type BrainKind = "simulated" | "api" | "local" | "ollama";

/** Modèle Ollama par usage : la voix et chaque moteur choisissent le plus adapté. */
export type VoiceModelRole = "converse" | "tools" | "code";

export const VOICE_MODEL_ROLES: Record<VoiceModelRole, { label: string; description: string }> = {
  converse: { label: "Conversation", description: "Dialogue naturel, questions/réponses (rapide, français)" },
  tools: { label: "Outils & planification", description: "Appels d'outils, JSON strict, missions" },
  code: { label: "Code", description: "Génération et édition de code" },
};

/** Modèles Ollama détectés sur `ollama list` (10/11/2026) — modifiables par surcharge. */
export const KNOWN_OLLAMA_MODELS = [
  "lfm3:1.7b",
  "lfm2.5:8b",
  "lfm2.5:24b",
  "hf.co/LiquidAI/LFM3-VL-2B-GGUF",
  "hf.co/LiquidAI/LFM3-Audio-2B-GGUF",
  "hf.co/LiquidAI/LFM3-Omni-2B-GGUF",
  "gemma4:e2b",
  "qwen3:4b",
  "qwen2.5-coder:3b",
  "qwen3:1.7b",
] as const;

/**
 * Affectation par défaut : benchmark `scripts/bench-voice-router.ts` (12/11/2026)
 * — précision identique mesurée, lfm3:1.7b ~2,7× plus rapide que lfm2.5:8b.
 */
export const DEFAULT_VOICE_MODELS: Record<VoiceModelRole, string> = {
  converse: "lfm3:1.7b",
  tools: "lfm3:1.7b",
  code: "lfm3:1.7b",
};

export interface Settings {
  accent: string;
  wallpaper: WallpaperId;
  voiceEnabled: boolean;
  reduceMotion: boolean;
  /** which intelligence source agents use */
  brain: BrainKind;
  /** legacy mirror of brain === "api"; kept for older persisted state */
  useReal: boolean;
  apiProvider: "openai" | "anthropic";
  apiKey: string;
  apiModel: string;
  /** si true, la clé API est stockée chiffrée côté serveur (table settings) et non en mémoire navigateur */
  useServerKey: boolean;
  /** selected in-browser model id */
  localModel: string;
  /** modèle Ollama par usage (conversation, outils, code) — surchargeable */
  voiceModels: Record<VoiceModelRole, string>;
  /** mode d'affichage de l'orbe vocal : docké (non-bloquant) ou plein écran */
  voiceLayout: "docked" | "overlay";
}

interface OSState {
  booted: boolean;
  wins: Win[];
  topZ: number;
  spotlightOpen: boolean;
  controlCenterOpen: boolean;
  kelyosMenuOpen: boolean;
  notifCenterOpen: boolean;
  voiceMode: boolean;
  voiceDocked: boolean;
  voiceLayout: "docked" | "overlay";
  notifs: Notif[];
  settings: Settings;
  /**
   * Feature 023 (P058) — intention de navigation EN ATTENTE, éphémère par construction :
   * jamais persistée (le `partialize` ne garde que `settings`), consommée une seule fois,
   * et refusée dès que l'epoch de session ne correspond plus (D1/D4).
   */
  navTarget: NavTarget | null;

  setBooted: (b: boolean) => void;
  /** Ouvre (ou ramène) l'application ; `target` ne concerne QUE `appId`, sinon il est écarté. */
  openApp: (appId: AppId, target?: NavTarget | null) => void;
  /** Consomme la cible si elle vise `appId` sous `epoch` ; la purge dans tous les cas. */
  consumeNavTarget: (appId: AppId, epoch: number) => NavTarget | null;
  clearNavTarget: () => void;
  closeWin: (id: string) => void;
  focusWin: (id: string) => void;
  minimizeWin: (id: string) => void;
  toggleMaximize: (id: string, viewport: { w: number; h: number }) => void;
  moveWin: (id: string, x: number, y: number) => void;
  resizeWin: (id: string, w: number, h: number, x?: number, y?: number) => void;
  isOpen: (appId: AppId) => boolean;

  setSpotlight: (b: boolean) => void;
  setControlCenter: (b: boolean) => void;
  setKelyosMenu: (b: boolean) => void;
  setNotifCenter: (b: boolean) => void;
  setVoiceMode: (b: boolean) => void;
  setVoiceDocked: (b: boolean) => void;
  setVoiceLayout: (l: "docked" | "overlay") => void;

  notify: (n: Omit<Notif, "id" | "ts">) => void;
  dismissNotif: (id: string) => void;
  clearNotifs: () => void;

  setSettings: (p: Partial<Settings>) => void;
}

const DEFAULT_SETTINGS: Settings = {
  accent: "#7c6cff",
  wallpaper: "aurora",
  voiceEnabled: true,
  reduceMotion: false,
  brain: "simulated",
  useReal: false,
  apiProvider: "openai",
  apiKey: "",
  apiModel: "",
  useServerKey: false,
  localModel: "Llama-3.2-1B-Instruct-q4f16_1-MLC",
  voiceModels: { ...DEFAULT_VOICE_MODELS },
  voiceLayout: "docked",
};

const MENU_BAR_H = 30;

function nextPosition(count: number, w: number, h: number) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const baseX = Math.max(40, (vw - w) / 2 - 80);
  const baseY = Math.max(MENU_BAR_H + 16, (vh - h) / 2 - 60);
  const off = (count % 6) * 28;
  return { x: baseX + off, y: baseY + off };
}

export const useOS = create<OSState>()(
  persist(
    (set, get) => ({
      booted: false,
      wins: [],
      topZ: 10,
      spotlightOpen: false,
      controlCenterOpen: false,
      kelyosMenuOpen: false,
      notifCenterOpen: false,
      voiceMode: false,
  voiceDocked: false,
  voiceLayout: "docked",
      notifs: [],
      settings: DEFAULT_SETTINGS,
      navTarget: null,

      setBooted: (b) => set({ booted: b }),

      openApp: (appId, target) => {
        // Une cible qui ne vise pas cette application est ÉCARTÉE : mieux vaut une fenêtre
        // ouverte sans repère qu'un repère appliqué au mauvais écran. L'epoch, lui, est
        // vérifié à la consommation — c'est le seul juge de la visibilité (D4).
        const pending = target === undefined ? get().navTarget : target && target.to === appId ? target : null;
        const existing = get().wins.find((w) => w.appId === appId);
        const z = get().topZ + 1;
        if (existing) {
          set((s) => ({
            topZ: z,
            navTarget: pending,
            wins: s.wins.map((w) =>
              w.id === existing.id ? { ...w, minimized: false, z } : w,
            ),
          }));
          return;
        }
        const meta = APP_MAP[appId];
        const { x, y } = nextPosition(get().wins.length, meta.w, meta.h);
        const win: Win = {
          id: nanoid(8),
          appId,
          x,
          y,
          w: meta.w,
          h: meta.h,
          z,
          minimized: false,
          maximized: false,
          launchAt: Date.now(),
        };
        set((s) => ({ wins: [...s.wins, win], topZ: z, navTarget: pending }));
      },

      consumeNavTarget: (appId, epoch) => {
        const target = get().navTarget;
        if (!target) return null;
        // Une cible qui ne vise PAS cette application n'est pas consommée : elle reste en attente
        // pour son destinataire. La purger ici ferait qu'un écran ouvert en arrière-plan volerait
        // l'intention d'un autre (défaut constaté en preuve navigateur : le CRM consommait la cible
        // destinée à la facturation, qui ne recevait plus rien).
        if (target.to !== appId) return null;
        // Le destinataire, lui, la vit UNE fois : elle est purgée qu'elle soit honorée ou périmée.
        set({ navTarget: null });
        return target.epoch === epoch ? target : null;
      },

      clearNavTarget: () => set({ navTarget: null }),

      closeWin: (id) => {
        const closing = get().wins.find((w) => w.id === id);
        const target = get().navTarget;
        set((s) => ({
          wins: s.wins.filter((w) => w.id !== id),
          // Fermer l'application visée emporte l'intention : personne ne la recevra plus.
          navTarget: closing && target?.to === closing.appId ? null : target,
        }));
      },

      focusWin: (id) => {
        const z = get().topZ + 1;
        set((s) => ({
          topZ: z,
          wins: s.wins.map((w) =>
            w.id === id ? { ...w, z, minimized: false } : w,
          ),
        }));
      },

      minimizeWin: (id) =>
        set((s) => ({
          wins: s.wins.map((w) =>
            w.id === id ? { ...w, minimized: true } : w,
          ),
        })),

      toggleMaximize: (id, viewport) =>
        set((s) => ({
          wins: s.wins.map((w) => {
            if (w.id !== id) return w;
            if (w.maximized && w.prev) {
              return { ...w, maximized: false, ...w.prev, prev: undefined };
            }
            return {
              ...w,
              maximized: true,
              prev: { x: w.x, y: w.y, w: w.w, h: w.h },
              x: 0,
              y: MENU_BAR_H,
              w: viewport.w,
              h: viewport.h - MENU_BAR_H - 84,
            };
          }),
        })),

      moveWin: (id, x, y) =>
        set((s) => ({
          wins: s.wins.map((w) => (w.id === id ? { ...w, x, y } : w)),
        })),

      resizeWin: (id, w, h, x, y) =>
        set((s) => ({
          wins: s.wins.map((win) =>
            win.id === id
              ? {
                  ...win,
                  w,
                  h,
                  x: x ?? win.x,
                  y: y ?? win.y,
                }
              : win,
          ),
        })),

      isOpen: (appId) =>
        get().wins.some((w) => w.appId === appId && !w.minimized),

      setSpotlight: (b) => set({ spotlightOpen: b }),
      setControlCenter: (b) =>
        set({ controlCenterOpen: b, notifCenterOpen: false }),
      setKelyosMenu: (b) => set({ kelyosMenuOpen: b }),
      setNotifCenter: (b) =>
        set({ notifCenterOpen: b, controlCenterOpen: false }),
      setVoiceMode: (b) => set({ voiceMode: b, voiceDocked: b ? get().voiceLayout === "docked" : false }),
    setVoiceDocked: (b) => {
      // Le toggle de l'orbe suit le choix : réduire → docked, plein écran → overlay.
      // Le réglage persiste pour la prochaine ouverture.
      set({ voiceDocked: b, voiceLayout: b ? "docked" : "overlay" });
    },
    setVoiceLayout: (l) => {
      // Changer la mise en page pendant que l'orbe est ouvert l'applique aussitôt :
      // sinon le bouton Overlay semble ne rien faire.
      const open = get().voiceMode;
      set({ voiceLayout: l, ...(open ? { voiceDocked: l === "docked" } : {}) });
    },

      notify: (n) =>
        set((s) => ({
          notifs: [{ ...n, id: nanoid(8), ts: Date.now() }, ...s.notifs].slice(
            0,
            30,
          ),
        })),
      dismissNotif: (id) =>
        set((s) => ({ notifs: s.notifs.filter((n) => n.id !== id) })),
      clearNotifs: () => set({ notifs: [] }),

      setSettings: (p) =>
        set((s) => ({ settings: { ...s.settings, ...p } })),
    }),
    {
      name: "kelyos-os",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        settings: {
          ...s.settings,
          apiKey: "", // Sécurité P1 : Ne jamais persister la clé API en clair dans localStorage
        },
        voiceLayout: s.voiceLayout,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<OSState>;
        // Garde : un ancien localStorage sans voiceLayout ne doit pas écraser le défaut.
        const layout = (p as { voiceLayout?: unknown }).voiceLayout;
        const voiceLayout = layout === "overlay" || layout === "docked" ? layout : current.voiceLayout;
        return {
          ...current,
          ...p,
          voiceLayout,
          settings: { ...current.settings, ...(p.settings ?? {}) },
          // L'orbe ne reste jamais ouvert au rechargement : une voix qui écoute
          // sans geste visible est un mensonge d'état.
          voiceMode: false,
          voiceDocked: false,
        };
      },
    },
  ),
);

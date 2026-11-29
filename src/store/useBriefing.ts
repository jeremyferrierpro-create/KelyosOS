"use client";

/**
 * specs/070 T019 — état de la fenêtre briefing (overlay hors dock).
 * `currentId` = artefact affiché ; `refresh()` recharge depuis l'API.
 */
import { create } from "zustand";

export interface BriefingSummary {
  id: string;
  kind: "briefing" | "debriefing";
  localDate: string;
  version: number;
  status: string;
  spoken: string;
  createdAt: string;
}

export interface BriefingDetail extends BriefingSummary {
  facts?: Record<string, unknown>;
  sections?: { key: string; title: string; text: string; ok: boolean; error?: string }[];
  sources?: { key: string; label: string; ok: boolean; error?: string }[];
  model?: string;
  error?: string;
  finishedAt?: string;
}

interface BriefingState {
  open: boolean;
  currentId: string | null;
  detail: BriefingDetail | null;
  history: BriefingSummary[];
  loading: boolean;
  error: string | null;
  setOpen: (open: boolean) => void;
  setCurrent: (id: string | null) => void;
  /** Charge le briefing du jour (kind) et l'ouvre. */
  openToday: (kind?: "briefing" | "debriefing") => Promise<void>;
  /** Charge un artefact par id. */
  openById: (id: string) => Promise<void>;
  /** Recharge l'historique (fenêtre 62 j). */
  refreshHistory: () => Promise<void>;
}

async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const body = (await r.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!r.ok || body?.ok === false) throw new Error(body?.error?.message ?? `HTTP ${r.status}`);
  return (body?.data ?? body) as T;
}

export const useBriefing = create<BriefingState>((set, get) => ({
  open: false,
  currentId: null,
  detail: null,
  history: [],
  loading: false,
  error: null,

  setOpen: (open) => set({ open, ...(open ? {} : {}) }),
  setCurrent: (id) => {
    set({ currentId: id, detail: null });
    if (id) void get().openById(id);
  },

  openToday: async (kind = "briefing") => {
    set({ open: true, loading: true, error: null });
    try {
      const data = await fetchJson<{ briefing: BriefingDetail | null }>(
        `/api/voice/briefings/today?kind=${kind}`,
      );
      const rec = data.briefing;
      if (rec) {
        set({ currentId: rec.id, detail: rec, loading: false });
      } else {
        set({ currentId: null, detail: null, loading: false });
      }
      void get().refreshHistory();
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : "briefing indisponible" });
    }
  },

  openById: async (id) => {
    set({ loading: true, error: null });
    try {
      const data = await fetchJson<{ briefing: BriefingDetail }>(`/api/voice/briefings/${id}`);
      set({ detail: data.briefing, loading: false });
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : "briefing introuvable" });
    }
  },

  refreshHistory: async () => {
    try {
      const data = await fetchJson<{ briefings: BriefingSummary[] }>("/api/voice/briefings");
      set({ history: data.briefings ?? [] });
    } catch { /* historique = confort, jamais bloquant */ }
  },
}));

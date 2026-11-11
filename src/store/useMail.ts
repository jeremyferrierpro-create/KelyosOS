"use client";
import { create } from "zustand";
/** État éphémère uniquement : aucun message ni brouillon dans localStorage. */
export type MailVoiceAction = "read" | "reply" | "triage" | "agenda";
export const useMail = create<{
  voiceRequest: { action: MailVoiceAction; seq: number; filter?: string } | null;
  request: (action: MailVoiceAction, filter?: string) => void;
}>((set) => ({
  voiceRequest: null,
  request: (action: MailVoiceAction, filter?: string) => set((s: { voiceRequest: { seq: number } | null }) => ({ voiceRequest: { action, filter, seq: (s.voiceRequest?.seq ?? 0) + 1 } })),
}));

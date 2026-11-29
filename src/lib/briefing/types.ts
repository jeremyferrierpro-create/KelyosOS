/**
 * specs/070 — types du moteur briefing/débriefing.
 * Formes fermées alignées sur data-model.md (zod-lite à l'écriture).
 */

export type BriefingKind = "briefing" | "debriefing";
/** `compose` n'existe qu'en interne (wrapper GET /api/voice/briefing) —
 *  jamais persisté comme trigger. */
export type BriefingTrigger = "auto" | "manual" | "routine";
export type BriefingStatus = "generating" | "ready" | "failed";

export interface SourceReport {
  key: string;
  label: string;
  ok: boolean;
  error?: string;
}

export interface BriefingSection {
  key: string;
  title: string;
  text: string;
  ok: boolean;
  error?: string;
}

export interface BriefingFacts {
  /** Famille de sources → données compactées (ou marqueur d'indispo). */
  [family: string]: unknown;
}

export interface BriefingRecord {
  id: string;
  kind: BriefingKind;
  /** Date locale serveur `YYYY-MM-DD` — le « jour » métier. */
  localDate: string;
  trigger: BriefingTrigger;
  version: number;
  status: BriefingStatus;
  spoken: string;
  facts: BriefingFacts;
  sections: BriefingSection[];
  sources: SourceReport[];
  model: string;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}

export const MAX_SECTIONS = 8;
export const MAX_SPOKEN_CHARS = 4000;
export const MAX_FACTS_CHARS = 6000;
export const MAX_SOURCES = 12;

export const BRIEFING_KINDS: readonly BriefingKind[] = ["briefing", "debriefing"];
export const BRIEFING_TRIGGERS: readonly BriefingTrigger[] = ["auto", "manual", "routine"];

export function isBriefingKind(v: unknown): v is BriefingKind {
  return v === "briefing" || v === "debriefing";
}

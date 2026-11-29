/**
 * specs/079 — budgets par appel LLM du moteur documentaire.
 *
 * Module PUR : table déclarative. Chaque appel du moteur (section,
 * squelette, assemblage, doc standard, relecture) consomme un budget
 * borné — jamais un appel « libre ». Dépassement de plan (sections,
 * appels) → refus AVANT la première dépense.
 */
import { MAX_DOC_CHARS } from "./errors";

export type DocBudgetKind = "cdc-skeleton" | "cdc-section" | "cdc-assemble" | "doc-standard" | "coherence";

export interface DocBudget {
  /** Sortie max par appel (caractères persistables). */
  maxChars: number;
  /** Tokens de génération max (numPredict). */
  numPredict: number;
  /** Timeout par appel (ms) — borne dure. */
  timeoutMs: number;
  /** Sections max dans un plan (garde anti-plan-dérive). */
  maxSections: number;
  /** Appels LLM max pour un run complet du document. */
  maxCalls: number;
}

const HARD_TIMEOUT = 240_000;

export const DOC_BUDGETS: Readonly<Record<DocBudgetKind, DocBudget>> = {
  "cdc-skeleton": { maxChars: 4_000, numPredict: 1024, timeoutMs: 60_000, maxSections: 24, maxCalls: 2 },
  "cdc-section": { maxChars: MAX_DOC_CHARS, numPredict: 4096, timeoutMs: HARD_TIMEOUT, maxSections: 24, maxCalls: 32 },
  "cdc-assemble": { maxChars: MAX_DOC_CHARS, numPredict: 4096, timeoutMs: HARD_TIMEOUT, maxSections: 24, maxCalls: 4 },
  "doc-standard": { maxChars: MAX_DOC_CHARS, numPredict: 4096, timeoutMs: HARD_TIMEOUT, maxSections: 1, maxCalls: 2 },
  coherence: { maxChars: 8_000, numPredict: 2048, timeoutMs: 120_000, maxSections: 1, maxCalls: 4 },
};

export function budgetFor(kind: DocBudgetKind): DocBudget {
  const b = DOC_BUDGETS[kind];
  if (!b) throw new Error(`Budget documentaire inconnu : ${String(kind)}`);
  return b;
}

/** Budget effectif d'une section : borné par le maxChars de la spec. */
export function sectionBudget(sectionMaxChars: number): DocBudget {
  const base = DOC_BUDGETS["cdc-section"];
  return { ...base, maxChars: Math.min(sectionMaxChars, base.maxChars) };
}

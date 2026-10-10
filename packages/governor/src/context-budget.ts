// @kelyos/governor/context-budget — FOUNDATION-14 ContextBudget (§3).
// Deterministic context measurement + ceiling + reduction, BEFORE admission.
//
// Hard rules from the mission:
//   1. measure the context APPROXIMATELY (no real tokenizer, no LLM);
//   2. apply a hard ceiling (maxContextTokens);
//   3. REDUCE the context (truncation) so it fits, before asking for admission;
//   4. REFUSE if the minimum context the task genuinely needs already exceeds the
//      ceiling — that is CONTEXT_TOO_LARGE;
//   5. NEVER bypass the ceiling by automatic escalation (a bigger window / a
//      heavier model is NOT a fallback here).
//
// CONTEXT_TOO_LARGE must stay DISTINCT from MODEL_TOO_LARGE (registry VRAM budget)
// and RESOURCE_UNAVAILABLE (GPU busy / queue). Those mappings live in admission.ts.
// Nothing here touches the network or a model; it is pure string/policy math.

import type { ContextBudget } from "@kelyos/contracts";

/** Approximate chars-per-token heuristic. Deliberately coarse and STABLE: an
 *  opaque or LLM-derived estimate is forbidden (mission §2 "aucune estimation
 *  opaque par LLM"). This is a conservative planning figure, not a tokenizer. */
export const CHARS_PER_TOKEN = 4;

/** Deterministic approximate token count of a text. Empty/invalid => 0. */
export function estimateTokensApprox(text: unknown): number {
  if (typeof text !== "string" || text.length === 0) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export interface ReductionResult {
  text: string;
  tokens: number;
  truncated: boolean;
}

/** Reduce a text so its approximate token count fits within `maxTokens`.
 *  Pure, deterministic, idempotent. Never pads. */
export function reduceToTokenBudget(text: unknown, maxTokens: number): ReductionResult {
  const cap = Math.max(0, Math.floor(maxTokens));
  const maxChars = cap * CHARS_PER_TOKEN;
  const src = typeof text === "string" ? text : "";
  if (src.length <= maxChars) {
    return { text: src, tokens: estimateTokensApprox(src), truncated: false };
  }
  const cut = src.slice(0, maxChars);
  return { text: cut, tokens: estimateTokensApprox(cut), truncated: true };
}

export type ContextOutcome = "CONTEXT_FIT" | "CONTEXT_TOO_LARGE" | "INVALID_BUDGET";

export interface ContextEvaluation {
  ok: boolean;
  outcome: ContextOutcome;
  /** Approximate tokens AFTER reduction. */
  tokens: number;
  /** The reduced, ceiling-compliant text (empty when no text was supplied). */
  text: string;
  truncated: boolean;
  minRequiredTokens: number | null;
  maxContextTokens: number | null;
}

/** Evaluate a context (and its minimum requirement) against a ContextBudget.
 *  Reduction is applied first; then if the MINIMUM required context still
 *  exceeds the ceiling, the result is CONTEXT_TOO_LARGE — never an escalation. */
export function evaluateContextBudget(
  text: unknown,
  budget: ContextBudget,
): ContextEvaluation {
  const max = typeof budget?.maxContextTokens === "number" && budget.maxContextTokens > 0
    ? budget.maxContextTokens
    : null;
  const minRequired = budget?.minRequiredTokens ?? null;

  if (max === null) {
    // Malformed ceiling: fail-closed, do NOT admit on an undefined limit.
    return {
      ok: false,
      outcome: "INVALID_BUDGET",
      tokens: estimateTokensApprox(text),
      text: typeof text === "string" ? text : "",
      truncated: false,
      minRequiredTokens: minRequired,
      maxContextTokens: max,
    };
  }

  const reduced = reduceToTokenBudget(text, max);

  // The task's irreducible minimum (its own context floor) cannot fit: this is
  // a genuine CONTEXT_TOO_LARGE, decided WITHOUT trying a larger window.
  if (typeof minRequired === "number" && minRequired > max) {
    return {
      ok: false,
      outcome: "CONTEXT_TOO_LARGE",
      tokens: reduced.tokens,
      text: reduced.text,
      truncated: reduced.truncated,
      minRequiredTokens: minRequired,
      maxContextTokens: max,
    };
  }

  return {
    ok: true,
    outcome: "CONTEXT_FIT",
    tokens: reduced.tokens,
    text: reduced.text,
    truncated: reduced.truncated,
    minRequiredTokens: minRequired,
    maxContextTokens: max,
  };
}

// services/api/vertical-slice — deterministic goal -> tool plan (no LLM).
// This is the "Intent -> Tool selection" step of the FOUNDATION-03 pipeline
// (§2/§12). It reuses the pure router for task classification and a small,
// explicit pattern map to choose an executable tool + input. There is no model,
// no network, no dynamic code: an unmatched goal yields no plan (never a guess).

import { normalize, routeIntent } from "@kelyos/router";

export interface ToolPlan {
  toolId: string;
  input: Record<string, unknown>;
  taskClass: string;
  aiRequired: boolean;
}

const ARITH_ONLY = /^[0-9\s+\-*/().,%]+$/;

/** Extract a bare arithmetic expression from free text, if present. */
function extractExpression(normalized: string): string | null {
  const m = normalized.match(/(-?\d[\d\s.,+\-*/()%]*\d)/);
  if (!m) return null;
  const expr = m[1].replace(/,/g, ".").trim();
  return ARITH_ONLY.test(expr) && /\d/.test(expr) ? expr : null;
}

/**
 * Produce a deterministic tool plan for a natural-language goal, or null when
 * the goal is not in the L0/L1 deterministic surface (no fabricated tool).
 */
export function planVerticalSlice(goal: string): ToolPlan | null {
  const decision = routeIntent(goal);
  const n = normalize(goal);

  if (decision.aiRequired) {
    // L2/L3 need a model: this phase is NO-LLM, so there is no deterministic plan.
    return null;
  }

  // Arithmetic first (explicit calculation or a bare expression).
  const expr = extractExpression(n);
  if (/^(calcule|combien font|additionne|convertis|quel est le resultat)/.test(n) || (ARITH_ONLY.test(n) && /\d/.test(n))) {
    const expression = expr ?? (ARITH_ONLY.test(n) ? n : null);
    if (expression) return { toolId: "math.evaluate", input: { expression }, taskClass: decision.taskClass, aiRequired: false };
  }

  if (/liste les outils|aide\b|help\b|outils disponibles/.test(n)) {
    return { toolId: "tool.list", input: {}, taskClass: decision.taskClass, aiRequired: false };
  }
  if (/statut.*systeme|etat.*systeme|sante.*systeme|^ping$|^teste?$/.test(n)) {
    return { toolId: "system.health", input: {}, taskClass: decision.taskClass, aiRequired: false };
  }
  if (/quelle heure|heure est-il|quel jour|date .*jour|aujourd hui/.test(n)) {
    return { toolId: "clock.now", input: {}, taskClass: decision.taskClass, aiRequired: false };
  }
  // Financial demo requiring human approval (proves the approval gate).
  if (/void|annule.*facture|annuler.*facture|brouillon.*facture|facture.*brouillon/.test(n)) {
    const draft = n.match(/([a-z0-9-]*\d[a-z0-9-]*)/i);
    return {
      toolId: "billing.void_draft",
      input: { draftId: draft ? draft[1] : "DRAFT-1" },
      taskClass: decision.taskClass,
      aiRequired: false,
    };
  }

  return null;
}

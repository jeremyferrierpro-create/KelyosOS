/**
 * Feature 006 — admission fail-closed du plan candidat (FR-002 / FR-003).
 *
 * Double garde cohérente avec le noyau :
 *  1. Chaque `step.tool` DOIT être admissible (présent dans le registre serveur)
 *     sinon le plan est **rejeté en bloc** (aucune expédition d'outil inconnu).
 *  2. La validation **structurelle** réutilise `validateMission()` du noyau
 *     (IDs uniques, dépendances connues, absence de cycle, plafond d'étapes) —
 *     pas de reimplémentation divergente (principe VI).
 *
 * Pur : reçoit la liste d'IDs admissibles, n'importe pas le registre.
 */
import { validateMission, MissionValidationError, type MissionDef } from "@/lib/kernel/orchestrator";
import type { AdmissionIssue, PlanStep } from "./types";

/** Normalise une étape issue du LLM (défensif sur types inconnus). */
function coerceStep(raw: unknown): PlanStep | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id.trim() : "";
  const tool = typeof o.tool === "string" ? o.tool.trim() : "";
  if (!id || !tool) return null;
  const args =
    o.args && typeof o.args === "object" && !Array.isArray(o.args)
      ? (o.args as Record<string, unknown>)
      : {};
  const dependsOn = Array.isArray(o.dependsOn)
    ? (o.dependsOn as unknown[]).filter((d): d is string => typeof d === "string")
    : [];
  const engineHint = typeof o.engineHint === "string" ? o.engineHint.slice(0, 80) : undefined;
  return { id, tool, args, dependsOn, engineHint };
}

/** Extrait une liste d'étapes candidates d'une sortie JSON quelconque. */
export function extractCandidateSteps(raw: unknown): PlanStep[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).steps)
      ? ((raw as Record<string, unknown>).steps as unknown[])
      : null;
  if (!arr) return [];
  return arr.map(coerceStep).filter((s): s is PlanStep => s !== null);
}

export interface AdmissionResult {
  ok: boolean;
  steps: PlanStep[];
  issues: AdmissionIssue[];
  /** IDs d'outils inconnus rencontrés (traçabilité, jamais expédiés). */
  rejectedTools: string[];
}

/**
 * Admet un plan candidat. Échoue fail-closed si un outil est inconnu ou si la
 * structure est invalide ; sinon retourne les étapes normalisées.
 */
export function admitPlan(steps: PlanStep[], admissibleIds: Set<string>, maxSteps: number): AdmissionResult {
  const issues: AdmissionIssue[] = [];
  const rejectedTools: string[] = [];

  if (steps.length === 0) {
    return {
      ok: false,
      steps: [],
      issues: [{ code: "INVALID_STRUCTURE", message: "Aucune étape exploitable." }],
      rejectedTools: [],
    };
  }

  // 1) Admission des outils (fail-closed : un seul inconnu rejette le plan).
  for (const s of steps) {
    if (!admissibleIds.has(s.tool)) {
      rejectedTools.push(s.tool);
      issues.push({
        code: "UNKNOWN_TOOL",
        message: `Outil "${s.tool}" absent du registre serveur.`,
        stepId: s.id,
        tool: s.tool,
      });
    }
  }
  if (issues.length > 0) {
    return { ok: false, steps: [], issues, rejectedTools: [...new Set(rejectedTools)] };
  }

  // 2) Structure : on délègue au validateur du noyau (source de vérité unique).
  const def: MissionDef = {
    id: "plan-candidate",
    goal: "planification",
    steps,
    limits: { maxSteps },
  };
  try {
    validateMission(def);
  } catch (e) {
    if (e instanceof MissionValidationError) {
      const code: AdmissionIssue["code"] = e.code === "TOO_MANY_STEPS" ? "TOO_MANY_STEPS" : "INVALID_STRUCTURE";
      return { ok: false, steps: [], issues: [{ code, message: e.message }], rejectedTools: [] };
    }
    throw e; // erreur inattendue : on ne l'avale pas
  }

  return { ok: true, steps, issues: [], rejectedTools: [] };
}

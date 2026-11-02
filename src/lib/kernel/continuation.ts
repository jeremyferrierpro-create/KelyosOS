/**
 * Feature 004 (PHASE MOTEUR 07, `workflow-persistent`) — Calcul PUR de la proposition
 * de reprise contrôlée (continuation). Aucun I/O, aucun import de module store/journal
 * (feuille de dépendances inversible, même discipline que `state-machine.ts` SM1).
 *
 * Règle d'honnêteté (LOT 17/ADR-0002) : la proposition est dérivée UNIQUEMENT de la
 * mission persistée et de son journal d'étapes. Ce module ne fabriquerait jamais une
 * sortie, un succès ou une correction : les seuls changements admis dans le plan rejoué
 * sont les `overrides` EXPLICITEMENT fournis par l'opérateur (appliqués par l'appelant).
 *
 * Éligibilité : état terminal AURE `succeeded` (une mission réussie n'a rien à reprendre) ;
 * les états non terminaux (`pending`/`running`/`cancel_requested`) sont inéligibles —
 * la reprise n'est jamais une relance automatique (gouvernance LOT 13/17).
 */
import type { MissionDef, MissionStepDef } from "./orchestrator";
import { MISSION_TERMINAL_STATES } from "./state-machine";

/** Vue minimale de la mission persistée (colonnes `state` + `declaration`). */
export interface ContinuationMissionView {
  id: string;
  state: string;
  declaration: unknown;
}

/** Ligne minimale du journal d'étapes (stepId + état persisté). */
export interface ContinuationJournalRow {
  stepId: string;
  state: string;
}

/** Correctif EXPLICITE de l'opérateur sur une étape rejouée (jamais décidé par le kernel). */
export interface StepOverride {
  tool?: string;
  args?: Record<string, unknown>;
}

export interface ContinuationProposal {
  parentMissionId: string;
  parentState: string;
  eligible: boolean;
  /** Code machine de non-éligibilité (`already_succeeded` | `not_terminal` | `invalid_declaration`). */
  reason?: string;
  /** Étapes à rejouer dans la mission enfant (ordre de déclaration du parent conservé). */
  replaySteps: MissionStepDef[];
  /** Étapes déjà `succeeded` au journal du parent : preuves réutilisées, non ré-exécutées. */
  reusedStepIds: string[];
  /** Dépendances retirées par étape rejouée (car pointant vers une étape exclue du replay). */
  droppedDependsOn: Record<string, string[]>;
  /** Étapes rejouées dont les args contiennent un `$ref:` vers une étape réutilisée (non ré-exécutée). */
  danglingRefs: string[];
  /** État journal persisté par étape déclarée (`"missing"` si aucune ligne — jamais exécutée). */
  stepStates: Record<string, string>;
}

/** Lit la déclaration persistée ; retourne null si elle n'est pas un plan valide exploitable. */
function readDeclaredSteps(declaration: unknown): MissionStepDef[] | null {
  if (!declaration || typeof declaration !== "object") return null;
  const steps = (declaration as { steps?: unknown }).steps;
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const parsed: MissionStepDef[] = [];
  for (const s of steps) {
    if (!s || typeof s !== "object") return null;
    const step = s as Record<string, unknown>;
    if (typeof step.id !== "string" || typeof step.tool !== "string") return null;
    parsed.push({
      id: step.id,
      tool: step.tool,
      args: (step.args && typeof step.args === "object") ? step.args as Record<string, unknown> : {},
      dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn.filter((d): d is string => typeof d === "string") : [],
      engineHint: typeof step.engineHint === "string" ? step.engineHint : undefined,
    });
  }
  return parsed;
}

/** Collecte les ids référencés par des `$ref:<id>...` dans les args d'une étape. */
function refTargetsInArgs(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string" && v.startsWith("$ref:")) {
      const rest = v.slice(5);
      const dot = rest.indexOf(".");
      out.push(dot === -1 ? rest : rest.slice(0, dot));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  Object.values(args).forEach(walk);
  return out;
}

/**
 * Calcule la proposition de reprise depuis la mission + le journal PERSISTÉS.
 * `overrides` : correctifs explicitement fournis par l'opérateur, appliqués seulement
 * aux étapes du replay (une étape réutilisée n'est pas modifiée — elle n'est pas
 * ré-exécutée ; un override sur un id inconnu du replay est ignoré, jamais deviné).
 */
export function computeContinuationProposal(
  mission: ContinuationMissionView,
  journalRows: readonly ContinuationJournalRow[],
  overrides?: Record<string, StepOverride>,
): ContinuationProposal {
  const declared = readDeclaredSteps(mission.declaration);
  const base: ContinuationProposal = {
    parentMissionId: mission.id,
    parentState: mission.state,
    eligible: false,
    replaySteps: [],
    reusedStepIds: [],
    droppedDependsOn: {},
    danglingRefs: [],
    stepStates: {},
  };

  if (!declared) return { ...base, reason: "invalid_declaration" };
  if (mission.state === "succeeded") return { ...base, reason: "already_succeeded" };
  if (!MISSION_TERMINAL_STATES.has(mission.state)) return { ...base, reason: "not_terminal" };

  const journalByStep = new Map<string, string>();
  for (const r of journalRows) journalByStep.set(r.stepId, r.state);

  const reused: string[] = [];
  const replayIds = new Set<string>();
  const stepStates: Record<string, string> = {};
  for (const s of declared) {
    const js = journalByStep.get(s.id) ?? "missing"; // absente du journal ⇒ jamais consignée réussie
    stepStates[s.id] = js;
    if (js === "succeeded") reused.push(s.id);
    else replayIds.add(s.id);
  }

  const reusedSet = new Set(reused);
  const replaySteps: MissionStepDef[] = [];
  const danglingRefs: string[] = [];
  for (const s of declared) {
    if (!replayIds.has(s.id)) continue;
    const ov = overrides?.[s.id];
    const step: MissionStepDef = {
      id: s.id,
      tool: ov?.tool ?? s.tool,
      args: ov?.args ?? s.args,
      // Dépendances : on ne conserve que celles du replay ; les autres sont RETIRÉES
      // et consignées (l'étape parente réutilisée a déjà sa preuve au journal).
      dependsOn: s.dependsOn.filter((d) => replayIds.has(d)),
      engineHint: s.engineHint,
    };
    const dropped = s.dependsOn.filter((d) => !replayIds.has(d));
    if (dropped.length > 0) base.droppedDependsOn[s.id] = dropped;
    // $ref vers une étape réutilisée : l'enfant ne la ré-exécutera pas — l'orchestrateur
    // échouera honnêtement (REF_NOT_FOUND) sauf override explicite. Consigné, pas masqué.
    if (refTargetsInArgs(step.args).some((t) => reusedSet.has(t))) danglingRefs.push(s.id);
    replaySteps.push(step);
  }

  return {
    ...base,
    eligible: replaySteps.length > 0,
    reason: replaySteps.length > 0 ? undefined : "no_replayable_steps",
    replaySteps,
    reusedStepIds: reused,
    danglingRefs,
    stepStates,
  };
}

/**
 * Reconstruit un `MissionDef` enfant à partir d'une proposition éligible (goal dérivé du
 * parent).
 *
 * Rejeu T019 (045) — défaut réel mesuré : depuis C-118, CHAQUE mission orchestrée doit
 * être confinée à un projet ; l'enfant de reprise naissait SANS ancre et se faisait
 * refuser `project_root_missing`. La continuité de reprise est celle du PARENT : l'ancre
 * est héritée de la mission persistée (jamais inventée, jamais soumise par le corps).
 * `undefined` (parent sans projet, mode mémoire) → comportement d'avant.
 */
export function continuationMissionDefFrom(
  proposal: ContinuationProposal,
  parentGoal: string,
  parentProjectId?: string | null,
): MissionDef {
  return {
    id: crypto.randomUUID(),
    goal: `${parentGoal} (reprise ${proposal.parentMissionId.slice(0, 8)})`,
    ...(parentProjectId ? { projectId: parentProjectId } : {}),
    steps: proposal.replaySteps.map((s) => ({ ...s, dependsOn: [...s.dependsOn] })),
  };
}

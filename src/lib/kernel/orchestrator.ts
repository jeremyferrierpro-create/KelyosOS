/**
 * KelyOS — LOT 6 · Orchestrateur gouverné de missions multi-étapes.
 *
 * Exécute une séquence d'étapes ordonnées par dépendances, chaque étape étant
 * un appel d'outil via le dispatcher gouverné (catalogue + registry). Les sorties
 * d'étapes alimentent les étapes dépendantes. Les erreurs se propagent aux
 * étapes en aval. Le rapport final est calculé depuis les résultats RÉELS.
 *
 * Architecture :
 * - Utilise `buildDefaultRegistry()` pour la résolution d'outils
 * - Utilise `validateToolExecution()` pour le contrôle catalogue pré-dispatch
 * - Utilise `withTimeout()` pour les limites temporelles
 * - Ne contourne JAMAIS les contrôles de gouvernance existants
 * - Ne persite pas : in-memory, porté par le cycle de vie du processus appelant
 */
import { withTimeout } from "./asyncutil";
import { KernelError } from "./errors";
import { requireScope } from "./auth";
import { TOOL_EXECUTE_SCOPE, type ToolRegistry } from "./tools";
import { validateToolExecution } from "./catalogue-bridge";
import type { AuthContext } from "./types";

/* ─────────────── Contrat de mission ─────────────── */

/** États possibles d'une étape. */
export type StepState =
  | "PENDING"
  | "READY"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "BLOCKED"
  | "SKIPPED"
  | "TIMED_OUT";

/** Transition valide : PENDING → READY → RUNNING → terminal. */
const VALID_TRANSITIONS: Record<StepState, StepState[]> = {
  PENDING: ["READY", "BLOCKED", "SKIPPED"],
  READY: ["RUNNING", "BLOCKED", "SKIPPED"],
  RUNNING: ["SUCCEEDED", "FAILED", "TIMED_OUT"],
  SUCCEEDED: [],
  FAILED: [],
  BLOCKED: [],
  SKIPPED: [],
  TIMED_OUT: [],
};

/** Une référence de sortie : `${stepId}.output` ou `${stepId}.output.field`. */
export interface OutputRef {
  stepId: string;
  path?: string; // dot-path dans l'objet résultat
}

/** Définition d'une étape de mission. */
export interface MissionStepDef {
  id: string;
  /** Outil à appeler (doit exister dans le registry). */
  tool: string;
  /** Arguments pour l'outil. Les valeurs commençant par "$ref:" sont résolues. */
  args: Record<string, unknown>;
  /** IDs des étapes dont cette étape dépend (exécution séquentielle). */
  dependsOn: string[];
  /** Hint moteur catalogue (optionnel — pour traçabilité). */
  engineHint?: string;
}

/** Définition complète d'une mission multi-étapes. */
export interface MissionDef {
  id: string;
  goal: string;
  steps: MissionStepDef[];
  /** Limites. */
  limits?: {
    maxSteps?: number;       // défaut 20
    stepTimeoutMs?: number;  // défaut 60_000
    missionTimeoutMs?: number; // défaut 300_000 (5 min)
  };
}

/** Résultat effectif d'une étape. */
export interface StepResult {
  stepId: string;
  state: StepState;
  tool: string;
  engineId?: string;
  /** Sortie réelle de l'outil si SUCCEEDED. */
  output?: unknown;
  /** Erreur structurée si FAILED/BLOCKED. */
  error?: { code: string; message: string };
  /** Durée d'exécution en ms. */
  durationMs?: number;
}

/** Rapport final de mission. */
export interface MissionReport {
  missionId: string;
  goal: string;
  /** État global calculé depuis les étapes. */
  overallState: "SUCCEEDED" | "PARTIAL" | "FAILED" | "BLOCKED" | "TIMED_OUT";
  steps: StepResult[];
  totalDurationMs: number;
  generatedAt: string;
  /** Références de preuves. */
  evidence: string[];
}

/* ─────────────── Contexte d'exécution ─────────────── */

export interface OrchestratorDeps {
  registry: ToolRegistry;
  auth: AuthContext;
  /** Racine filesystem pour les outils qui y accèdent. */
  root: string;
  /** Signal d'annulation global. */
  signal?: AbortSignal;
  /**
   * Callback to check external cancellation (e.g. DB state).
   * Called between steps; if returns true, remaining steps are SKIPPED.
   * Enables cross-process cancellation without shared memory.
   */
  cancelCheck?: () => Promise<boolean>;
  /**
   * LOT 15: Step-level journal hook.
   * Called after each step execution completes with the final StepResult.
   * Allows the caller to persist journal records without modifying the
   * orchestrator's internal DAG execution logic.
   */
  onStepComplete?: (result: StepResult) => Promise<void>;
  /**
   * LOT 15: Called BEFORE a step is executed (after deps resolution, before tool.run).
   * The step MUST be claimed in the journal before execution begins.
   */
  onStepStart?: (stepId: string, tool: string) => Promise<void>;
}

/* ─────────────── Validation ─────────────── */

const DEFAULT_LIMITS = { maxSteps: 20, stepTimeoutMs: 60_000, missionTimeoutMs: 300_000 };

export class MissionValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "MissionValidationError";
  }
}

/** Valide la structure de la mission. */
export function validateMission(def: MissionDef): void {
  if (!def.id) throw new MissionValidationError("INVALID_ID", "La mission doit avoir un ID.");
  if (!def.goal?.trim()) throw new MissionValidationError("INVALID_GOAL", "La mission doit avoir un objectif.");
  if (!def.steps?.length) throw new MissionValidationError("NO_STEPS", "La mission doit contenir au moins une étape.");
  if (!def.steps.every((s) => s.id && s.tool)) {
    throw new MissionValidationError("INVALID_STEP", "Chaque étape doit avoir un id et un tool.");
  }

  // Unicité des IDs
  const ids = def.steps.map((s) => s.id);
  if (new Set(ids).size !== ids.length) {
    throw new MissionValidationError("DUPLICATE_STEP_IDS", "Les IDs d'étapes doivent être uniques.");
  }

  // Vérifier les références de dépendance
  const idSet = new Set(ids);
  for (const step of def.steps) {
    for (const dep of step.dependsOn) {
      if (!idSet.has(dep)) {
        throw new MissionValidationError(
          "UNKNOWN_DEPENDENCY",
          `Étape "${step.id}" dépend de "${dep}" qui n'existe pas.`,
          { stepId: step.id, missingDep: dep },
        );
      }
    }
  }

  // Détection de cycles
  detectStepCycles(def.steps);

  // Limites
  const limits = { ...DEFAULT_LIMITS, ...def.limits };
  if (def.steps.length > limits.maxSteps) {
    throw new MissionValidationError(
      "TOO_MANY_STEPS",
      `Trop d'étapes : ${def.steps.length} (max : ${limits.maxSteps}).`,
    );
  }
}

function detectStepCycles(steps: MissionStepDef[]): void {
  const graph = new Map<string, string[]>();
  for (const s of steps) graph.set(s.id, s.dependsOn);
  const visited = new Set<string>();
  const inStack = new Set<string>();

  function dfs(id: string, path: string[]): void {
    if (inStack.has(id)) {
      throw new MissionValidationError(
        "CYCLIC_DEPENDENCY",
        `Cycle de dépendance : ${[...path, id].join(" → ")}`,
      );
    }
    if (visited.has(id)) return;
    visited.add(id);
    inStack.add(id);
    for (const dep of graph.get(id) || []) {
      dfs(dep, [...path, id]);
    }
    inStack.delete(id);
  }
  for (const s of steps) dfs(s.id, []);
}

/* ─────────────── Orchestrateur ─────────────── */

/** Résout les références `$ref:stepId.output.path` dans les args. */
function resolveArgs(args: Record<string, unknown>, results: Map<string, StepResult>): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    resolved[key] = resolveValue(value, results);
  }
  return resolved;
}

function resolveValue(value: unknown, results: Map<string, StepResult>): unknown {
  if (typeof value !== "string") return value;
  if (!value.startsWith("$ref:")) return value;

  const ref = value.slice(5); // "stepId.path.to.field"
  const dotIdx = ref.indexOf(".");
  const stepId = dotIdx === -1 ? ref : ref.slice(0, dotIdx);
  const pathStr = dotIdx === -1 ? undefined : ref.slice(dotIdx + 1);

  const stepResult = results.get(stepId);
  if (!stepResult) {
    throw new MissionValidationError(
      "REF_NOT_FOUND",
      `Référence à une étape inconnue ou non exécutée : "${stepId}".`,
    );
  }
  if (stepResult.state !== "SUCCEEDED") {
    throw new MissionValidationError(
      "REF_NOT_AVAILABLE",
      `Référence à une étape non réussie : "${stepId}" (état : ${stepResult.state}).`,
    );
  }

  if (!pathStr) return stepResult.output;

  // Navigate dot-path in output
  let current: unknown = stepResult.output;
  for (const segment of pathStr.split(".")) {
    if (current === null || current === undefined || typeof current !== "object") {
      throw new MissionValidationError(
        "REF_PATH_INVALID",
        `Chemin "${pathStr}" invalide dans la sortie de "${stepId}".`,
      );
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** Calcule l'ordre d'exécution topologique des étapes. */
function topoSort(steps: MissionStepDef[]): MissionStepDef[] {
  const stepMap = new Map(steps.map((s) => [s.id, s]));
  const sorted: MissionStepDef[] = [];
  const visited = new Set<string>();

  function visit(id: string): void {
    if (visited.has(id)) return;
    visited.add(id);
    const step = stepMap.get(id)!;
    for (const dep of step.dependsOn) visit(dep);
    sorted.push(step);
  }
  for (const s of steps) visit(s.id);
  return sorted;
}

/** Exécute une étape via le dispatcher gouverné. */
async function executeStep(
  step: MissionStepDef,
  resolvedArgs: Record<string, unknown>,
  deps: OrchestratorDeps,
  timeoutMs: number,
): Promise<StepResult> {
  const t0 = Date.now();
  const { registry, auth, root, signal } = deps;

  // 1) Outil doit exister dans le registry
  const tool = registry.get(step.tool);
  if (!tool) {
    return {
      stepId: step.id, state: "FAILED", tool: step.tool,
      error: { code: "unknown_tool", message: `Outil inconnu : "${step.tool}".` },
      durationMs: Date.now() - t0,
    };
  }

  // 2) Catalogue-governed check (LOT 3 dispatcher)
  const catalogueCheck = validateToolExecution(step.tool, auth);
  if ("error" in catalogueCheck) {
    // Backward compat: unknown-to-catalogue → skip catalogue, proceed with kernel check
    if (catalogueCheck.error.code !== "invalid_input") {
      return {
        stepId: step.id, state: "FAILED", tool: step.tool,
        error: { code: catalogueCheck.error.code, message: catalogueCheck.error.publicMessage },
        durationMs: Date.now() - t0,
      };
    }
  }

  // 3) Scope check (tool:execute + tool-specific)
  try {
    requireScope(auth.principal, TOOL_EXECUTE_SCOPE, ...tool.permissions);
  } catch (e) {
    if (e instanceof KernelError) {
      return {
        stepId: step.id, state: "FAILED", tool: step.tool,
        error: { code: e.code, message: e.publicMessage },
        durationMs: Date.now() - t0,
      };
    }
    throw e;
  }

  // 4) Validate input schema
  const parsed = tool.inputSchema.safeParse(resolvedArgs);
  if (!parsed.success) {
    return {
      stepId: step.id, state: "FAILED", tool: step.tool,
      error: { code: "invalid_input", message: `Arguments invalides pour "${step.tool}".` },
      durationMs: Date.now() - t0,
    };
  }

  // 5) Execute via registry with timeout
  const engineId = "engineId" in catalogueCheck ? (catalogueCheck as { engineId: string }).engineId : undefined;
  try {
    const output = await withTimeout(
      (sig) => tool.run(parsed.data, { signal: sig, root }),
      { ms: timeoutMs, signal },
    );
    return {
      stepId: step.id, state: "SUCCEEDED", tool: step.tool, engineId,
      output, durationMs: Date.now() - t0,
    };
  } catch (err) {
    if (err instanceof KernelError) {
      const state: StepState = err.code === "timeout" ? "TIMED_OUT" : "FAILED";
      return {
        stepId: step.id, state, tool: step.tool, engineId,
        error: { code: err.code, message: err.publicMessage },
        durationMs: Date.now() - t0,
      };
    }
    return {
      stepId: step.id, state: "FAILED", tool: step.tool, engineId,
      error: { code: "internal", message: err instanceof Error ? err.message : String(err) },
      durationMs: Date.now() - t0,
    };
  }
}

/**
 * Orchestre une mission multi-étapes. Chaque étape passe par le dispatcher
 * gouverné. Les sorties alimentent les étapes dépendantes. Les erreurs se
 * propagent en aval.
 */
export async function orchestrateMission(
  def: MissionDef,
  deps: OrchestratorDeps,
): Promise<MissionReport> {
  // Validate contract
  validateMission(def);

  const limits = { ...DEFAULT_LIMITS, ...def.limits };
  const results = new Map<string, StepResult>();
  const sorted = topoSort(def.steps);
  const missionStart = Date.now();

  // Process each step in topological order
  for (const step of sorted) {
    // Check global timeout
    const elapsed = Date.now() - missionStart;
    if (elapsed >= limits.missionTimeoutMs) {
      // Mark remaining as TIMED_OUT
      for (const remaining of sorted) {
        if (!results.has(remaining.id)) {
          const timeoutResult: StepResult = {
            stepId: remaining.id, state: "TIMED_OUT", tool: remaining.tool,
            error: { code: "mission_timeout", message: "Délai global de mission dépassé." },
            durationMs: 0,
          };
          results.set(remaining.id, timeoutResult);
          if (deps.onStepComplete) await deps.onStepComplete(timeoutResult);
        }
      }
      break;
    }

    // Check if any dependency failed → BLOCK this step
    const blockedBy = step.dependsOn.filter((depId) => {
      const depResult = results.get(depId);
      return depResult && depResult.state !== "SUCCEEDED";
    });
    if (blockedBy.length > 0) {
      const blockedResult: StepResult = {
        stepId: step.id, state: "BLOCKED", tool: step.tool,
        error: { code: "dependency_failed", message: `Bloqué par : ${blockedBy.join(", ")}.` },
        durationMs: 0,
      };
      results.set(step.id, blockedResult);
      if (deps.onStepComplete) await deps.onStepComplete(blockedResult);
      continue;
    }

    // Check in-process cancellation signal
    if (deps.signal?.aborted) {
      const cancelResult: StepResult = {
        stepId: step.id, state: "BLOCKED", tool: step.tool,
        error: { code: "canceled", message: "Mission annulée par signal externe." },
        durationMs: 0,
      };
      results.set(step.id, cancelResult);
      if (deps.onStepComplete) await deps.onStepComplete(cancelResult);
      // Mark all remaining as SKIPPED
      const remaining = sorted.slice(sorted.indexOf(step) + 1);
      for (const r of remaining) {
        if (!results.has(r.id)) {
          const skipResult: StepResult = { stepId: r.id, state: "SKIPPED", tool: r.tool, durationMs: 0 };
          results.set(r.id, skipResult);
          if (deps.onStepComplete) await deps.onStepComplete(skipResult);
        }
      }
      break;
    }

    // Check cross-process/DB cancellation (LOT 10)
    if (deps.cancelCheck) {
      const extCancelled = await deps.cancelCheck();
      if (extCancelled) {
        const extResult: StepResult = {
          stepId: step.id, state: "BLOCKED", tool: step.tool,
          error: { code: "cancel_requested", message: "Annulation demandée externalement (DB)." },
          durationMs: 0,
        };
        results.set(step.id, extResult);
        if (deps.onStepComplete) await deps.onStepComplete(extResult);
        const remaining = sorted.slice(sorted.indexOf(step) + 1);
        for (const r of remaining) {
          if (!results.has(r.id)) {
            const skipResult: StepResult = { stepId: r.id, state: "SKIPPED", tool: r.tool, durationMs: 0 };
            results.set(r.id, skipResult);
            if (deps.onStepComplete) await deps.onStepComplete(skipResult);
          }
        }
        break;
      }
    }

    // Resolve args (substitute $ref:...)
    let resolvedArgs: Record<string, unknown>;
    try {
      resolvedArgs = resolveArgs(step.args, results);
    } catch (e) {
      if (e instanceof MissionValidationError) {
        const refFailResult: StepResult = {
          stepId: step.id, state: "FAILED", tool: step.tool,
          error: { code: e.code, message: e.message },
          durationMs: 0,
        };
        results.set(step.id, refFailResult);
        if (deps.onStepComplete) await deps.onStepComplete(refFailResult);
        continue;
      }
      throw e;
    }

    // LOT 15: Claim step in journal before execution
    if (deps.onStepStart) {
      await deps.onStepStart(step.id, step.tool);
    }

    // Execute step
    const stepResult = await executeStep(
      step, resolvedArgs, deps,
      Math.min(limits.stepTimeoutMs, limits.missionTimeoutMs - (Date.now() - missionStart)),
    );
    results.set(step.id, stepResult);

    // LOT 15: Persist step outcome in journal after execution
    if (deps.onStepComplete) {
      await deps.onStepComplete(stepResult);
    }
  }

  // Compute overall state
  const stepResults = sorted.map((s) => results.get(s.id)!);
  const succeeded = stepResults.filter((r) => r.state === "SUCCEEDED").length;
  const failed = stepResults.filter((r) => r.state === "FAILED" || r.state === "TIMED_OUT").length;
  const blocked = stepResults.filter((r) => r.state === "BLOCKED").length;

  let overallState: MissionReport["overallState"];
  if (succeeded === stepResults.length) overallState = "SUCCEEDED";
  else if (succeeded > 0) overallState = "PARTIAL";
  else if (blocked === stepResults.length) overallState = "BLOCKED";
  else if (stepResults.some((r) => r.state === "TIMED_OUT")) overallState = "TIMED_OUT";
  else overallState = "FAILED";

  // Build evidence
  const evidence = stepResults
    .filter((r) => r.state === "SUCCEEDED")
    .map((r) => `${r.stepId}:${r.tool}:${r.engineId || "kernel"}`);

  return {
    missionId: def.id,
    goal: def.goal,
    overallState,
    steps: stepResults,
    totalDurationMs: Date.now() - missionStart,
    generatedAt: new Date().toISOString(),
    evidence,
  };
}

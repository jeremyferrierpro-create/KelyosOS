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
 * - Utilise `withTimeoutTracked()` pour les limites temporelles (LOT 17)
 * - Ne contourne JAMAIS les contrôles de gouvernance existants
 * - Ne persite pas : in-memory, porté par le cycle de vie du processus appelant
 */
import { withTimeoutTracked } from "./asyncutil";
import { KernelError } from "./errors";
import { requireScope } from "./auth";
import { TOOL_EXECUTE_SCOPE, type ToolRegistry } from "./tools";
import { validateToolExecution } from "./catalogue-bridge";
import type { AuthContext } from "./types";
// LOT 17 (SM1) : les étages d'étapes du moteur vivent dans state-machine.ts
// (CANCELLED/UNCERTAIN inclus). Le verdict→journal est central (verdictToJournalState).
import type { DispatchOutcome, EngineStepState } from "./state-machine";

/* ─────────────── Contrat de mission ─────────────── */

/** États possibles d'une étape (alias du type central du moteur). */
export type StepState = EngineStepState;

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
  /**
   * Feature 039 (C-118) — ancre mission → projet. **Nullable** : une mission sans projet ne
   * peut PAS écrire (la racine de son atelier est refusée `project_root_missing`, décision
   * propriétaire du 31/10) — elle n'est jamais exécutée sur `process.cwd()`. Un `projectId`
   * présent permet de résoudre `kernel_projects.workspace_root` avant l'exécution.
   */
  projectId?: string;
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
  /** État global calculé depuis les étapes. Feature 045 ADDITIF : `AWAITING_APPROVAL`
   * = pause humaine avant un pas à effet — PAS un terminal, PAS un rapport persisté. */
  overallState: "SUCCEEDED" | "PARTIAL" | "FAILED" | "BLOCKED" | "TIMED_OUT" | "AWAITING_APPROVAL";
  steps: StepResult[];
  totalDurationMs: number;
  generatedAt: string;
  /** Références de preuves. */
  evidence: string[];
  /**
   * LOT 17 (§2) : nombre d'étapes dont l'issue est INCERTAINE (outil non
   * coopératif ou abandon sans preuve d'arrêt). Additif — absent des rapports
   * LOT 6–16, traité comme 0 par les consommateurs.
   */
  uncertainSteps?: number;
  /**
   * Feature 045 (C-124, D-FK-11) : pas en attente de décision humaine quand
   * `overallState === "AWAITING_APPROVAL"`. Le stepId est l'unité d'approbation
   * (forme « par pas » ratifiée 01/11) ; l'empreinte n'y figure JAMAIS (C5).
   */
  awaiting?: { stepId: string; tool: string };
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
  /**
   * Feature 045 (C-124) — garde d'approbation humaine PAR PAS. Dépendance INJECTÉE
   * (patron `cancelCheck`) : l'orchestrateur reste sans I/O ; le câblage base/mémoire
   * appartient à `orchestrated-store.ts`. Appelée APRÈS `resolveArgs` et AVANT le claim
   * du pas (`onStepStart`) : l'outil n'est jamais appelé et le journal reste `pending`
   * en cas de pause (C1). `auto` = palier low/medium OU empreinte déjà approuvée valide.
   */
  approvalGate?: (args: {
    stepId: string;
    tool: string;
    resolvedArgs: Record<string, unknown>;
    projectId?: string;
  }) => Promise<{ decision: "auto" } | { decision: "awaiting" }>;
  /**
   * Feature 045 — résultats des étapes DÉJÀ terminées lors d'une reprise après
   * approbation. Alimenter la table `results` avant la boucle : les `$ref` des pas
   * suivants se résolvent SANS réexécuter les pas succeeded (C3, reprise conservatrice).
   */
  priorResults?: StepResult[];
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

  // 5) Exécution via le registry, bornée dans le temps et SENSIBLE à l'annulation.
  // Les outils Mail/Crm lisent le tenant dans le contexte : on l'y injecte depuis
  // l'authentification vérifiée (jamais depuis les arguments de l'étape, 051 R-1).
  // Sans outil Mail/Crm dans la mission, le contexte reste { signal, root } comme avant.
  // FR-010/SM7 : le `timeoutMs` DÉCLARÉ d'un outil borne RÉELLEMENT son dispatch
  // (min avec les budgets étape/mission déjà passés en `timeoutMs`).
  const engineId = "engineId" in catalogueCheck ? (catalogueCheck as { engineId: string }).engineId : undefined;
  const dispatchMs = typeof tool.timeoutMs === "number" ? Math.min(timeoutMs, tool.timeoutMs) : timeoutMs;
  let outcome: DispatchOutcome;
  try {
    outcome = await withTimeoutTracked(
      (sig) => tool.run(
        step.tool.startsWith("mail.") || step.tool.startsWith("crm.")
          ? { ...(typeof parsed.data === "object" && parsed.data !== null ? parsed.data : {}), tenantId: auth.tenant.id }
          : parsed.data,
        { signal: sig, root, ...(step.tool.startsWith("mail.") || step.tool.startsWith("crm.") ? { tenantId: auth.tenant.id } : {}) },
      ),
      { ms: dispatchMs, signal },
    );
  } catch (err) {
    // Erreur PROPRE à l'outil, AUCUN abort/timeout impliqué → échec CONFIRMÉ.
    if (err instanceof KernelError) {
      return {
        stepId: step.id, state: "FAILED", tool: step.tool, engineId,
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

  switch (outcome.kind) {
    case "done":
      return {
        stepId: step.id, state: "SUCCEEDED", tool: step.tool, engineId,
        output: outcome.value, durationMs: Date.now() - t0,
      };
    case "cancelled-confirmed":
      return {
        stepId: step.id, state: "CANCELLED", tool: step.tool, engineId,
        error: { code: "canceled", message: "Étape annulée (arrêt démontré)." },
        durationMs: Date.now() - t0,
      };
    case "timeout-confirmed":
      return {
        stepId: step.id, state: "TIMED_OUT", tool: step.tool, engineId,
        error: { code: "timeout", message: "Délai d'exécution dépassé." },
        durationMs: Date.now() - t0,
      };
    case "uncertain":
      // Issue inconnue : on NE prétend PAS que l'opération s'est arrêtée. Le
      // lateResult (s'il existe) n'est jamais persisté comme succès (§2/§3).
      return {
        stepId: step.id, state: "UNCERTAIN", tool: step.tool, engineId,
        error: { code: `uncertain_${outcome.reason}`, message: "Issue inconnue : opération potentiellement terminée sans preuve d'arrêt." },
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
  // Feature 045 (C3) — reprise après approbation : les étapes déjà terminées sont
  // restaurées dans la table ; leurs pas ne seront pas réexécutés, leurs `$ref` se résolvent.
  for (const pr of deps.priorResults ?? []) results.set(pr.stepId, pr);
  const sorted = topoSort(def.steps);
  const missionStart = Date.now();
  let awaitingPause: { stepId: string; tool: string } | null = null;

  // Process each step in topological order
  for (const step of sorted) {
    // Feature 045 (C3) — étape déjà rendue (restaurée via `priorResults` à la reprise
    // d'approbation) : on ne la réexécute JAMAIS, on ne re-interroge pas la garde.
    if (results.has(step.id)) continue;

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

    // Feature 045 (C-124, D-FK-11, C1) — garde d'approbation PAR PAS : frappe après
    // la résolution des arguments (l'empreinte porte les args RÉSOLUS — le $ref doit
    // être matérialisé avant la décision), AVANT tout claim du pas. Pause = l'outil
    // n'est jamais appelé, aucune écriture au journal pour ce pas (reste `pending`),
    // les étapes restantes ne sont pas synthétisées — la reprise les rejouera.
    if (deps.approvalGate) {
      const gate = await deps.approvalGate({
        stepId: step.id,
        tool: step.tool,
        resolvedArgs,
        projectId: def.projectId,
      });
      if (gate.decision === "awaiting") {
        awaitingPause = { stepId: step.id, tool: step.tool };
        results.set(step.id, {
          stepId: step.id, state: "AWAITING_APPROVAL", tool: step.tool, durationMs: 0,
        });
        break;
      }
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
  const stepResults = sorted.filter((s) => results.has(s.id)).map((s) => results.get(s.id)!);
  const succeeded = stepResults.filter((r) => r.state === "SUCCEEDED").length;
  // Feature 045 — pause : le verdict d'attente domine le calcul. La mission n'a PAS
  // de rapport terminal en pause (C4) ; le store traitera ce verdict sans écrire.
  const hasAwaiting = awaitingPause !== null || stepResults.some((r) => r.state === "AWAITING_APPROVAL");
  // LOT 17 : une issue INCERTAINE (outil non coopératif) compte comme une issue
  // non résolue au même titre qu'un timeout ; elle n'est jamais un succès.
  const uncertainSteps = stepResults.filter((r) => r.state === "UNCERTAIN").length;
  const timedOutOrUncertain = stepResults.filter((r) => r.state === "TIMED_OUT" || r.state === "UNCERTAIN").length;
  const blocked = stepResults.filter((r) => r.state === "BLOCKED").length;

  let overallState: MissionReport["overallState"];
  if (hasAwaiting) overallState = "AWAITING_APPROVAL";
  else if (succeeded === stepResults.length) overallState = "SUCCEEDED";
  else if (succeeded > 0) overallState = "PARTIAL";
  else if (blocked === stepResults.length) overallState = "BLOCKED";
  else if (timedOutOrUncertain > 0) overallState = "TIMED_OUT";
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
    // LOT 17 (§2/§1) : stats d'incertitude pour la démonstration d'annulation.
    uncertainSteps,
    // Feature 045 : pas bloquant la reprise, porté uniquement en pause.
    ...(awaitingPause ? { awaiting: awaitingPause } : {}),
  };
}

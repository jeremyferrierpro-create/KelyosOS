/**
 * KelyOS — LOT 3 · Dispatcher gouverné par le catalogue.
 *
 * Pont entre l'execution.ts existant (dispatch d'outils kernel) et le catalogue
 * des moteurs. Valide que l'outil demandé appartient bien à un moteur résolvable,
 * vérifie les scopes via le catalogue, et délègue au kernel existant.
 *
 * Ne réinvente pas l'exécution : ajoute la COUCHE de résolution moteur au-dessus
 * du pipeline existant (kernel/execution.ts).
 */
import { ENGINES } from "../catalogue/engines";
import { resolveForExecution, EngineResolutionError } from "../catalogue/execution";
import type { EngineEntry } from "../catalogue/types";
import { KernelError } from "../kernel/errors";
import type { AuthContext } from "../kernel/types";

/** Trouve le moteur qui expose l'outil donné (retourne tous les moteurs correspondants). */
export function findEnginesForTool(toolId: string): EngineEntry[] {
  return ENGINES.filter((engine) => engine.toolRefs.includes(toolId));
}

/** Trouve le premier moteur qui expose l'outil donné. */
export function findEngineForTool(toolId: string): EngineEntry | null {
  for (const engine of ENGINES) {
    if (engine.toolRefs.includes(toolId)) return engine;
  }
  return null;
}

/** Vérifie via le catalogue que l'outil peut être exécuté par ce principal. */
export function validateToolExecution(
  toolId: string,
  auth: AuthContext,
): { engineId: string; engine: EngineEntry } | { error: KernelError } {
  const engines = findEnginesForTool(toolId);
  if (engines.length === 0) {
    // Outil non rattaché à un moteur du catalogue : autoriser quand même si
    // c'est un outil kernel de base (backward compat) mais journaliser.
    return {
      error: KernelError.invalidInput(
        `Outil "${toolId}" n'est rattaché à aucun moteur du catalogue.`,
      ),
    };
  }

  const scopes = auth.principal.scopes;
  // L'outil est exécutable si AU MOINS UN moteur qui le référence est résolvable.
  let lastError: EngineResolutionError | null = null;
  for (const engine of engines) {
    try {
      resolveForExecution(engine.id, engine, scopes);
      return { engineId: engine.id, engine };
    } catch (e) {
      if (e instanceof EngineResolutionError) {
        lastError = e;
        continue; // try next engine that owns this tool
      }
      throw e;
    }
  }

  // No engine that owns this tool could be resolved
  if (lastError) {
    if (lastError.code === "SCOPE_DENIED") {
      return { error: KernelError.forbidden(lastError.message) };
    }
    if (lastError.code === "ENGINE_BLOCKED") {
      return { error: KernelError.unavailable(lastError.message) };
    }
    if (lastError.code === "ENGINE_DEPRECATED") {
      return { error: KernelError.forbidden(lastError.message) };
    }
    return { error: KernelError.invalidInput(lastError.message) };
  }
  return { error: KernelError.invalidInput(`Aucun moteur résoluble pour "${toolId}".`) };
}

/**
 * Résume l'état d'un moteur pour affichage cockpit.
 *
 * LOT 22 — évolution ADDITIVE du contrat (justifiée) : l'écran « Moteurs » doit
 * afficher la responsabilité, les dépendances et les limitations RÉELLES sans
 * inventer de données. On n'expose ici que de la métadonnée de catalogue déjà
 * interne (aucun secret, aucun chemin sensible, aucune credential) : description,
 * responsibilities, dependencies (IDs de moteurs), limitations. Les champs
 * existants sont conservés tels quels → compatibilité des consommateurs présents.
 */
export interface EngineStatusSummary {
  id: string;
  name: string;
  family: string;
  implementationStatus: string;
  validationStatus: string;
  toolCount: number;
  skillCount: number;
  canExecuteNow: boolean;
  /** Responsabilité courte du moteur (métadonnée catalogue, non sensible). */
  description: string;
  /** Responsabilités déclarées du moteur. */
  responsibilities: string[];
  /** IDs des moteurs dont celui-ci dépend (jamais résolu côté client). */
  dependencies: string[];
  /** Limitations connues, affichées telles quelles. */
  limitations: string[];
}

export function getEngineSummaries(authScopes: string[]): EngineStatusSummary[] {
  return ENGINES.map((e) => ({
    id: e.id,
    name: e.name,
    family: e.family,
    implementationStatus: e.implementationStatus,
    validationStatus: e.validationStatus,
    toolCount: e.toolRefs.length,
    skillCount: e.skillRefs.length,
    canExecuteNow:
      e.implementationStatus !== "PLANNED" &&
      e.implementationStatus !== "BLOCKED" &&
      e.implementationStatus !== "DEPRECATED" &&
      e.permissions.every((p) => p === "*" || authScopes.includes(p)),
    description: e.description,
    responsibilities: e.responsibilities,
    dependencies: e.dependencies,
    limitations: e.limitations,
  }));
}

/**
 * KelyOS — LOT 2 · Résolution des dépendances entre moteurs.
 *
 * Étant donné un moteur cible, résout l'ordre d'exécution de ses dépendances
 * transitives (tri topologique). Détecte les cycles. Produit un plan
 * d'exécution ordonné que l'orchestrateur suit.
 */
import { ENGINE_MAP } from "./engines";
import type { EngineEntry } from "./types";

export interface ExecutionPlan {
  /** Moteur final à exécuter. */
  target: string;
  /** Dépendances dans l'ordre d'exécution (les premières avant les dernières). */
  order: string[];
  /** Métadonnées de chaque moteur dans l'ordre. */
  engines: EngineEntry[];
}

/** Erreur de résolution de dépendances. */
export class DependencyError extends Error {
  constructor(
    public readonly code: "CYCLE_DETECTED" | "DEPENDENCY_MISSING",
    message: string,
  ) {
    super(message);
    this.name = "DependencyError";
  }
}

/**
 * Résout les dépendances transitives d'un moteur et retourne un plan
 * d'exécution trié topologiquement.
 */
export function resolveDependencies(targetId: string): ExecutionPlan {
  const target = ENGINE_MAP[targetId];
  if (!target) throw new DependencyError("DEPENDENCY_MISSING", `Moteur inconnu : "${targetId}".`);

  const order: string[] = [];
  const visited = new Set<string>();
  const inStack = new Set<string>();

  function visit(id: string): void {
    if (inStack.has(id)) {
      throw new DependencyError("CYCLE_DETECTED", `Cycle de dépendance détecté incluant "${id}".`);
    }
    if (visited.has(id)) return;
    inStack.add(id);

    const engine = ENGINE_MAP[id];
    if (!engine) throw new DependencyError("DEPENDENCY_MISSING", `Dépendance introuvable : "${id}".`);

    for (const dep of engine.dependencies) {
      visit(dep);
    }

    inStack.delete(id);
    visited.add(id);
    order.push(id);
  }

  visit(targetId);

  return {
    target: targetId,
    order,
    engines: order.map((id) => ENGINE_MAP[id]),
  };
}

/**
 * Vérifie si un moteur peut s'exécuter étant donné les moteurs déjà prouvés/en cours.
 * Retourne les dépendances manquantes.
 */
export function missingDependencies(
  engineId: string,
  availableEngineIds: Set<string>,
): string[] {
  const engine = ENGINE_MAP[engineId];
  if (!engine) return [engineId]; // unknown engine is itself "missing"
  return engine.dependencies.filter((d) => !availableEngineIds.has(d));
}

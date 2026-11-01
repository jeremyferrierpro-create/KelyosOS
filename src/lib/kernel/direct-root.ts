/**
 * KelyOS kernel — garde de confinement du CHEMIN DIRECT (feature 039 / C-118, D-FK-12).
 *
 * T007 a confiné les deux sites d'exécution ORCHESTRÉS (`orchestrated-store.ts`) : la racine
 * n'y est plus déduite de `process.cwd()` mais RÉSOLUE depuis le projet de la mission. Il
 * restait le chemin DIRECT, mesuré par D-FK-12 : les 2 routes
 * `api/cockpit/missions/[id]/execute` et `api/runtime/missions/[id]/execute` passaient
 * `root: process.cwd()` à `executeMission` (moteur Phase 3), qui le transmet aux outils —
 * dont `file.write`. Une écriture approuvée pouvait donc atteindre le dépôt Kelyos.
 *
 * Ce module enferme la RÈGLE (FR-007) au POINT DE PRODUCTION (la route), exactement comme
 * T007 l'a fait pour l'orchestré — et PAS dans `executeMission`, que ~10 tests unitaires et
 * 6 scripts live appellent en injectant une racine temporaire explicite (D6) : retirer la
 * dépendance `root` du moteur casserait toutes ces preuves sans confiner davantage.
 *
 * Fail-closed (D3) : pour un outil de capacité, la racine est lue depuis l'ancre projet de la
 * mission (tenant-scopée), jamais depuis le processus. Un refus est NOMMÉ et LEVÉ AVANT le
 * dispatch — la machine à états interdit `queued → failed`, donc la mission RESTE `queued`,
 * 0 outil appelé, 0 octet écrit. Les lectures dépôt (`system.info`, `project.analyze`) ne sont
 * pas des capacités d'écriture : elles gardent `process.cwd()` (exemption T006).
 */
import { KernelError } from "./errors";
import { getMission } from "./operator";
import type { MissionStore } from "./missionstore";
import type { AuthContext } from "./types";
import { isProjectCapabilityTool } from "./capability-tools";
import { resolveRootForMission } from "@/lib/workspace/service";

/**
 * FR-007 — le prédicat de capacité, délégué à la source canonique partagée
 * (`capability-tools.ts`, module pur aussi lu par le navigateur). Un outil de capacité
 * exige une racine de projet résolue ; les autres (lectures dépôt) non.
 */
export function requiresProjectRoot(toolId: string): boolean {
  return isProjectCapabilityTool(toolId);
}

/** Racine résolue + ancre projet à transmettre au moteur (liaison d'approbation SC-005). */
export interface ConfinedExecution {
  root: string;
  projectId: string;
}

/**
 * Résout la racine d'exécution CONFINÉE d'une mission directe pour une capacité FR-007.
 * Lit la mission (tenant-scopée → `not_found` si absente/étrangère), résout son atelier,
 * et lève un refus nommé `unprocessable` (422) si la racine est indisponible. Ne fait
 * JAMAIS `mkdir` et ne retombe JAMAIS sur `process.cwd()`.
 */
export async function resolveConfinedRootOrRefuse(
  store: MissionStore | null,
  auth: AuthContext,
  missionId: string,
): Promise<ConfinedExecution> {
  const mission = await getMission(store, auth, missionId);
  const resolution = await resolveRootForMission(auth.tenant.id, mission.projectId);
  if (!resolution.ok) {
    throw KernelError.unprocessable(
      `Racine d'atelier indisponible (${resolution.refusal}) : la mission ne peut être confinée à un projet, la capacité est refusée.`,
      { refusal: resolution.refusal },
    );
  }
  // `mission.projectId` est non-null ici : `resolveRootForMission` refuse le null/undefined
  // (`project_root_missing`), donc `ok` implique un projet résolu.
  return { root: resolution.root, projectId: mission.projectId as string };
}

/**
 * Résolution de la racine d'atelier D'UNE MISSION — service côté serveur (specs/039 / C-118).
 *
 * C'est la brique qui transforme l'ancre `kernel_project_id` (migration 0027) en CONFINEMENT
 * effectif. Elle remplace le `root: process.cwd()` des deux sites d'exécution de
 * `orchestrated-store.ts` : la racine n'est plus déduite du processus, elle est LUE depuis
 * `kernel_projects.workspace_root`, puis **confinée** par le module pur `resolveProjectRoot`.
 *
 * Règle structurante (FR-003/FR-004) : la décision de fond (ordre des refus, confinement après
 * realpath) vit dans `root.ts` qui est PUR et sans I/O. CE module n'ajoute que les SOURCES :
 * lire la racine mère (config), lire la racine déclarée (base), brancher le disque réel.
 *
 * Fail-closed partout (D3) : aucune branche de ce module ne retombe sur `process.cwd()`. Un
 * échec est un **refus nommé**, et le refus ne crée **rien** (FR-013) — ce module ne fait que
 * lire, jamais `mkdir`.
 */

import { realpathSync, statSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelProjects } from "@/lib/db";
import { workshopRoot } from "@/lib/kernel/config";
import { resolveProjectRoot, type RootRefusal, type RootResolution } from "./root";

/**
 * `project_not_found` (FR-005) est AJOUTÉ aux refus du module pur : il désigne « aucun projet
 * sous ce tenant pour cet id ». FR-006 exige que le refus soit SEMBLABLE à « inexistant » —
 * un projet d'un AUTRE tenant rend `project_not_found`, jamais un signal qui trahirait
 * qu'il existe ailleurs.
 */
export type MissionRootRefusal = RootRefusal | "project_not_found";

export type MissionRootResolution =
  | { ok: true; root: string; relative: string }
  | { ok: false; refusal: MissionRootRefusal };

/** Un projet est-il un répertoire ? `statSync` jette si absent → false (le pur refusera). */
function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Chemin réel (symlinks résolus). Le pur gère l'exception en refus nommé. */
function realpath(p: string): string {
  return realpathSync(p);
}

/**
 * Résout la racine d'exécution d'une mission pour (tenant, projet), ou nomme le refus.
 *
 * Ordre — premier refus gagne :
 *  1. `projectId` absent → `project_root_missing` (une mission sans projet ne peut être confinée).
 *  2. mode sans base → `project_root_missing` : il n'y a AUCUN `kernel_projects` à consulter,
 *     donc rien de résolu. Un test d'exécution a besoin d'une vraie racine provisionnée.
 *  3. lookup `kernel_projects` où `id = projectId` **ET** `tenant_id = tenantId` :
 *     0 ligne → `project_not_found` (id inconnu OU projet d'un autre tenant — même refus).
 *  4. le reste (racine déclarée, confinement, atelier) est jugé par la résolution PURE
 *     `resolveProjectRoot`, qui nomme `workshop_root_missing`, `absolute_path_refused`,
 *     `root_outside_workshop`, `traversal_refused`, `reserved_path_refused`, etc.
 */
export async function resolveRootForMission(
  tenantId: string,
  projectId: string | null | undefined,
): Promise<MissionRootResolution> {
  if (!projectId) return { ok: false, refusal: "project_root_missing" };

  if (!isDatabaseConfigured()) {
    // Sans base, aucune racine déclarée n'est lisible : refus honnête, jamais de repli.
    return { ok: false, refusal: "project_root_missing" };
  }

  const rows = await getDb()
    .select({ workspaceRoot: kernelProjects.workspaceRoot })
    .from(kernelProjects)
    .where(and(eq(kernelProjects.id, projectId), eq(kernelProjects.tenantId, tenantId)))
    .limit(1);

  if (rows.length !== 1) {
    // Inconnu ET cross-tenant rendent le MÊME refus (FR-006 : pas de fuite d'existence).
    return { ok: false, refusal: "project_not_found" };
  }

  const resolution: RootResolution = resolveProjectRoot({
    workshopRoot: workshopRoot(),
    declaredRoot: rows[0].workspaceRoot,
    isDirectory,
    realpath,
  });

  return resolution.ok
    ? { ok: true, root: resolution.root, relative: resolution.relative }
    : { ok: false, refusal: resolution.refusal };
}

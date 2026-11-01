/**
 * Résolution/administration de la racine d'atelier D'UN PROJET — service côté serveur
 * (specs/039 / C-118, T010/T011). C'est la brique que les routes gouvernées
 * `GET`/`POST /api/projects/[id]/workspace` appellent ; elle ne connaît NI session NI
 * portée : le tenant lui est passé en premier argument (règle du dépôt), la garde
 * d'accès vit dans la route.
 *
 * Deux responsabilités, aucune déduction :
 *  - LECTURE (`readWorkspaceState`) : projeter l'état RÉEL d'un projet en QUATRE états
 *    honnêtes (`provisioned`/`missing`/`refused`/`unreadable`), en branchant le module PUR
 *    `resolveProjectRoot` sur le disque réel. La route ne JAMAIS deviner un état.
 *  - PROVISIONNEMENT (`provisionWorkspaceRoot`) : acte gouverné, UNIQUE et atomique
 *    (`UPDATE … WHERE workspace_root IS NULL RETURNING`), qui n'écrit rien sur disque ni
 *    en base tant qu'un refus est possible (FR-008, FR-013, FR-014).
 *
 * Fail-closed partout (D3) : aucune branche ne retombe sur `process.cwd()`. Un échec est
 * un refus NOMMÉ. La décision de fond (ordre des refus, confinement après realpath) reste
 * dans `root.ts` ; ce module n'ajoute que les SOURCES (base + fs réel) et la composition
 * du chemin candidat.
 */

import { mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve as resolvePath } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelProjects } from "@/lib/db";
import { workshopRoot } from "@/lib/kernel/config";
import { containment, resolveProjectRoot } from "./root";

/** Les quatre états lus, plus « introuvable » (route → 404 anti-énumération). */
export type WorkspaceAdminState =
  | { found: false }
  | { found: true; state: "provisioned"; root: string }
  | { found: true; state: "missing" }
  | { found: true; state: "refused"; refusal: string }
  | { found: true; state: "unreadable"; reason: string };

/** Refus de provisionnement, nommés — la route les mappe en `422` porteurs du code exact. */
export type ProvisionRefusal =
  | "workshop_root_missing"
  | "workshop_root_not_a_directory"
  | "root_outside_workshop"
  | "root_not_a_directory"
  | "folder_not_empty";

export type ProvisionResult =
  | { kind: "provisioned"; root: string }
  | { kind: "already_provisioned" }
  | { kind: "not_found" }
  | { kind: "refusal"; refusal: ProvisionRefusal };

/** Un chemin désigne-t-il un répertoire existant ? `statSync` jette si absent → false. */
function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Le chemin existe-t-il (fichier OU dossier) ? Sert à distinguer « absent » de « présent non-dossier ». */
function pathExists(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

function realpath(p: string): string {
  return realpathSync(p);
}

/** Un dossier est-il NON VIDE (refus FR-008 : ne jamais recouvrir un atelier déjà peuplé) ? */
function directoryNonEmpty(p: string): boolean {
  try {
    return readdirSync(p).length > 0;
  } catch {
    // Illisible : on ne le considère PAS vide — provisionner dessus serait un écrasement.
    return true;
  }
}

/**
 * Projète l'état d'atelier d'UN projet du tenant, sans jamais rien écrire.
 *
 *  1. base absente → `{ found: false }` (une lecture gouvernée a besoin du magasin ;
 *     la route rendra un `503`, pas un `404` — l'appelant distingue « injoignable » de
 *     « inexistant »).
 *  2. lookup `kernel_projects` où `id` **ET** `tenant_id` correspondent : 0 ligne →
 *     `{ found: false }` — et c'est le MÊME rendu pour « id inconnu » et « projet d'un
 *     autre tenant » (FR-006 : aucune fuite d'existence entre locataires).
 *  3. `workspace_root` NULL → `{ state: "missing" }` (atelier non provisionné — D4).
 *  4. racine déclarée → jugement par la résolution PURE : réussi → `provisioned` ;
 *     refus d'ATELIER MÈRE (absente/illisible) → `unreadable` ; tout autre refus →
 *     `refused` avec le motif nommé (FR-015/FR-016).
 */
export async function readWorkspaceState(
  tenantId: string,
  projectId: string,
): Promise<WorkspaceAdminState> {
  if (!isDatabaseConfigured()) return { found: false };

  const rows = await getDb()
    .select({ workspaceRoot: kernelProjects.workspaceRoot })
    .from(kernelProjects)
    .where(and(eq(kernelProjects.id, projectId), eq(kernelProjects.tenantId, tenantId)))
    .limit(1);

  if (rows.length !== 1) return { found: false };

  const declared = rows[0].workspaceRoot;
  if (declared === null || declared === undefined) return { found: true, state: "missing" };

  const resolution = resolveProjectRoot({
    workshopRoot: workshopRoot(),
    declaredRoot: declared,
    isDirectory,
    realpath,
  });

  if (resolution.ok) return { found: true, state: "provisioned", root: resolution.root };

  if (resolution.refusal === "workshop_root_missing" || resolution.refusal === "workshop_root_not_a_directory") {
    // La racine MÈRE est absente/illisible : on ne peut RIEN affirmer sur le projet (FR-014).
    return { found: true, state: "unreadable", reason: resolution.refusal };
  }
  return { found: true, state: "refused", refusal: resolution.refusal };
}

/**
 * Provisionne la racine d'atelier d'un projet — acte **unique** et **atomique**.
 *
 * `folderName` est déjà validé PUR par `parseProvisionBody` (segment unique, relatif,
 * non réservé, borné) en amont de cet appel : ici on ne re-compose qu'un chemin candidat
 * sous la racine mère et on ne fait QUE vérifier/refuser/écrire une fois.
 *
 * Ordre strict — tout refus survient AVANT toute écriture (base ou disque), pour que
 * « 0 ligne modifiée / 0 répertoire créé » soit une propriété, pas une intention :
 *  1. base absente → `not_found` (rien à bord).
 *  2. existence + appartenance tenant vérifiées d'abord : 0 ligne → `not_found` (id
 *     inconnu OU autre tenant — même résultat, FR-006).
 *  3. `workspace_root` déjà posé → `already_provisioned` (un atelier ne se remplace pas
 *     en silence ; FR-008 « une écriture, une fois »).
 *  4. racine mère absente/illisible → refus `workshop_root_*` (FR-014 — on ne crée PAS
 *     l'arborescence « pour faire marcher »).
 *  5. candidat hors atelier (défensif) → `root_outside_workshop`.
 *  6. candidat présent sur disque mais non-dossier → `root_not_a_directory` ; dossier
 *     NON vide → `folder_not_empty` (FR-008 — ne jamais recouvrir un atelier peuplé).
 *  7. RÉCLAMATION ATOMIQUE : `UPDATE … SET workspace_root = candidat WHERE id AND tenant
 *     AND workspace_root IS NULL RETURNING`. 0 ligne = un concurrent a gagné entre (3) et
 *     (7) → `already_provisioned` (la concurrence ne produit jamais DEUX écritures).
 *  8. seulement APRÈS réclamation réussie : le dossier (vide) est créé s'il manque. Un
 *     échec de `mkdir` est roulé en arrière (la colonne redevient NULL) : on ne laisse
 *     jamais une racine déclarée pointant dans le vide.
 */
export async function provisionWorkspaceRoot(
  tenantId: string,
  projectId: string,
  folderName: string,
): Promise<ProvisionResult> {
  if (!isDatabaseConfigured()) return { kind: "not_found" };

  const db = getDb();

  // (2) existence + tenant d'abord — avant toute composition de chemin.
  const current = await db
    .select({ workspaceRoot: kernelProjects.workspaceRoot })
    .from(kernelProjects)
    .where(and(eq(kernelProjects.id, projectId), eq(kernelProjects.tenantId, tenantId)))
    .limit(1);
  if (current.length !== 1) return { kind: "not_found" };

  // (3) déjà provisionné → refus, aucune écriture.
  if (current[0].workspaceRoot !== null && current[0].workspaceRoot !== undefined) {
    return { kind: "already_provisioned" };
  }

  // (4) racine mère obligatoire et lisible.
  const workshop = workshopRoot();
  if (!workshop || !isAbsolute(workshop)) return { kind: "refusal", refusal: "workshop_root_missing" };
  if (!isDirectory(workshop)) return { kind: "refusal", refusal: "workshop_root_not_a_directory" };

  // (5) composition du candidat sous la mère. `folderName` est un SEGMENT UNIQUE validé
  //     pur en amont (pas d'absolu, pas de `..`, pas de séparateur) : le candidat est un
  //     fils DIRECT de l'atelier par construction. On le revérifie SANS disque ici ; le
  //     confinement RÉEL (lien symbolique compris) est rejoué à la lecture par le module pur.
  const candidate = resolvePath(workshop, folderName);
  if (containment(resolvePath(workshop), resolvePath(candidate)) === "outside") {
    return { kind: "refusal", refusal: "root_outside_workshop" };
  }

  // (6) état disque du candidat : un refus ne crée RIEN.
  if (pathExists(candidate)) {
    if (!isDirectory(candidate)) return { kind: "refusal", refusal: "root_not_a_directory" };
    if (directoryNonEmpty(candidate)) return { kind: "refusal", refusal: "folder_not_empty" };
  }

  // (7) réclamation atomique — une seule écriture, même sous concurrence.
  const claimed = await db
    .update(kernelProjects)
    .set({ workspaceRoot: candidate, updatedAt: new Date() })
    .where(
      and(
        eq(kernelProjects.id, projectId),
        eq(kernelProjects.tenantId, tenantId),
        isNull(kernelProjects.workspaceRoot),
      ),
    )
    .returning({ id: kernelProjects.id });
  if (claimed.length === 0) return { kind: "already_provisioned" };

  // (8) création du dossier (vide) APRÈS réclamation ; rollback de la colonne si échec.
  if (!pathExists(candidate)) {
    try {
      mkdirSync(candidate, { recursive: true });
    } catch {
      await db
        .update(kernelProjects)
        .set({ workspaceRoot: null, updatedAt: new Date() })
        .where(and(eq(kernelProjects.id, projectId), eq(kernelProjects.tenantId, tenantId)))
        .returning({ id: kernelProjects.id });
      return { kind: "refusal", refusal: "root_not_a_directory" };
    }
  }

  return { kind: "provisioned", root: candidate };
}

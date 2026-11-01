/**
 * Feature 039 (C-118) — T009 : contrat d'entrée du provisionnement d'atelier (module PUR).
 *
 * Le provisionnement (route `POST /api/projects/[id]/workspace`, T011) reçoit une SEULE
 * pièce pilotée par l'humain : le **nom du dossier** d'atelier du projet, qui sera posé
 * sous la racine d'atelier mère (KELYOS_WORKSHOP_ROOT). Ce module **valide** cette entrée
 * et rend un **refus nommé** — il ne touche jamais au disque, ne lit ni `process.cwd()`,
 * ni l'environnement. La composition du chemin absolu et le confinement relèvent de la
 * résolution pure `src/lib/workspace/root.ts`, pas d'ici.
 *
 * Pourquoi borner ICI, côté entrée : un `folderName` laissé passer tel quel serait résolu
 * contre le serveur par `path.resolve` — un nom absolu, un `..`, ou un séparateur
 * transformeraient un « nom de dossier » en un chemin choisi par l'appelant. La règle
 * canonique (FR-005, FR-011) est que la racine d'écriture est une DONNÉE vérifiée, pas
 * une valeur supposée. Le `projectId` (UUID) est validé AU DÉPÔT par la route, pas ici.
 */
import { z } from "zod";

export const WORKSPACE_FOLDER_MAX = 128;

/** Refus **nommés et distincts** — la route rendra un `422` porteur du code exact. */
export type WorkspaceInputRefusal =
  | "folder_name_missing"
  | "folder_name_absolute"
  | "folder_name_traversal"
  | "folder_name_reserved"
  | "folder_name_invalid";

export type WorkspaceFolderValidation =
  | { ok: true; folderName: string }
  | { ok: false; refusal: WorkspaceInputRefusal };

/** Chemin absolu (lecture Windows ou POSIX) — même grammaire que le `CHECK` de la base. */
const ABSOLUTE_RE = /^([A-Za-z]:[\\/]|\/)/;
/** Séparateurs de chemin : un nom de dossier n'en porte jamais (il est un segment unique). */
const SEPARATOR_RE = /[\\/]/;
/** Caractères interdits sur Windows (et indésirables partout) + contrôles. */
const ILLEGAL_RE = /[:*?"<>|]/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
/** Segments réservés — jamais une cible d'atelier (relève de `reserved_path_refused`). */
const RESERVED = new Set(["node_modules", ".git"]);

/** Un segment est « réservé » s'il vaut exactement `node_modules` ou `.git` (insensible à la casse). */
function hasReservedSegment(value: string): boolean {
  return value
    .split(/[\\/]/)
    .some((seg) => RESERVED.has(seg.toLowerCase()));
}

/**
 * Valide le nom de dossier d'atelier proposé par l'opérateur. Ordre — premier refus gagne,
 * il est nommé (FR-005). N'accepte qu'un **segment unique**, non vide, relatif, sans
 * traversée, non réservé, sans caractère illégal, borné en longueur.
 */
export function validateWorkspaceFolderName(raw: unknown): WorkspaceFolderValidation {
  if (typeof raw !== "string") return { ok: false, refusal: "folder_name_missing" };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, refusal: "folder_name_missing" };
  if (ABSOLUTE_RE.test(trimmed)) return { ok: false, refusal: "folder_name_absolute" };
  // Traversée ou multi-segment : le `.` et le `..` (dossier courant / parent) sont des
  // évasions, pas des noms de dossier. Un nom en « point caché » (`.git`) n'EST PAS une
  // traversée — il tombe plus bas dans le test des segments réservés.
  if (SEPARATOR_RE.test(trimmed) || trimmed === "." || trimmed === "..") {
    return { ok: false, refusal: "folder_name_traversal" };
  }
  if (hasReservedSegment(trimmed)) return { ok: false, refusal: "folder_name_reserved" };
  if (CONTROL_RE.test(trimmed) || ILLEGAL_RE.test(trimmed)) return { ok: false, refusal: "folder_name_invalid" };
  if (trimmed.length > WORKSPACE_FOLDER_MAX) return { ok: false, refusal: "folder_name_invalid" };
  // Nom acceptable : on conserve la forme **tramée** (espements de bord retirés).
  return { ok: true, folderName: trimmed };
}

/**
 * Schéma de corps de provisionnement : un objet `{ folderName }`, validé par la règle pure.
 * Les clés inconnues sont retirées (le corps n'est jamais une autorité de tenant — le
 * `projectId` vient du chemin d'URL, le tenant de la session résolue).
 */
export const WorkspaceProvisionInputSchema = z
  .object({ folderName: z.unknown() })
  .transform((v) => ({ folderName: v.folderName }))
  .refine((v) => validateWorkspaceFolderName(v.folderName).ok === true, {
    message: "Nom de dossier d'atelier invalide.",
  });

/** Corps de lecture d'état (GET) : aucune entrée — la route prend le `projectId` du chemin. */
export type WorkspaceProvisionInput = { folderName: string };

/**
 * Extrait et valide le `folderName` d'un corps déjà reçu (la route a parsé l'JSON et rejeté
 * une enveloppe non-objet). Rend la même union de refus nommés — le routeur mappe le refus
 * en `422 { code: refusal }` SANS jamais deviner une racine.
 */
export function parseProvisionBody(body: unknown): WorkspaceFolderValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, refusal: "folder_name_missing" };
  }
  return validateWorkspaceFolderName((body as Record<string, unknown>).folderName);
}

/**
 * Feature 039 (C-118) — T009 : parseur **pur** et **fail-fermé** de l'état d'atelier
 * (navigateur, sans I/O réseau ici — seul le parsing est testable et testé).
 *
 * La route `GET /api/projects/[id]/workspace` (T010) sert un état parmi QUATRE, en
 * lecture seule, jamais déduit côté client (FR-015, D7) :
 *   `provisioned` (chemin affiché) · `missing` (aucune racine) · `refused` (déclarée mais
 *   hors atelier / illégale, refus NOMMÉ) · `unreadable` (racine mère absente).
 *
 * Règle cardinale : **une réponse inconnue, partielle ou mal typée rend `unreadable`,
 * jamais un `provisioned` supposé.** Un client qui « devine » une racine là où le serveur
 * n'a rien confirmé rouvrirait exactement le défaut que l'unité ferme (une racine supposée,
 * pas vérifiée). Le parseur ne lève donc JAMAIS : tout ce qu'il ne peut pas lire devient
 * `unreadable`, état honnête qui, à l'écran, n'affiche aucun bouton d'écriture (FR-017).
 */
import { findForbiddenKeys } from "@/lib/session/session-state";

/** Les quatre états servis — liste exécutée, source du type (parité serveur ↔ client). */
export const WORKSPACE_STATES = ["provisioned", "missing", "refused", "unreadable"] as const;
export type WorkspaceState = (typeof WORKSPACE_STATES)[number];

/** Vue lue, assainie : la racine n'est présente que si `provisioned`, le refus que si `refused`. */
export interface WorkspaceStateView {
  readonly state: WorkspaceState;
  readonly root?: string;
  readonly refusal?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

/** Vue d'échec honnête — ce que rend TOUTE lecture incertaine. */
function unreadable(): WorkspaceStateView {
  return { state: "unreadable" };
}

/**
 * Parse la projection `{ state, root?, refusal? }` servie par la route de lecture.
 * Échoue **vers `unreadable`** sur toute anomalie, y compris les contradictions
 * (un `provisioned` sans chemin, un `refused` sans motif, un `missing` qui porte
 * pourtant un chemin). N'accepte AUCUNE clé interdite (matière secrète).
 */
export function parseWorkspaceState(value: unknown): WorkspaceStateView {
  if (!isRecord(value)) return unreadable();
  if (findForbiddenKeys(value).length > 0) return unreadable();

  const { state, root, refusal } = value;
  if (typeof state !== "string" || !(WORKSPACE_STATES as readonly string[]).includes(state)) {
    return unreadable();
  }

  switch (state as WorkspaceState) {
    case "provisioned":
      // Un atelier « provisionné » SANS chemin lisible n'est pas provisionné : on ne
      // l'affiche pas comme tel. Et un refus porté par un `provisioned` est contradictoire.
      if (!nonEmptyString(root) || refusal !== undefined) return unreadable();
      return { state: "provisioned", root };

    case "refused":
      // Le motif nommé est requis (FR-016 « refus en clair ») ; un chemin porté ici serait
      // une contradiction (refusé MAIS une racine ?) → illisible.
      if (!nonEmptyString(refusal) || root !== undefined) return unreadable();
      return { state: "refused", refusal };

    case "missing":
      // Absente = ni racine ni refus. La présence de l'un des deux rend la lecture suspecte.
      if (root !== undefined || refusal !== undefined) return unreadable();
      return { state: "missing" };

    case "unreadable":
      // Le serveur dit lui-même « illisible » (racine mère absente) : on rend l'état nu,
      // sans propager un champ qui n'a pas lieu d'être.
      return { state: "unreadable" };
  }
}

/**
 * Parse la réponse de SUCCÈS d'un provisionnement (`{ ok: true, root }`, T011).
 * Fail-fermé : une forme inattendue rend `null` — l'appelant affichera alors l'état relu
 * via `parseWorkspaceState`, jamais un succès supposé.
 */
export function parseProvisionSuccess(value: unknown): { root: string } | null {
  if (!isRecord(value)) return null;
  if (findForbiddenKeys(value).length > 0) return null;
  if (value.ok !== true) return null;
  if (!nonEmptyString(value.root)) return null;
  return { root: value.root };
}

/* ─────────────── jugements PURS pour l'écran (FR-016, FR-017) ─────────────── */

/**
 * L'écran peut-il proposer le provisionnement ? UNIQUEMENT sur `missing` (et encore
 * faut-il la portée `project:write`, jugée ailleurs). Sur `provisioned`, `refused` ou
 * `unreadable`, AUCUN bouton d'écriture n'apparaît (FR-017).
 */
export function canProvision(view: WorkspaceStateView): boolean {
  return view.state === "missing";
}

/** Libellé français, fidèle à l'état LU (jamais une déduction) — pour FR-015/FR-016. */
export function workspaceStatusLabel(view: WorkspaceStateView): string {
  switch (view.state) {
    case "provisioned":
      return `Atelier provisionné — ${view.root}`;
    case "missing":
      return "Atelier non provisionné.";
    case "refused":
      // Le motif nommé est rendu TEL QUEL, pas gommé en message générique (FR-016).
      return `Provisionnement refusé — ${view.refusal}`;
    case "unreadable":
      return "État de l'atelier illisible — aucune racine confirmée.";
  }
}

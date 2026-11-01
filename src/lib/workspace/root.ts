/**
 * Résolution de la racine d'atelier d'un projet — fonction PURE.
 *
 * Aucune I/O ici : `isDirectory` et `realpath` sont **injectés**. Le module ne lit ni
 * `process.cwd()` ni `process.env`, et ne crée jamais un répertoire. C'est la condition
 * pour éprouver les huit refus sans toucher au disque (specs/039, FR-003 et FR-013).
 *
 * Règle d'ordre : le PREMIER refus rencontré gagne, et il est NOMMÉ. Un refus muet serait
 * indistinguable d'une panne.
 */

import { isAbsolute, relative, sep } from "node:path";

/** Motifs de refus — chacun désigne une cause distincte et une action distincte. */
export type RootRefusal =
  | "workshop_root_missing"
  | "workshop_root_not_a_directory"
  | "project_root_missing"
  | "absolute_path_refused"
  | "traversal_refused"
  | "root_not_a_directory"
  | "root_outside_workshop"
  | "reserved_path_refused";

export interface RootProbe {
  /** Racine mère de l'atelier, côté serveur. `null` = non configurée. */
  workshopRoot: string | null | undefined;
  /** Racine déclarée dans `kernel_projects.workspace_root`. `null` = non provisionnée. */
  declaredRoot: string | null | undefined;
  /** Injecté : le chemin désigne-t-il un répertoire existant ? */
  isDirectory: (path: string) => boolean;
  /** Injecté : chemin réel (liens symboliques résolus). Peut jeter si le chemin n'existe pas. */
  realpath: (path: string) => string;
}

export type RootResolution =
  | { ok: true; root: string; relative: string }
  | { ok: false; refusal: RootRefusal };

const RESERVED_SEGMENTS = new Set(["node_modules", ".git"]);

function segments(value: string): string[] {
  return value.split(/[\\/]+/).filter((segment) => segment.length > 0);
}

function hasTraversal(value: string): boolean {
  return segments(value).includes("..");
}

function hasReserved(value: string): boolean {
  return segments(value).some((segment) => RESERVED_SEGMENTS.has(segment));
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Le candidat est-il contenu dans la racine ? Comparaison sur des segments déjà résolus,
 * jamais sur des chaînes brutes (la casse et les séparateurs mentent).
 */
export function containment(root: string, candidate: string): "inside" | "outside" {
  const rel = relative(root, candidate);
  if (rel === "") return "inside";
  if (isAbsolute(rel)) return "outside";
  const first = segments(rel)[0];
  return first === ".." ? "outside" : "inside";
}

/** Résout la racine d'un projet, ou nomme le refus. Ne crée rien, ne devine rien. */
export function resolveProjectRoot(probe: RootProbe): RootResolution {
  const workshop = nonEmpty(probe.workshopRoot) ? probe.workshopRoot : null;
  if (workshop === null) return { ok: false, refusal: "workshop_root_missing" };
  if (!isAbsolute(workshop)) return { ok: false, refusal: "workshop_root_missing" };
  if (!probe.isDirectory(workshop)) return { ok: false, refusal: "workshop_root_not_a_directory" };

  const declared = nonEmpty(probe.declaredRoot) ? probe.declaredRoot : null;
  if (declared === null) return { ok: false, refusal: "project_root_missing" };
  if (!isAbsolute(declared)) return { ok: false, refusal: "absolute_path_refused" };
  if (hasTraversal(declared)) return { ok: false, refusal: "traversal_refused" };
  if (!probe.isDirectory(declared)) return { ok: false, refusal: "root_not_a_directory" };

  let realWorkshop: string;
  let realDeclared: string;
  try {
    realWorkshop = probe.realpath(workshop);
  } catch {
    return { ok: false, refusal: "workshop_root_missing" };
  }
  try {
    realDeclared = probe.realpath(declared);
  } catch {
    return { ok: false, refusal: "root_not_a_directory" };
  }

  // Confinement APRÈS résolution : un lien symbolique sortant ne passe pas.
  if (containment(realWorkshop, realDeclared) === "outside") {
    return { ok: false, refusal: "root_outside_workshop" };
  }
  if (hasReserved(relative(realWorkshop, realDeclared))) {
    return { ok: false, refusal: "reserved_path_refused" };
  }

  const rel = relative(realWorkshop, realDeclared);
  return { ok: true, root: realDeclared, relative: rel === "" ? "." : rel.split(sep).join("/") };
}

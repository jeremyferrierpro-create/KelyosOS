/**
 * Atelier maquettage — **modèle pur** (`specs/032`, FR-001, FR-004, FR-005, T006).
 *
 * La forme est celle d'un **flux ordonné**, pas d'un canevas en coordonnées absolues (D-5) : un projet de
 * maquette porte des **définitions** de blocs (l'id est la référence), des **instances** qui ne stockent que
 * l'id de leur définition et leurs écarts, et des **surcharges par largeur** qui ne portent elles aussi que
 * des écarts. Rien ne duplique un arbre : éditer une définition change toutes ses instances (FR-005).
 *
 * Ce module n'a **aucune** I/O, **aucune** horloge, **aucun** hasard : la garde `absence-io.test.ts` le
 * vérifie par lecture. Il rend des **valeurs** ; il ne lève pas pour un modèle fautif — le refus est le
 * métier de `validate.ts`, et l'écran doit pouvoir **afficher le modèle fautif** tel qu'il est.
 */

import type { BlockKind } from "./blocks";

/** Les trois largeurs fermées vivent dans `widths.ts` ; le modèle ne les redéclare pas. */
export type MaquetteWidthId = "mobile" | "tablet" | "desktop";

/** Écarts qu'une instance peut porter sur sa définition. **Aucune** copie de contenu, aucune coordonnée. */
export interface InstanceOverrides {
  /** Libellé propre à cette instance (sinon celui de la définition). */
  readonly label?: string;
  /** Texte propre à cette instance (sinon celui de la définition). */
  readonly text?: string;
}

/**
 * Une **définition** de bloc de la bibliothèque. C'est elle que l'on édite : ses N instances suivent.
 */
export interface BlockDefinition {
  readonly id: string;
  readonly kind: BlockKind;
  readonly label: string;
  readonly text: string;
  /** Nombre de colonnes souhaité, de 1 à 3 (borne dite, pas inventée). */
  readonly columns: 1 | 2 | 3;
  /** Espacement vertical, en multiples de `--spacing` (`p-4` → 4). */
  readonly spacing: number;
}

/** Une **instance** : l'id de sa définition + ses écarts. Elle ne porte **jamais** un `kind` ni un arbre. */
export interface BlockInstance {
  readonly id: string;
  readonly definitionId: string;
  readonly overrides: InstanceOverrides;
}

/** Écarts qu'une surcharge de largeur porte. **Uniquement** des différences, jamais un arbre complet. */
export interface WidthOverride {
  /** Colonnes sur cette largeur (1 à 3). */
  readonly columns?: 1 | 2 | 3;
  /** Instance masquée sur cette largeur. */
  readonly hidden?: readonly string[];
  /** Ordre des instances sur cette largeur (ids). Doit être une permutation de l'ordre de base. */
  readonly order?: readonly string[];
}

export interface MaquetteProject {
  readonly id: string;
  readonly name: string;
  /** Ordre de base, **une seule source** : les largeurs n'en portent que les écarts. */
  readonly instances: readonly BlockInstance[];
  readonly definitions: readonly BlockDefinition[];
  readonly overrides: Readonly<Partial<Record<MaquetteWidthId, WidthOverride>>>;
}

/** État d'une maquette, tel que l'écran le tient (modèle + texte d'export précédent pour le diff). */
export interface MaquetteState {
  readonly project: MaquetteProject;
  /** Texte TSX précédemment exporté, s'il existe : sert au diff. `null` = premier export. */
  readonly previousExport: string | null;
}

/** Ce que rend une opération du modèle : une valeur **ou** un refus nommé. Jamais une exception. */
export type ModelResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

function ok<T>(value: T): ModelResult<T> {
  return { ok: true, value };
}

function ko<T>(reason: string): ModelResult<T> {
  return { ok: false, reason };
}

/** Projet vide, nommé : l'écran démarre sur un modèle **valide** (une section, zéro instance). */
export function emptyProject(id: string, name: string): MaquetteProject {
  return { id, name, instances: [], definitions: [], overrides: {} };
}

/** La définition visée par une instance, ou `null` si elle est absente (**instance orpheline**). */
export function definitionOf(
  project: MaquetteProject,
  instance: BlockInstance,
): BlockDefinition | null {
  return project.definitions.find((d) => d.id === instance.definitionId) ?? null;
}

/** Le libellé **effectif** d'une instance : son écart s'il existe, sinon celui de sa définition. */
export function effectiveLabel(project: MaquetteProject, instance: BlockInstance): string | null {
  const def = definitionOf(project, instance);
  if (!def) return null;
  return instance.overrides.label ?? def.label;
}

/** Le texte **effectif** d'une instance. */
export function effectiveText(project: MaquetteProject, instance: BlockInstance): string | null {
  const def = definitionOf(project, instance);
  if (!def) return null;
  return instance.overrides.text ?? def.text;
}

/** Les instances qui référencent une définition donnée — l'ordre de base est conservé. */
export function instancesOf(project: MaquetteProject, definitionId: string): BlockInstance[] {
  return project.instances.filter((i) => i.definitionId === definitionId);
}

/**
 * Ajoute une définition. L'id doit être **libre** : un doublon est refusé (le modèle ne se répare pas tout seul).
 */
export function addDefinition(
  project: MaquetteProject,
  definition: BlockDefinition,
): ModelResult<MaquetteProject> {
  if (project.definitions.some((d) => d.id === definition.id)) {
    return ko(`définition en double : ${definition.id}`);
  }
  return ok({ ...project, definitions: [...project.definitions, definition] });
}

/**
 * **Édite** une définition : toutes ses instances suivent, sans être touchées (elles ne stockent que l'id).
 * Éditer une définition absente est refusé — pas de création implicite.
 */
export function editDefinition(
  project: MaquetteProject,
  definitionId: string,
  patch: Partial<Omit<BlockDefinition, "id">>,
): ModelResult<MaquetteProject> {
  if (!project.definitions.some((d) => d.id === definitionId)) {
    return ko(`définition absente : ${definitionId}`);
  }
  return ok({
    ...project,
    definitions: project.definitions.map((d) => (d.id === definitionId ? { ...d, ...patch } : d)),
  });
}

/**
 * **Supprime** une définition. Refusé si elle est référencée : le refus **nomme les instances** (FR-005).
 */
export function removeDefinition(
  project: MaquetteProject,
  definitionId: string,
): ModelResult<MaquetteProject> {
  if (!project.definitions.some((d) => d.id === definitionId)) {
    return ko(`définition absente : ${definitionId}`);
  }
  const referencing = instancesOf(project, definitionId).map((i) => i.id);
  if (referencing.length > 0) {
    return ko(`définition ${definitionId} encore référencée par : ${referencing.join(", ")}`);
  }
  return ok({ ...project, definitions: project.definitions.filter((d) => d.id !== definitionId) });
}

/**
 * Pose une instance d'une définition **existante**. Une instance orpheline est **impossible à construire** :
 * la définition absente est refusée ici, à la source, et pas seulement au rendu.
 */
export function addInstance(
  project: MaquetteProject,
  definitionId: string,
  instanceId: string,
): ModelResult<MaquetteProject> {
  if (!project.definitions.some((d) => d.id === definitionId)) {
    return ko(`définition absente : ${definitionId}`);
  }
  if (project.instances.some((i) => i.id === instanceId)) {
    return ko(`instance en double : ${instanceId}`);
  }
  return ok({
    ...project,
    instances: [...project.instances, { id: instanceId, definitionId, overrides: {} }],
  });
}

/** Retire une instance, et **ses écarts de largeur** avec elle (aucune référence pendante). */
export function removeInstance(project: MaquetteProject, instanceId: string): ModelResult<MaquetteProject> {
  if (!project.instances.some((i) => i.id === instanceId)) {
    return ko(`instance absente : ${instanceId}`);
  }
  const overrides: Partial<Record<MaquetteWidthId, WidthOverride>> = {};
  for (const [width, o] of Object.entries(project.overrides) as Array<[MaquetteWidthId, WidthOverride]>) {
    const hidden = (o.hidden ?? []).filter((id) => id !== instanceId);
    const order = o.order ? o.order.filter((id) => id !== instanceId) : undefined;
    overrides[width] = { ...o, ...(o.hidden ? { hidden } : {}), ...(order ? { order } : {}) };
  }
  return ok({
    ...project,
    instances: project.instances.filter((i) => i.id !== instanceId),
    overrides,
  });
}

/** Déplace une instance de `from` vers `to` dans l'ordre de **base**. Refusé hors bornes. */
export function moveInstance(
  project: MaquetteProject,
  instanceId: string,
  to: number,
): ModelResult<MaquetteProject> {
  const from = project.instances.findIndex((i) => i.id === instanceId);
  if (from < 0) return ko(`instance absente : ${instanceId}`);
  if (!Number.isInteger(to) || to < 0 || to >= project.instances.length) {
    return ko(`position hors bornes : ${to} (0..${project.instances.length - 1})`);
  }
  const next = [...project.instances];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return ok({ ...project, instances: next });
}

/** Pose une **surcharge** de largeur. Elle ne porte que des écarts ; la largeur doit être connue. */
export function setWidthOverride(
  project: MaquetteProject,
  width: MaquetteWidthId,
  override: WidthOverride,
): ModelResult<MaquetteProject> {
  return ok({ ...project, overrides: { ...project.overrides, [width]: override } });
}

/**
 * L'ordre **effectif** des instances pour une largeur donnée : l'ordre de base, filtré des masquées, réordonné
 * si la surcharge le demande. C'est le seul point qui compose l'ordre — aucun rendu ne le recalcule à sa façon.
 */
export function effectiveOrder(project: MaquetteProject, width: MaquetteWidthId): string[] {
  const override = project.overrides[width];
  const base = project.instances.map((i) => i.id);
  const hidden = new Set(override?.hidden ?? []);
  const visible = base.filter((id) => !hidden.has(id));
  if (!override?.order) return visible;
  const ordre = override.order.filter((id) => visible.includes(id));
  // Un id présent dans l'ordre de base mais absent de la surcharge n'est pas perdu : il est ajouté à la fin.
  for (const id of visible) if (!ordre.includes(id)) ordre.push(id);
  return ordre;
}

/** Les colonnes **effectives** d'une définition sur une largeur : la surcharge l'emporte sur la définition. */
export function effectiveColumns(
  project: MaquetteProject,
  definition: BlockDefinition,
  width: MaquetteWidthId,
): 1 | 2 | 3 {
  return project.overrides[width]?.columns ?? definition.columns;
}

/**
 * Atelier maquettage — **validation avant rendu** (`specs/032`, FR-003, T007).
 *
 * Douze familles de refus, nommées, chacune portant **l'identifiant de l'objet fautif** et le **mot attendu**
 * quand il y en a un. Aucune correction silencieuse : le modèle fautif reste **affiché tel qu'il est**, et
 * c'est l'écran qui décide de griser l'export — le validateur, lui, ne touche à rien.
 *
 * Ce module est **pur** : aucune I/O, aucune horloge, aucun hasard.
 */

import { BLOCK_KINDS, isBlockKind } from "./blocks";
import type { MaquetteProject } from "./model";
import { WIDTH_IDS, isWidthId } from "./widths";

/** Les douze familles, écrites une fois et citées par le code et par les tests. */
export const VIOLATION_CODES = [
  "kind_unknown",
  "order_duplicate",
  "order_gap",
  "width_unknown",
  "definition_missing",
  "text_empty",
  "definition_duplicate",
  "instance_duplicate",
  "columns_out_of_range",
  "spacing_out_of_range",
  "override_unknown_instance",
  "override_not_permutation",
] as const;

export type ViolationCode = (typeof VIOLATION_CODES)[number];

export interface Violation {
  readonly code: ViolationCode;
  /** L'identifiant de l'objet fautif : instance, définition, largeur, position. */
  readonly subject: string;
  /** Message lisible, en français, qui **dit le mot attendu** quand il y en a un. */
  readonly message: string;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly violations: readonly Violation[];
}

const COLUMNS_MIN = 1;
const COLUMNS_MAX = 3;
const SPACING_MIN = 0;
const SPACING_MAX = 32;

function v(code: ViolationCode, subject: string, message: string): Violation {
  return { code, subject, message };
}

/**
 * Valide un projet. L'ordre des violations est **déterministe** : toujours le même parcours, jamais un `Set`.
 */
export function validateProject(project: MaquetteProject): ValidationResult {
  const violations: Violation[] = [];

  // 1/2 — définitions : nature connue, id unique, bornes de colonnes et d'espacement.
  const seenDefs = new Set<string>();
  for (const def of project.definitions) {
    if (seenDefs.has(def.id)) {
      violations.push(v("definition_duplicate", def.id, `définition en double : ${def.id}`));
    }
    seenDefs.add(def.id);

    if (!isBlockKind(def.kind)) {
      violations.push(
        v(
          "kind_unknown",
          def.id,
          `nature inconnue « ${String(def.kind)} » pour la définition ${def.id} — attendu : ${BLOCK_KINDS.join(", ")}`,
        ),
      );
    }
    if (!Number.isInteger(def.columns) || def.columns < COLUMNS_MIN || def.columns > COLUMNS_MAX) {
      violations.push(
        v(
          "columns_out_of_range",
          def.id,
          `colonnes ${String(def.columns)} hors bornes pour ${def.id} — attendu : ${COLUMNS_MIN}..${COLUMNS_MAX}`,
        ),
      );
    }
    if (!Number.isInteger(def.spacing) || def.spacing < SPACING_MIN || def.spacing > SPACING_MAX) {
      violations.push(
        v(
          "spacing_out_of_range",
          def.id,
          `espacement ${String(def.spacing)} hors bornes pour ${def.id} — attendu : ${SPACING_MIN}..${SPACING_MAX} (multiples de --spacing)`,
        ),
      );
    }
  }

  // 3 — instances : id unique, définition existante (instance orpheline refusée), texte non vide.
  const seenInstances = new Set<string>();
  for (const instance of project.instances) {
    // Un trou dans le tableau (rendu par un `delete` côté écran) n'est pas une instance : il est déjà dit par
    // `order_gap`, et le lire ici lèverait — or ce module ne lève jamais (FR-003).
    if (!instance) continue;
    if (seenInstances.has(instance.id)) {
      violations.push(v("instance_duplicate", instance.id, `instance en double : ${instance.id}`));
    }
    seenInstances.add(instance.id);

    const def = project.definitions.find((d) => d.id === instance.definitionId);
    if (!def) {
      violations.push(
        v(
          "definition_missing",
          instance.id,
          `instance ${instance.id} référence une définition absente : ${instance.definitionId}`,
        ),
      );
      continue;
    }

    const label = instance.overrides.label ?? def.label;
    const text = instance.overrides.text ?? def.text;
    if (label.trim().length === 0) {
      violations.push(v("text_empty", instance.id, `libellé vide pour l'instance ${instance.id} — attendu : un libellé non vide`));
    }
    if (text.trim().length === 0) {
      violations.push(v("text_empty", instance.id, `texte vide pour l'instance ${instance.id} — attendu : un texte non vide`));
    }
  }

  // 4 — ordre de base : ni doublon ni trou.
  const positions = new Map<string, number>();
  project.instances.forEach((instance, index) => {
    if (positions.has(instance.id)) {
      violations.push(v("order_duplicate", instance.id, `ordre dupliqué : ${instance.id} apparaît deux fois`));
    }
    positions.set(instance.id, index);
  });
  for (let i = 0; i < project.instances.length; i += 1) {
    if (!project.instances[i]) {
      violations.push(v("order_gap", String(i), `ordre troué : aucune instance à la position ${i}`));
    }
  }

  // 5 — surcharges : largeur connue, instances connues, ordre = permutation de l'ordre visible.
  const baseIds = project.instances.map((i) => i.id);
  for (const [width, override] of Object.entries(project.overrides) as Array<[string, NonNullable<MaquetteProject["overrides"][keyof MaquetteProject["overrides"]]>]>) {
    if (!override) continue;
    if (!isWidthId(width)) {
      violations.push(
        v("width_unknown", width, `largeur inconnue « ${width} » — attendu : ${WIDTH_IDS.join(", ")}`),
      );
      continue;
    }
    if (override.columns !== undefined) {
      if (!Number.isInteger(override.columns) || override.columns < COLUMNS_MIN || override.columns > COLUMNS_MAX) {
        violations.push(
          v(
            "columns_out_of_range",
            `${width}:${override.columns}`,
            `colonnes ${override.columns} hors bornes sur ${width} — attendu : ${COLUMNS_MIN}..${COLUMNS_MAX}`,
          ),
        );
      }
    }
    for (const id of override.hidden ?? []) {
      if (!baseIds.includes(id)) {
        violations.push(
          v("override_unknown_instance", `${width}:${id}`, `surcharge ${width} masque une instance absente : ${id}`),
        );
      }
    }
    if (override.order) {
      const hidden = new Set(override.hidden ?? []);
      const visible = baseIds.filter((id) => !hidden.has(id));
      for (const id of override.order) {
        if (!baseIds.includes(id)) {
          violations.push(
            v("override_unknown_instance", `${width}:${id}`, `surcharge ${width} ordonne une instance absente : ${id}`),
          );
        }
      }
      const attendu = [...visible].sort().join(",");
      const rendu = [...new Set(override.order.filter((id) => visible.includes(id)))].sort().join(",");
      if (attendu !== rendu) {
        violations.push(
          v(
            "override_not_permutation",
            width,
            `ordre de ${width} n'est pas une permutation de l'ordre de base — attendu : ${visible.join(", ") || "(aucune instance)"}`,
          ),
        );
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

/** Vrai si le projet passe la validation. Raccourci lisible pour l'écran. */
export function isProjectValid(project: MaquetteProject): boolean {
  return validateProject(project).ok;
}

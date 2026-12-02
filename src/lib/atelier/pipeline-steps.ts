/**
 * specs/069 T006 — les 6 étapes du pipeline Atelier, en module PUR.
 *
 * Aucun import runtime : `store.ts`, `pipeline.ts`, les routes et les tests
 * partagent cette liste sans créer de cycle. Le brief n'est PAS une étape —
 * c'est l'intrant de création du projet (`stage=brief`).
 */

export const PIPELINE_STEPS = [
  "specify",
  "plan",
  "tasks",
  "generate",
  "verify",
  "deliver",
] as const;

export type StepKey = (typeof PIPELINE_STEPS)[number];

/**
 * Clé stockée dans `prd_project_steps.key` : les 6 étapes canoniques ou
 * une sous-étape `generate.<famille>` (spec 081 — liste fermée garantie
 * par le CHECK `prd_project_steps_key_chk`, migration 0052).
 */
export type StepRowKey = StepKey | `generate.${string}`;

export const STEP_STATES = ["pending", "running", "done", "blocked", "failed"] as const;
export type StepState = (typeof STEP_STATES)[number];

export function isStepKey(value: unknown): value is StepKey {
  return typeof value === "string" && (PIPELINE_STEPS as readonly string[]).includes(value);
}

/** Étape suivante après `done` ; `null` quand le pipeline est terminé. */
export function nextStepAfter(key: StepKey): StepKey | null {
  const i = PIPELINE_STEPS.indexOf(key);
  return i >= 0 && i < PIPELINE_STEPS.length - 1 ? PIPELINE_STEPS[i + 1] : null;
}

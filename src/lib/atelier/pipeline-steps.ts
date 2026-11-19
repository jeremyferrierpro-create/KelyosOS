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

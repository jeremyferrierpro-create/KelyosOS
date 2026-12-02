/**
 * specs/069 — erreurs métier de l'Atelier.
 *
 * Le contrat d'erreur reste `KernelError` (codes stables, messages publics
 * sans secret) ; ce module ne fait que nommer les codes machine propres au
 * domaine — `blocked_reason` d'une étape, `reason` d'un refus — pour que la
 * base, l'API et l'UI parlent le même vocabulaire.
 */

/** Codes machine de `prd_project_steps.blocked_reason` / `failed`. */
export const STEP_BLOCK_REASON = {
  /** `running` trouvé au boot : jamais rejoué automatiquement (US2). */
  staleAtRestart: "stale_step_at_restart",
  /** La génération a dépassé son budget ou le modèle a répondu invalide. */
  generationFailed: "generation_failed",
  /** Le document cible n'a pas de générateur (plan/tasks/… = phases ultérieures). */
  noGenerator: "no_generator",
  /** Sortie LLM refusée par la garde (taille, forme, contenu). */
  outputRejected: "output_rejected",
  /** Budget de fichiers/déclarations d'une famille code dépassé (spec 081). */
  tooManyFiles: "too_many_files",
} as const;

export type StepBlockReason = (typeof STEP_BLOCK_REASON)[keyof typeof STEP_BLOCK_REASON];

/** Bornes documentées du domaine (T007) — partagées schéma zod + dépôt + routes. */
export const MAX_DOC_CHARS = 60_000;
export const MAX_PROJECT_FILES = 200;
export const MAX_FILE_CHARS = 20_000;

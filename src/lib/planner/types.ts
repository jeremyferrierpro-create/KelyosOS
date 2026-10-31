/**
 * Feature 006 — types du planificateur gouverné.
 *
 * Le planificateur produit des étapes **conformes** au contrat d'orchestration
 * existant (`CreateOrchestratedInput.steps`) : la brique ne réinvente pas le
 * format de mission, elle le **remplit** par décision (ou repli déterministe).
 */

/** Une étape candidate — miroir du contrat orchestrate/`MissionStepDef` côté soumission. */
export interface PlanStep {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  dependsOn: string[];
  engineHint?: string;
}

/** Bornées d'exécution associées au plan (réutilise le contrat `limits`). */
export interface PlanLimits {
  maxSteps: number;
  stepTimeoutMs: number;
  missionTimeoutMs: number;
}

/** Origine de la décision de plan — rendue honnêtement dans l'UI (échelle VII). */
export type PlanOrigin = "llm-local" | "deterministic-fallback";

/** Descripteur d'un outil réellement enregistré (instantané admissible). */
export interface AdmissibleTool {
  id: string;
  description: string;
  risk: "low" | "medium" | "high";
  readOnly: boolean;
}

/** Résultat typé d'une planification. */
export interface PlanResult {
  steps: PlanStep[];
  limits: PlanLimits;
  origin: PlanOrigin;
  /** Justification courte (≤ borne) ; jamais une sortie brute d'outil ni un secret. */
  rationale: string;
  /** Codes machine des étapes rejetées par admission (outils inconnus…), pour traçabilité. */
  rejectedTools: string[];
}

/** Problème d'admission fail-closed (outil inconnu, structure invalide, plafond). */
export interface AdmissionIssue {
  code: "UNKNOWN_TOOL" | "INVALID_STRUCTURE" | "TOO_MANY_STEPS";
  message: string;
  stepId?: string;
  tool?: string;
}

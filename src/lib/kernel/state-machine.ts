/**
 * KELYOS — LOT 17 · Autorité unique des machines à états du moteur de missions.
 *
 * Ce module est PUR : aucun I/O, aucun import des modules store/journal
 * (feuille de dépendances inversible). Les trois consommateurs — orchestrated-store,
 * step-journal, orchestrator — importent leurs tables d'ici et n'en redéfinissent
 * AUCUNE (règle SM1 du contract specs/002-lot-17-fiabilite/contracts/state-machine.md).
 *
 * Centraliser ici répond à l'objectif LOT 17 §1 « Centraliser les règles de
 * transition entre états des missions et des étapes » et empêche les écrasements
 * tardifs après annulation ou timeout (§1/§3) en rendant les états terminaux
 * structurellement immuables.
 */

/* ─────────────────────────── États de mission ─────────────────────────── */

/** États de mission autorisés en base (cycle de vie + verdicts de rapport).
 * Feature 045 (C-124, D-FK-11) ADDITIF : `awaiting_approval` — la mission orchestrée
 * est en pause HUMAINE avant un pas à effet. Non terminal : la réconciliation de
 * staleness ne le touche PAS (principe II — une attente humaine survit au restart). */
export type OrchMissionState =
  | "pending"
  | "running"
  | "cancel_requested"
  | "awaiting_approval"
  | "succeeded"
  | "partial"
  | "failed"
  | "blocked"
  | "timed_out"
  | "cancelled";

/** États terminaux de mission — immuables, jamais écrasés par une écriture tardive. */
export const MISSION_TERMINAL_STATES: ReadonlySet<string> = new Set([
  "succeeded", "partial", "failed", "blocked", "timed_out", "cancelled",
]);

/**
 * Transitions de mission valides (recopiées telles quelles depuis
 * orchestrated-store LOT 7–13 pour non-régression). Key = source, Value = cibles.
 */
export const MISSION_VALID_TRANSITIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  pending: new Set(["running", "cancelled", "cancel_requested", "failed", "blocked"]),
  running: new Set(["cancel_requested", "awaiting_approval", "succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"]),
  // Feature 045 — pause humaine : reprise (`running`), échec governé (`failed`, deny),
  // annulation demandée pendant l'attente. Aucune sortie vers un rapport de pause.
  awaiting_approval: new Set(["running", "failed", "cancel_requested"]),
  // Une annulation demandée pendant l'exécution peut buter sur la garde du pas suivant.
  cancel_requested: new Set(["awaiting_approval", "cancelled", "succeeded", "partial", "failed", "blocked", "timed_out"]),
  // Terminal states : aucune sortie (immuables)
  succeeded: new Set<string>([]),
  partial: new Set<string>([]),
  failed: new Set<string>([]),
  blocked: new Set<string>([]),
  timed_out: new Set<string>([]),
  cancelled: new Set<string>([]),
};

/**
 * Sources valides par cible (inverse de MISSION_VALID_TRANSITIONS). Utilisé par
 * l'UPDATE atomique `WHERE state IN (sources)`.
 */
export const MISSION_VALID_SOURCES: Readonly<Record<string, readonly string[]>> = (() => {
  const inverse: Record<string, Set<string>> = {};
  for (const [src, targets] of Object.entries(MISSION_VALID_TRANSITIONS)) {
    for (const t of targets) {
      if (!inverse[t]) inverse[t] = new Set();
      inverse[t].add(src);
    }
  }
  const result: Record<string, string[]> = {};
  for (const [target, sources] of Object.entries(inverse)) result[target] = [...sources];
  return result;
})();

/* ─────────────────────── États d'étape — journal ─────────────────────── */

/**
 * États du journal d'étapes (LOT 15/16, lowerase, convention DB).
 * LOT 17 ajoute `uncertain` : issue inconnue (outil non coopératif ou timeout
 * pendant opération externe sans preuve d'arrêt).
 */
export type StepJournalState =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "blocked"
  | "cancelled"
  | "uncertain";

/** États terminaux d'étape — immuables dès qu'atteints. */
export const STEP_TERMINAL_STATES: ReadonlySet<string> = new Set([
  "succeeded", "failed", "blocked", "cancelled", "uncertain",
]);

/**
 * Sous-type des seuls états TERMINAUX du journal (ceux qu'écrit `completeStep`).
 * Utilisé comme retour de `verdictToJournalState` pour composer avec la signature
 * stricte de `completeStep` (exclut `pending`/`running`).
 */
export type StepTerminalJournalState =
  | "succeeded"
  | "failed"
  | "blocked"
  | "cancelled"
  | "uncertain";

/**
 * Transitions valides du journal d'étapes. LOT 17 : `running → uncertain` admis ;
 * terminal ∧ terminal ⇒ aucune écriture tardive.
 */
export const STEP_VALID_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  pending: ["running", "blocked", "cancelled"],
  running: ["succeeded", "failed", "blocked", "cancelled", "uncertain"],
  // États terminaux : aucune transition sortante
};

/* ───────────────────── États d'étape — moteur (orchestrator) ───────────────────── */

/**
 * États internes du moteur d'orchestration (LOT 6, uppercase).
 * LOT 17 ajoute `CANCELLED` (arrêt démontré) et `UNCERTAIN` (issue inconnue).
 */
export type EngineStepState =
  | "PENDING"
  | "READY"
  | "RUNNING"
  | "AWAITING_APPROVAL"
  | "SUCCEEDED"
  | "FAILED"
  | "BLOCKED"
  | "SKIPPED"
  | "TIMED_OUT"
  | "CANCELLED"
  | "UNCERTAIN";

/* ─────────────────────────── Mappings & verdicts ─────────────────────────── */

/**
 * Mapping SOURCE unique verdict-moteur → état-journal terminal (règle SM3).
 * `TIMED_OUT ↦ uncertain` (et non plus `blocked`) : une limite de durée franchie
 * pendant une opération externe ne PRÉTEND PAS que l'opération s'est arrêtée ;
 * son issue est incertaine (§2 LOT 17). `SKIPPED`/`CANCELLED` ↦ cancelled
 * (étape jamais démarrée ou arrêt démontré). RUNNING/PENDING/READY ↦ null
 * (pas d'écriture terminale). Feature 045 : `AWAITING_APPROVAL` ↦ null — la garde
 * frappe AVANT le claim du pas : l'étape reste `pending` au journal (C1, jamais de
 * `running` mensonger pour un pas non démarré).
 */
export function verdictToJournalState(s: EngineStepState): StepTerminalJournalState | null {
  switch (s) {
    case "SUCCEEDED": return "succeeded";
    case "FAILED": return "failed";
    case "BLOCKED": return "blocked";
    case "SKIPPED": return "cancelled";
    case "CANCELLED": return "cancelled";
    case "TIMED_OUT": return "uncertain";
    case "UNCERTAIN": return "uncertain";
    // PENDING / READY / RUNNING : pas de terminal
    default: return null;
  }
}

export function isMissionTerminal(s: string): boolean {
  return MISSION_TERMINAL_STATES.has(s);
}

export function isStepTerminal(s: string): boolean {
  return STEP_TERMINAL_STATES.has(s);
}

/** La transition mission from→to est-elle admise par la table ? */
export function canTransitionMission(from: string, to: string): boolean {
  const targets = MISSION_VALID_TRANSITIONS[from];
  return !!targets && targets.has(to);
}

/** La transition journal from→to est-elle admise par la table ? */
export function canTransitionStep(from: string, to: string): boolean {
  const targets = STEP_VALID_TRANSITIONS[from];
  return !!targets && targets.includes(to);
}

/* ─────────────────────────── Validation FR-004 (SM6) ─────────────────────────── */

/**
 * Un rapport couvre-t-il TOUTES les étapes déclarées ? Une mission ne passe à un
 * état terminal que si chaque étape déclarée a un résultat consigné (§1 LOT 17 :
 * « ne passe à un état terminal qu'après prise en compte de tous les résultats
 * d'étapes disponibles »).
 */
export function reportCoversAllDeclaredSteps(
  declaredStepIds: readonly string[],
  report: { steps: readonly { stepId: string }[] },
): boolean {
  const covered = new Set(report.steps.map((s) => s.stepId));
  return declaredStepIds.every((id) => covered.has(id));
}

/* ─────────────────────────── Verdict de dispatch (D3) ─────────────────────────── */

/**
 * Résultat OBSERVABLE d'un dispatch d'outil borné dans le temps et sensible à
 * l'annulation. Distigue (§2 LOT 17) :
 * - `done`                : l'outil a rendu avant tout abort.
 * - `cancelled-confirmed` : abort externe + rejet coopératif portant le motif d'arrêt.
 * - `timeout-confirmed`   : deadline + rejet coopératif portant le motif timeout.
 * - `uncertain`           : le signal a été aborté MAIS l'opération a terminé
 *   d'elle-même (ignoré le signal), ou a été abandonnée à la deadline sans preuve
 *   d'arrêt. `lateResult` n'est JAMAIS persisté comme succès.
 */
export type DispatchOutcome =
  | { kind: "done"; value: unknown }
  | { kind: "cancelled-confirmed" }
  | { kind: "timeout-confirmed" }
  | { kind: "uncertain"; reason: "ignored-abort" | "ignored-timeout"; lateResult?: unknown };

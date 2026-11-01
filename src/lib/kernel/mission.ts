/**
 * KelyOS kernel — Operator Core contract + lifecycle state machine (Phase 2).
 *
 * A versionable mission contract and an EXPLICIT lifecycle. A mission is a
 * governed, tenant-owned unit of work that the future engines (context, decision,
 * planner, governance, tools, memory, LLM) will attach to — Phase 2 defines the
 * shape and the legal transitions, it does NOT fabricate an execution engine.
 *
 * Design rules honored here:
 *  - terminal states are never silently rewritten (protected transitions);
 *  - a mission is NOT `completed` merely because an HTTP call returned;
 *  - errors stay structured and non-sensitive;
 *  - end-to-end correlation is carried on every record + event.
 */
import { KernelError } from "./errors";

export const MISSION_CONTRACT_VERSION = 1 as const;

/**
 * États du cycle de vie — **liste exécutée, source du type** : l'union résultante est
 * exactement celle déclarée avant la Feature 020 (`queued | running | awaiting_approval
 * | completed | failed | cancelled`). Le sens unique garantit qu'aucun état ne peut
 * exister sans être servi ni être testable (FR-006).
 */
export const MISSION_STATES = [
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
] as const;

/** Explicit business lifecycle states. */
export type MissionState = (typeof MISSION_STATES)[number];

/** States from which no further transition is allowed. */
export const TERMINAL_STATES: readonly MissionState[] = ["completed", "failed", "cancelled"];

export function isTerminal(s: MissionState): boolean {
  return TERMINAL_STATES.includes(s);
}

/**
 * Allowed transitions. `queued` must go through `running` before it can reach a
 * success/failure terminal — an accepted-but-not-run mission can only be `cancelled`.
 *
 * Feature 008 (#09) — ADDITIF STRICT : `awaiting_approval` (non terminal) porte la
 * garde d'écriture par palier de risque. `queued → awaiting_approval` quand un outil
 * high-risk est bloqué faute d'approbation ; la reprise est TOUJOURS humaine :
 * `awaiting_approval → running` (après approbation) ou `→ cancelled|failed` (refus /
 * expiration). AUCUNE transition existante n'est modifiée ; les terminaux restent
 * immuables. Rien ne franchit `awaiting_approval` automatiquement (déterminisme).
 */
const ALLOWED: Record<MissionState, readonly MissionState[]> = {
  queued: ["running", "cancelled", "awaiting_approval"],
  running: ["completed", "failed", "cancelled"],
  awaiting_approval: ["running", "cancelled", "failed"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function canTransition(from: MissionState, to: MissionState): boolean {
  return ALLOWED[from].includes(to);
}

/** Fail-closed guard: an illegal transition is a conflict (409), never applied. */
export function assertTransition(from: MissionState, to: MissionState): void {
  if (!canTransition(from, to)) {
    throw KernelError.conflict(`Transition de mission interdite : ${from} → ${to}.`);
  }
}

/** The persisted, tenant-scoped mission record (ISO strings for timestamps). */
export interface MissionRecord {
  id: string;
  tenantId: string;
  principalId: string;
  correlationId: string;
  contractVersion: number;
  request: string;
  state: MissionState;
  idempotencyKey: string | null;
  /**
   * Feature 039 (C-118, D-FK-12) — ancre mission → projet (miroir du chemin orchestré).
   * `null` = mission sans projet : elle ne peut écrire AUCUN octet (la route de capacité
   * FR-007 la refuse `project_root_missing`, décision propriétaire du 31/10). Jamais un
   * repli silencieux sur le dépôt (D3).
   */
  projectId: string | null;
  result: unknown | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  finishedAt: string | null;
}

/**
 * Vocabulaire des événements du journal append-only — **liste exécutée** pour que la
 * parité client ↔ serveur soit TESTABLE et pas seulement déclarée (Feature 020,
 * FR-006). L'union `MissionEvent["type"]` est exactement celle d'avant : seul le sens
 * de définition change (le tableau est la source, le type en est dérivé).
 */
export const MISSION_EVENT_TYPES = [
  "created",
  "started",
  "cancelled",
  "completed",
  "failed",
  "approval_required",
  "approved",
  "denied",
] as const;

export type MissionEventType = (typeof MISSION_EVENT_TYPES)[number];

/** A single append-only lifecycle event (audit journal — distinct from current state). */
export interface MissionEvent {
  id: string;
  missionId: string;
  type: MissionEventType;
  fromState: MissionState | null;
  toState: MissionState;
  correlationId: string;
  at: string;
}

/** Input for creating a mission (validated by the route contract). */
export interface NewMissionInput {
  request: string;
  idempotencyKey?: string | null;
  /**
   * Feature 039 (C-118, D-FK-12) — ancre mission → projet, optionnelle à la création.
   * Validée UUID par le contrat de route ; la garde d'appartenance tenant est appliquée
   * dans `createMission` (fail-closed : un projet d'un autre tenant est refusé, non lié).
   */
  projectId?: string | null;
}

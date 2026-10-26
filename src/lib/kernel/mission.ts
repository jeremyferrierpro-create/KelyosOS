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

/** Explicit business lifecycle states. */
export type MissionState = "queued" | "running" | "completed" | "failed" | "cancelled";

export const MISSION_STATES: readonly MissionState[] = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
];

/** States from which no further transition is allowed. */
export const TERMINAL_STATES: readonly MissionState[] = ["completed", "failed", "cancelled"];

export function isTerminal(s: MissionState): boolean {
  return TERMINAL_STATES.includes(s);
}

/**
 * Allowed transitions. `queued` must go through `running` before it can reach a
 * success/failure terminal — an accepted-but-not-run mission can only be `cancelled`.
 */
const ALLOWED: Record<MissionState, readonly MissionState[]> = {
  queued: ["running", "cancelled"],
  running: ["completed", "failed", "cancelled"],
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
  result: unknown | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  finishedAt: string | null;
}

/** A single append-only lifecycle event (audit journal — distinct from current state). */
export interface MissionEvent {
  id: string;
  missionId: string;
  type: "created" | "started" | "cancelled" | "completed" | "failed";
  fromState: MissionState | null;
  toState: MissionState;
  correlationId: string;
  at: string;
}

/** Input for creating a mission (validated by the route contract). */
export interface NewMissionInput {
  request: string;
  idempotencyKey?: string | null;
}

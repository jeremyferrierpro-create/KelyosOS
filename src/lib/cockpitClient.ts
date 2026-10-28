/**
 * Kelyos cockpit — governed runtime client (browser, Phase 4).
 *
 * Talks to the BFF using SAME-ORIGIN fetch with the browser's cookies. It NEVER sets
 * an Authorization header and NEVER handles a bearer: the HttpOnly session cookie is
 * sent automatically and resolved server-side. It also imports no server module, so
 * no secret or privileged code can reach the bundle.
 */

export type GovernedState = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface GovernedMission {
  id: string;
  correlationId: string;
  request: string;
  state: GovernedState;
  result: unknown | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface GovernedEvent {
  id: string;
  missionId: string;
  type: "created" | "started" | "cancelled" | "completed" | "failed";
  fromState: GovernedState | null;
  toState: GovernedState;
  at: string;
}

/** A governed failure surfaced to the UI: carries the machine code + non-sensitive message. */
export class GovernedError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  constructor(code: string, message: string, status: number, correlationId?: string) {
    super(message);
    this.name = "GovernedError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
  }
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
  correlationId?: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json: Envelope<T> | null = null;
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    throw new GovernedError("network", "Réponse invalide du runtime.", res.status);
  }
  if (!res.ok || !json || json.ok !== true) {
    const code = json?.error?.code ?? (res.status === 401 ? "unauthorized" : "internal");
    const message = json?.error?.message ?? "Le runtime a refusé la requête.";
    throw new GovernedError(code, message, res.status, json?.correlationId);
  }
  return json.data as T;
}

/** Explicitly activates the bounded demo session (server decides identity/scope). */
export function ensureDemoSession(): Promise<{ mode: string; principal: string; expiresAt: string }> {
  return call("POST", "/api/session");
}

export function logoutDemoSession(): Promise<{ revoked: boolean }> {
  return call("DELETE", "/api/session");
}

export function createGovernedMission(
  request: string,
  idempotencyKey?: string,
): Promise<{ mission: GovernedMission }> {
  return call("POST", "/api/cockpit/missions", { request, idempotencyKey });
}

export function executeGovernedMission(
  id: string,
  tool: string,
  args?: unknown,
): Promise<{ mission: GovernedMission; outcome: GovernedState }> {
  return call("POST", `/api/cockpit/missions/${encodeURIComponent(id)}/execute`, { tool, args });
}

export function readGovernedMission(id: string, withHistory = false): Promise<{ mission: GovernedMission; events?: GovernedEvent[] }> {
  return call("GET", `/api/cockpit/missions/${encodeURIComponent(id)}${withHistory ? "?history=1" : ""}`);
}

/* ─────── LOT 7 — Missions orchestrées multi-étapes ─────── */

export type OrchMissionState =
  | "pending" | "running" | "cancel_requested" | "succeeded" | "partial"
  | "failed" | "blocked" | "timed_out" | "cancelled";

export interface OrchestratedStepSummary {
  stepId: string;
  state: string;
  tool: string;
  engineId?: string;
  durationMs?: number;
  error?: { code: string; message: string };
}

export interface OrchestratedMissionDTO {
  id: string;
  tenantId: string;
  principalId: string;
  correlationId: string;
  goal: string;
  state: OrchMissionState;
  declaration: Record<string, unknown>;
  report: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  idempotencyKey: string | null;
  contractVersion: number;
  /** Feature 004 (lot 20) — filiation de reprise contrôlée ; null pour une mission ordinaire. */
  parentMissionId: string | null;
  conversationId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface CreateOrchestratedInput {
  goal: string;
  steps: Array<{
    id: string;
    tool: string;
    args?: Record<string, unknown>;
    dependsOn?: string[];
    engineHint?: string;
  }>;
  limits?: { maxSteps?: number; stepTimeoutMs?: number; missionTimeoutMs?: number };
  idempotencyKey?: string;
}

export function listOrchestratedMissions(limit = 50): Promise<{ count: number; missions: OrchestratedMissionDTO[] }> {
  return call("GET", `/api/cockpit/missions/orchestrated?limit=${limit}`);
}

export function getOrchestratedMission(id: string): Promise<{ mission: OrchestratedMissionDTO }> {
  return call("GET", `/api/cockpit/missions/orchestrated/${encodeURIComponent(id)}`);
}

export function createAndExecuteOrchestrated(input: CreateOrchestratedInput): Promise<{ mission: OrchestratedMissionDTO }> {
  return call("POST", "/api/cockpit/missions/orchestrated", input);
}

/**
 * LOT 12 — Creates a mission with async execution (202 Accepted).
 * The mission is in 'pending' state; execution proceeds in background.
 */
export function submitOrchestratedMission(input: CreateOrchestratedInput): Promise<{ mission: OrchestratedMissionDTO }> {
  return call("POST", "/api/cockpit/missions/orchestrated", input);
}

/** Synchronous fallback: pass ?sync=1 for legacy behavior. */
export function createAndExecuteOrchestratedSync(input: CreateOrchestratedInput): Promise<{ mission: OrchestratedMissionDTO }> {
  return call("POST", "/api/cockpit/missions/orchestrated?sync=1", input);
}

export interface CancelResult {
  cancelled: boolean;
  confirmed: boolean;
  missionId: string;
  state: string;
  method?: string;
  message?: string;
}

export function cancelOrchestratedMission(id: string): Promise<CancelResult> {
  return call("POST", `/api/cockpit/missions/orchestrated/${encodeURIComponent(id)}/cancel`);
}

/* ─────── Feature 004 (lot 20) — Reprise contrôlée (workflow-persistent) ─────── */

/** Correctif EXPLICITE de l'opérateur sur une étape rejouée — jamais décidé par le kernel. */
export interface ContinuationStepOverride {
  tool?: string;
  args?: Record<string, unknown>;
}

/** Proposition calculée par le kernel depuis la mission + le journal PERSISTÉS (preuve, pas devinette). */
export interface ContinuationProposalDTO {
  parentMissionId: string;
  parentState: string;
  eligible: boolean;
  reason?: string;
  replaySteps: Array<{ id: string; tool: string; args: Record<string, unknown>; dependsOn: string[]; engineHint?: string }>;
  reusedStepIds: string[];
  droppedDependsOn: Record<string, string[]>;
  danglingRefs: string[];
  stepStates: Record<string, string>;
}

export interface ContinuationProposalResult {
  parentMissionId: string;
  parentGoal: string;
  proposal: ContinuationProposalDTO;
  reusedEvidence: Array<{ stepId: string; finishedAt: string | null }>;
}

/** GET — lecture seule de la proposition (aucune exécution déclenchée). */
export function getContinuationProposal(id: string): Promise<ContinuationProposalResult> {
  return call("GET", `/api/cockpit/missions/orchestrated/${encodeURIComponent(id)}/continuation`);
}

/** POST — acceptation explicite : crée la mission enfant via le chemin gouverné submit (202). */
export function acceptContinuation(
  id: string,
  overrides?: Record<string, ContinuationStepOverride>,
): Promise<{ mission: OrchestratedMissionDTO; parentMissionId: string; conversationId: string; reusedStepIds: string[]; danglingRefs: string[] }> {
  return call("POST", `/api/cockpit/missions/orchestrated/${encodeURIComponent(id)}/continuation`, { overrides });
}

/* ─────── LOT 16 — Journal d'exécution par étape ─────── */
/* LOT 17/18 : `uncertain` est un verdict LOT 17 (timeout/annulation à issue non
 * démontrée). Le client doit le connaître pour ne JAMAIS le rendre comme un succès. */
export type StepJournalState =
  | "pending" | "running" | "succeeded" | "failed" | "blocked" | "cancelled" | "uncertain";

export interface StepJournalEntry {
  order: number;
  stepId: string;
  tool: string;
  state: StepJournalState;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  error: { code: string; message: string } | null;
}

export interface StepJournalResult {
  missionId: string;
  missionState: OrchMissionState;
  count: number;
  steps: StepJournalEntry[];
}

/** Reads the step execution journal for a mission (tenant-scoped, sanitized). */
export function getMissionStepJournal(id: string): Promise<StepJournalResult> {
  return call("GET", `/api/cockpit/missions/orchestrated/${encodeURIComponent(id)}/steps`);
}

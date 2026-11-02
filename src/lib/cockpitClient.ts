/**
 * Kelyos cockpit — governed runtime client (browser, Phase 4).
 *
 * Talks to the BFF using SAME-ORIGIN fetch with the browser's cookies. It NEVER sets
 * an Authorization header and NEVER handles a bearer: the HttpOnly session cookie is
 * sent automatically and resolved server-side. It also imports no server module, so
 * no secret or privileged code can reach the bundle.
 */

export type { ApprovalView } from "./approvalClient";

import { readSessionState } from "./session/sessionClient";
import { decideSessionGate, type SessionGateRequirement } from "./session/session-gate";

/**
 * Feature 020 (P055) — le vocabulaire du client est celui du **serveur**, ni plus ni
 * moins. Deux divergences mesurées (T005) sont corrigées ici et verrouillées par test
 * (`contract-parity.test.ts`, FR-006) : un client **plus étroit** que le serveur
 * transformait une attente de décision humaine en refus apparent à l'écran.
 */
export const GOVERNED_STATES = [
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
] as const;
export type GovernedState = (typeof GOVERNED_STATES)[number];

export const GOVERNED_EVENT_TYPES = [
  "created",
  "started",
  "cancelled",
  "completed",
  "failed",
  "approval_required",
  "approved",
  "denied",
] as const;
export type GovernedEventType = (typeof GOVERNED_EVENT_TYPES)[number];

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
  /** Les trois événements d'approbation (#09) sont servis par la route `?history=1`. */
  type: GovernedEventType;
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

/**
 * Porte d'exécution : s'assure qu'une session EXPLOITABLE est présentée, en donnant la
 * priorité à la session réelle. Mesuré en navigateur (30/10/2026) : les six voies du
 * cockpit appelaient directement `ensureDemoSession()`, donc sans `KELYOS_DEMO_ENABLED`
 * l'application était inexécutable **même pour un opérateur connecté**.
 *
 * Aucun affaiblissement ici : la décision vient de la projection assainie de
 * `GET /api/session` (module pur `session-gate`), le serveur reste seul juge des
 * portées, et un refus est levé **nommément** plutôt que masqué par une simulation.
 */
export async function ensureExecutionSession(requirement: SessionGateRequirement): Promise<void> {
  const read = await readSessionState();
  const gate = decideSessionGate(read.ok ? read.data : null, requirement);
  if (gate.kind === "use-existing") return;
  if (gate.kind === "activate-demo") {
    await ensureDemoSession();
    return;
  }
  throw new GovernedError(gate.code, gate.message, gate.code === "insufficient_scope" ? 403 : 401);
}

export function logoutDemoSession(): Promise<{ revoked: boolean }> {
  return call("DELETE", "/api/session");
}

export function createGovernedMission(
  request: string,
  idempotencyKey?: string,
  projectId?: string | null,
): Promise<{ mission: GovernedMission }> {
  // Feature 039 (C-118, D-FK-12) — `projectId` optionnel : l'ancre mission → projet, fournie
  // seulement quand la démo s'appuie explicitement sur son atelier (capacité FR-007). Absent,
  // le corps reste identique à avant (rétro-compat) — jamais un `projectId: undefined` envoyé.
  return call("POST", "/api/cockpit/missions", {
    request,
    idempotencyKey,
    ...(projectId ? { projectId } : {}),
  });
}

/**
 * Feature 039 (C-118, D-FK-12) — état LU de l'atelier de démo, projeté côté serveur.
 * Le client ne DÉDUIT rien : `provisioned` vient du serveur, tout le reste est un refus
 * honnête (jamais un atelier supposé). Forme volontairement étroite (le client n'a pas
 * besoin des motifs internes de `readWorkspaceState`).
 */
export interface DemoAtelierPointer {
  projectId: string;
  workspaceState: "provisioned" | "missing" | "refused" | "unreadable" | "not_found";
}

export async function getDemoAtelier(): Promise<DemoAtelierPointer> {
  const raw = await call<{ projectId: string; workspace: { found?: boolean; state?: string } }>(
    "GET",
    "/api/cockpit/demo-atelier",
  );
  const w = raw?.workspace ?? null;
  const workspaceState =
    w && w.found === true &&
    ["provisioned", "missing", "refused", "unreadable"].includes(String(w.state))
      ? (String(w.state) as DemoAtelierPointer["workspaceState"])
      : "not_found";
  return { projectId: raw.projectId, workspaceState };
}

/**
 * Feature 020 (P055) — vue d'approbation servie par `/execute` (projection `sanitizeApproval`).
 * **Distincte** de `ApprovalView` (liste `GET /approvals`) : le serveur n'y envoie ni
 * `missionId` ni `decidedAt`. Frapper `ExecuteOutcome.approval` du type large serait
 * promettre à l'écran deux champs que le runtime ne renvoie pas — le défaut exact que
 * FR-006 interdit. La parité est verrouillée par `contract-parity.test.ts`.
 */
export interface ExecutionApprovalView {
  id: string;
  tool: string;
  risk: string;
  status: string;
  requestedAt: string;
  expiresAt: string;
}

/**
 * Feature 020 (P055) — issue d'un `/execute` gouverné. La route renvoie **déjà** la
 * vue d'approbation quand la garde #09 bloque (`approvalRequired` + `approval`) : le
 * client doit la remonter, sinon l'opérateur ne peut pas savoir quelle décision on
 * attend de lui. Additif : `mission` et `outcome` gardent leur sens et leur forme.
 */
export interface ExecuteOutcome {
  mission: GovernedMission;
  outcome: GovernedState;
  /** Présent quand l'outil à risque n'a **pas** été appelé (zéro octet écrit). */
  approvalRequired?: boolean;
  approval?: ExecutionApprovalView;
}

export function executeGovernedMission(
  id: string,
  tool: string,
  args?: unknown,
): Promise<ExecuteOutcome> {
  return call("POST", `/api/cockpit/missions/${encodeURIComponent(id)}/execute`, { tool, args });
}

export function readGovernedMission(id: string, withHistory = false): Promise<{ mission: GovernedMission; events?: GovernedEvent[] }> {
  return call("GET", `/api/cockpit/missions/${encodeURIComponent(id)}${withHistory ? "?history=1" : ""}`);
}

/**
 * Feature 013 (P048) — liste des missions GOUVERNÉES du tenant courant (lecture seule).
 * Additif : aucune fonction existante n'est modifiée. Sans identité, la route répond
 * 401 et le panneau affiche « Session requise » au lieu d'un faux « aucune mission ».
 */
export function listGovernedMissions(limit = 50): Promise<{ count: number; missions: GovernedMission[] }> {
  return call("GET", `/api/cockpit/missions?limit=${limit}`);
}

/* ─────── LOT 7 — Missions orchestrées multi-étapes ─────── */

export type OrchMissionState =
  | "pending" | "running" | "cancel_requested" | "succeeded" | "partial"
  | "failed" | "blocked" | "timed_out" | "cancelled"
  // Feature 045 (C-124, D-FK-11) — pause humaine PAR PAS : état NON terminal,
  // observable par la GET mission ; jamais rendu comme un succès ni un échec.
  | "awaiting_approval";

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
  /**
   * Feature 039 (C-118) — ancre mission → projet (atelier confiné). Fournie seulement
   * quand la démo s'appuie explicitement sur son atelier ; absent = corps identique
   * à avant (rétro-compat, jamais un `projectId: undefined` envoyé).
   */
  projectId?: string | null;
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

/** Plan renvoyé par le planificateur gouverné (Feature 006). Ne crée aucune mission. */
export interface PlannedSteps {
  goal: string;
  /** Origine de la décision — rendue honnêtement (cerveau local vs repli). */
  origin: "llm-local" | "deterministic-fallback";
  rationale: string;
  steps: CreateOrchestratedInput["steps"];
  limits?: CreateOrchestratedInput["limits"];
  /** Outils refusés par admission (traçabilité ; jamais expédiés). */
  rejectedTools: string[];
}

/**
 * POST /api/planner/mission — demande un plan pour un objectif (cerveau local
 * Ollama + admission fail-closed + repli déterministe étiqueté). Additif : la
 * soumission réelle passe ensuite par `submitOrchestratedMission` (inchangée).
 */
export function planGovernedMission(goal: string): Promise<PlannedSteps> {
  return call("POST", "/api/planner/mission", { goal });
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

/**
 * Kelyos — client des demandes d'approbation PAR PAS du chemin ORCHESTRÉ (navigateur, **pur**).
 *
 * Feature 045 (C-124, D-FK-11, P069). Décliné d'`approvalClient.ts`, élargi au `stepId`
 * (l'unité d'approbation est le PAS, pas la mission) et augmenté d'une reprise explicite.
 *
 * Routes gouvernées existantes (T011–T013, prouvées) :
 *   - `GET  /api/cockpit/missions/orchestrated/:id/approvals` (`mission:read`, vue assainie)
 *   - `POST /api/cockpit/missions/orchestrated/:id/approvals/:approvalId/decision` (CAS)
 *   - `POST /api/cockpit/missions/orchestrated/:id/resume` (reprise humaine, CAS `awaiting→running`)
 *
 * Discipline identique au client mono : fetch SAME-ORIGIN avec cookies, JAMAIS d'en-tête
 * `Authorization`, aucun jeton manipulé, aucun module serveur importé. Projections validées
 * FAIL-FERMÉ : une vue illisible est un échec typé ; la construction sur liste BLANCHE écarte
 * mécaniquement l'empreinte (`argsHash`) et les identifiants internes (C5/principe IV).
 */
import { findForbiddenKeys } from "./session/session-state";
import {
  APPROVAL_STATUSES,
  APPROVAL_DECISIONS,
  RISK_TIERS,
  type ApprovalStatus,
  type ApprovalDecision,
  type RiskTier,
} from "./kernel/approval-vocab";
import type { OrchestratedApprovalView } from "./kernel/orchestrated-approval";

export { APPROVAL_STATUSES, APPROVAL_DECISIONS, RISK_TIERS };
export type { ApprovalStatus, ApprovalDecision, RiskTier, OrchestratedApprovalView };

export class OrchestratedApprovalError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  constructor(code: string, message: string, status: number, correlationId?: string) {
    super(message);
    this.name = "OrchestratedApprovalError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
  }
}

/* ─────────────── URLs : une seule fabrique, comparée aux routes par test ─────────────── */

export function orchestratedApprovalsUrl(missionId: string): string {
  return `/api/cockpit/missions/orchestrated/${encodeURIComponent(missionId)}/approvals`;
}
export function orchestratedDecisionUrl(missionId: string, approvalId: string): string {
  return `/api/cockpit/missions/orchestrated/${encodeURIComponent(missionId)}/approvals/${encodeURIComponent(approvalId)}/decision`;
}
export function orchestratedResumeUrl(missionId: string): string {
  return `/api/cockpit/missions/orchestrated/${encodeURIComponent(missionId)}/resume`;
}

/* ─────────────── validation fail-fermée des projections ─────────────── */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Vue d'un PAS en attente : tous les champs présents, énumérations fermées, `stepId` non vide,
 * aucune clé interdite. Construction sur liste blanche → l'empreinte n'est JAMAIS retenue (C5).
 */
export function parseOrchestratedApprovalView(value: unknown): OrchestratedApprovalView | null {
  if (!isRecord(value)) return null;
  if (findForbiddenKeys(value).length > 0) return null;
  const { id, missionId, stepId, tool, risk, status, requestedAt, decidedAt, expiresAt } = value;
  if (typeof id !== "string" || id.trim() === "") return null;
  if (typeof missionId !== "string" || missionId.trim() === "") return null;
  if (typeof stepId !== "string" || stepId.trim() === "") return null;
  if (typeof tool !== "string" || tool.trim() === "") return null;
  if (typeof risk !== "string" || !(RISK_TIERS as readonly string[]).includes(risk)) return null;
  if (typeof status !== "string" || !(APPROVAL_STATUSES as readonly string[]).includes(status)) return null;
  if (typeof requestedAt !== "string" || requestedAt.trim() === "") return null;
  if (typeof expiresAt !== "string" || expiresAt.trim() === "") return null;
  if (decidedAt !== null && typeof decidedAt !== "string") return null;
  return {
    id,
    missionId,
    stepId,
    tool,
    risk: risk as RiskTier,
    status: status as ApprovalStatus,
    requestedAt,
    decidedAt: decidedAt === null ? null : (decidedAt as string),
    expiresAt,
  };
}

export function parseOrchestratedApprovalList(value: unknown): OrchestratedApprovalView[] | null {
  if (!isRecord(value) || !Array.isArray(value.approvals)) return null;
  const out: OrchestratedApprovalView[] = [];
  for (const raw of value.approvals) {
    const v = parseOrchestratedApprovalView(raw);
    if (!v) return null; // fail-fermé : une liste partiellement lisible n'est pas servie
    out.push(v);
  }
  return out;
}

export interface OrchestratedDecisionResult {
  approval: OrchestratedApprovalView;
  /** Le serveur ne reprend JAMAIS seul : `false` est un contrat, pas une option. */
  resumed: boolean;
}

export function parseOrchestratedDecisionResult(value: unknown): OrchestratedDecisionResult | null {
  if (!isRecord(value)) return null;
  if (value.resumed !== false) return null;
  const approval = parseOrchestratedApprovalView(value.approval);
  return approval ? { approval, resumed: false } : null;
}

/** Résultat d'une reprise : on ne retient que l'état de mission rendu (jamais d'empreinte). */
export interface OrchestratedResumeResult {
  missionId: string;
  state: string;
}

export function parseOrchestratedResumeResult(value: unknown): OrchestratedResumeResult | null {
  if (!isRecord(value) || !isRecord(value.mission)) return null;
  const { id, state } = value.mission as Record<string, unknown>;
  if (typeof id !== "string" || id.trim() === "") return null;
  if (typeof state !== "string" || state.trim() === "") return null;
  return { missionId: id, state };
}

/* ─────────────── appels réseau ─────────────── */

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
  correlationId?: string;
}

async function request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new OrchestratedApprovalError("network", "Runtime injoignable (réseau).", 0);
  }
  let json: Envelope<T> | null = null;
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    throw new OrchestratedApprovalError("invalid_projection", "Réponse illisible du runtime (enveloppe absente).", res.status);
  }
  if (!res.ok || !json || json.ok !== true) {
    const code = json?.error?.code ?? (res.status === 401 ? "unauthorized" : "internal");
    const message = json?.error?.message ?? "Le runtime a refusé la requête.";
    // Les messages serveur sont propagés TELS QUELS (aucun euphémisme).
    throw new OrchestratedApprovalError(code, message, res.status, json?.correlationId);
  }
  return json.data as T;
}

/** Liste les demandes d'approbation PAR PAS d'une mission orchestrée (lecture seule). */
export async function listOrchestratedMissionApprovals(missionId: string): Promise<OrchestratedApprovalView[]> {
  const data = await request<unknown>("GET", orchestratedApprovalsUrl(missionId));
  const approvals = parseOrchestratedApprovalList(data);
  if (!approvals) {
    throw new OrchestratedApprovalError("invalid_projection", "Le runtime a renvoyé des approbations illisibles.", 200);
  }
  return approvals;
}

/** Décision HUMAINE (`approve`|`deny`) sur un PAS — scopes d'écriture serveur, CAS, aucun automatisme. */
export async function decideOrchestratedApproval(
  missionId: string,
  approvalId: string,
  decision: ApprovalDecision,
): Promise<OrchestratedDecisionResult> {
  if (!(APPROVAL_DECISIONS as readonly string[]).includes(decision)) {
    throw new OrchestratedApprovalError("invalid_decision", `Décision inconnue « ${decision} » (approve | deny).`, 0);
  }
  const data = await request<unknown>("POST", orchestratedDecisionUrl(missionId, approvalId), { decision });
  const parsed = parseOrchestratedDecisionResult(data);
  if (!parsed) {
    throw new OrchestratedApprovalError("invalid_projection", "Le runtime a renvoyé une décision illisible.", 200);
  }
  return parsed;
}

/** Reprise HUMAINE explicite d'une mission en attente — CAS `awaiting_approval → running`. */
export async function resumeOrchestratedMissionViaHttp(missionId: string): Promise<OrchestratedResumeResult> {
  const data = await request<unknown>("POST", orchestratedResumeUrl(missionId));
  const parsed = parseOrchestratedResumeResult(data);
  if (!parsed) {
    throw new OrchestratedApprovalError("invalid_projection", "Le runtime a renvoyé une reprise illisible.", 200);
  }
  return parsed;
}

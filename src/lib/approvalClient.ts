/**
 * Kelyos — client des demandes d'approbation (navigateur, **pur**).
 *
 * Feature 020 (P055) · FR-005, FR-011, FR-013, FR-017.
 *
 * Les routes existent DÉJÀ et sont gouvernées, prouvées en #09 :
 *   - `GET  /api/missions/:id/approvals` (`mission:read`, vue assainie)
 *   - `POST /api/missions/:id/approvals/:approvalId/decision` (origine de confiance,
 *     `mission:write` + `tool:execute`, CAS `pending → approved|denied`)
 * Aucun navigateur ne les appelait : un opérateur déclenchant une écriture à risque
 * restait bloqué **sans surface pour décider** (défaut mesuré T004). Ce module ferme
 * ce vide **sans nouvelle route**.
 *
 * Discipline : fetch SAME-ORIGIN avec les cookies, JAMAIS d'en-tête `Authorization`,
 * aucun jeton manipulé, aucun module serveur importé. Les vues sont validées
 * **fail-fermé** : une projection illisible est un échec typé, jamais un objet à moitié
 * lu — et `findForbiddenKeys` refuse mécaniquement toute matière secrète qui serait
 * passée par là.
 */
import { findForbiddenKeys } from "./session/session-state";

/** Statuts persistés par `kernel_mission_approvals` (contrat #09). */
export const APPROVAL_STATUSES = ["pending", "approved", "denied", "expired"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** Niveaux de risque du noyau (`RiskTier`). */
export const APPROVAL_RISKS = ["low", "medium", "high"] as const;
export type ApprovalRisk = (typeof APPROVAL_RISKS)[number];

/** Décision humaine — mêmes valeurs que `ApprovalDecisionSchema` côté serveur. */
export const APPROVAL_DECISIONS = ["approve", "deny"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** Vue assainie servie par le serveur (ni empreinte, ni identifiant interne). */
export interface ApprovalView {
  readonly id: string;
  readonly missionId: string;
  readonly tool: string;
  readonly risk: ApprovalRisk;
  readonly status: ApprovalStatus;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly expiresAt: string;
}

export class ApprovalError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  constructor(code: string, message: string, status: number, correlationId?: string) {
    super(message);
    this.name = "ApprovalError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
  }
}

/* ─────────────── URLs : une seule fabrique, comparée aux routes par test ─────────────── */

export function approvalsUrl(missionId: string): string {
  return `/api/missions/${encodeURIComponent(missionId)}/approvals`;
}

export function decisionUrl(missionId: string, approvalId: string): string {
  return `/api/missions/${encodeURIComponent(missionId)}/approvals/${encodeURIComponent(approvalId)}/decision`;
}

/* ─────────────── validation fail-fermée des projections ─────────────── */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Une vue de demande : tous les champs présents, énumérations fermées, aucune clé interdite. */
export function parseApprovalView(value: unknown): ApprovalView | null {
  if (!isRecord(value)) return null;
  if (findForbiddenKeys(value).length > 0) return null;
  const { id, missionId, tool, risk, status, requestedAt, decidedAt, expiresAt } = value;
  if (typeof id !== "string" || id.trim() === "") return null;
  if (typeof missionId !== "string" || missionId.trim() === "") return null;
  if (typeof tool !== "string" || tool.trim() === "") return null;
  if (typeof risk !== "string" || !(APPROVAL_RISKS as readonly string[]).includes(risk)) return null;
  if (typeof status !== "string" || !(APPROVAL_STATUSES as readonly string[]).includes(status)) return null;
  if (typeof requestedAt !== "string" || requestedAt.trim() === "") return null;
  if (typeof expiresAt !== "string" || expiresAt.trim() === "") return null;
  if (decidedAt !== null && typeof decidedAt !== "string") return null;
  return {
    id,
    missionId,
    tool,
    risk: risk as ApprovalRisk,
    status: status as ApprovalStatus,
    requestedAt,
    decidedAt: decidedAt === null ? null : (decidedAt as string),
    expiresAt,
  };
}

export function parseApprovalList(value: unknown): ApprovalView[] | null {
  if (!isRecord(value) || !Array.isArray(value.approvals)) return null;
  const out: ApprovalView[] = [];
  for (const raw of value.approvals) {
    const v = parseApprovalView(raw);
    if (!v) return null; // fail-fermé : une liste partiellement lisible n'est pas servie
    out.push(v);
  }
  return out;
}

export interface DecisionResult {
  approval: ApprovalView;
  /** Le serveur ne reprend JAMAIS seul : `false` est un contrat, pas une option. */
  resumed: boolean;
}

export function parseDecisionResult(value: unknown): DecisionResult | null {
  if (!isRecord(value)) return null;
  if (value.resumed !== false) return null;
  const approval = parseApprovalView(value.approval);
  return approval ? { approval, resumed: false } : null;
}

/* ─────────────── jugements purs sur l'état d'une demande ─────────────── */

/** La décision est-elle encore possible (CAS `pending` et non expirée) ? */
export function isDecidable(a: ApprovalView, nowIso: string): boolean {
  if (a.status !== "pending") return false;
  const exp = new Date(a.expiresAt).getTime();
  const now = new Date(nowIso).getTime();
  if (Number.isNaN(exp) || Number.isNaN(now)) return false;
  return now < exp;
}

/** Motif exact affiché quand une demande n'est plus décidable (aucun euphémisme). */
export function notDecidableReason(a: ApprovalView, nowIso: string): string | null {
  if (a.status !== "pending") return `la demande est déjà « ${a.status} » — la première décision fait foi`;
  return isDecidable(a, nowIso) ? null : `la demande a expiré (${a.expiresAt}) — refus fail-closed`;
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
    throw new ApprovalError("network", "Runtime injoignable (réseau).", 0);
  }
  let json: Envelope<T> | null = null;
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    throw new ApprovalError("invalid_projection", "Réponse illisible du runtime (enveloppe absente).", res.status);
  }
  if (!res.ok || !json || json.ok !== true) {
    const code = json?.error?.code ?? (res.status === 401 ? "unauthorized" : "internal");
    const message = json?.error?.message ?? "Le runtime a refusé la requête.";
    // FR-017 : le message serveur est propagé TEL QUEL.
    throw new ApprovalError(code, message, res.status, json?.correlationId);
  }
  return json.data as T;
}

/** Liste les demandes d'approbation d'une mission (`mission:read`, lecture seule). */
export async function listMissionApprovals(missionId: string): Promise<ApprovalView[]> {
  const data = await request<unknown>("GET", approvalsUrl(missionId));
  const approvals = parseApprovalList(data);
  if (!approvals) {
    throw new ApprovalError("invalid_projection", "Le runtime a renvoyé des approbations illisibles.", 200);
  }
  return approvals;
}

/** Décision HUMAINE (`approve`|`deny`) — scopes d'écriture serveur, CAS, aucun automatisme. */
export async function decideApproval(
  missionId: string,
  approvalId: string,
  decision: ApprovalDecision,
): Promise<DecisionResult> {
  if (!(APPROVAL_DECISIONS as readonly string[]).includes(decision)) {
    // Refus LOCAL avant réseau : le schéma serveur est une énumération fermée.
    throw new ApprovalError("invalid_decision", `Décision inconnue « ${decision} » (approve | deny).`, 0);
  }
  const data = await request<unknown>("POST", decisionUrl(missionId, approvalId), { decision });
  const parsed = parseDecisionResult(data);
  if (!parsed) {
    throw new ApprovalError("invalid_projection", "Le runtime a renvoyé une décision illisible.", 200);
  }
  return parsed;
}

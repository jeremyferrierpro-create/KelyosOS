/**
 * KelyOS — Feature 045 (C-124, P069, D-FK-11) : approbation humaine PAR PAS du
 * chemin orchestré — module PUR (aucune I/O, aucun import serveur, aucun LLM).
 *
 * Ce module est partageable serveur (routes, magasin) et navigateur (client,
 * panneau Agents) : c'est ici que vivent les règles de decidedabilité et la
 * projection assainie, pas dans les composants (discipline LOT 19/20 — le
 * décisionnel est testable en node, le rendu s'éprouve à l'écran).
 *
 * Contrats servis (contracts/approval-gate.md) :
 *  - C5 : la vue ne porte JAMAIS l'empreinte (`argsHash`) ni les identifiants
 *    internes (`requestedBy`/`decidedBy`) ; elle porte le `stepId` — l'unité
 *    d'approbation est le pas, l'humain doit savoir QUEL pas il autorise ;
 *  - C2 : la première décision fait foi (`already_decided`) ; une demande expirée
 *    n'est plus décidable (`expired`) — refus fail-closed, jamais d'euphémisme.
 */
import type { ApprovalStatus, ApprovalDecision, RiskTier } from "./approval";

export type { ApprovalStatus, ApprovalDecision };

/** Vue assainie d'une demande d'approbation d'un PAS orchestré (aucune matière secrète). */
export interface OrchestratedApprovalView {
  readonly id: string;
  readonly missionId: string;
  readonly stepId: string;
  readonly tool: string;
  readonly risk: RiskTier;
  readonly status: ApprovalStatus;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly expiresAt: string;
}

/** Ce que le magasin sait ; ce que le client voit — la projection est la barrière. */
export interface OrchestratedApprovalRecordLike {
  id: string;
  missionId: string;
  stepId: string;
  tool: string;
  risk: RiskTier;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt: string | null;
  expiresAt: string;
  /** Empreinte d'invocation — présente dans le record, JAMAIS dans la vue (C5). */
  argsHash: string;
}

/** Projection C5 : retire `argsHash` ; le reste est strict. */
export function sanitizeOrchestratedApproval(r: OrchestratedApprovalRecordLike): OrchestratedApprovalView {
  return {
    id: r.id,
    missionId: r.missionId,
    stepId: r.stepId,
    tool: r.tool,
    risk: r.risk,
    status: r.status,
    requestedAt: r.requestedAt,
    decidedAt: r.decidedAt,
    expiresAt: r.expiresAt,
  };
}

/* ─────────────── decidedabilité (patron `approvalClient`, source unique ici) ─────────────── */

/** La décision est-elle encore possible (statut `pending` et non expirée) ? */
export function isOrchestratedDecidable(a: Pick<OrchestratedApprovalView, "status" | "expiresAt">, nowIso: string): boolean {
  if (a.status !== "pending") return false;
  const exp = Date.parse(a.expiresAt);
  const now = Date.parse(nowIso);
  if (Number.isNaN(exp) || Number.isNaN(now)) return false;
  return now < exp;
}

/** Motif exact affiché quand une demande n'est plus décidable — code typé + message. */
export function orchestratedNotDecidableReason(
  a: Pick<OrchestratedApprovalView, "status" | "expiresAt">,
  nowIso: string,
): { code: "already_decided" | "expired"; message: string } | null {
  if (a.status !== "pending") {
    return { code: "already_decided", message: "La demande est déjà « " + a.status + " » — la première décision fait foi." };
  }
  if (!isOrchestratedDecidable(a, nowIso)) {
    return { code: "expired", message: "La demande a expiré (" + a.expiresAt + ") — refus fail-closed." };
  }
  return null;
}

/* ─────────────── l'attente à l'écran : la vue du pas en pause ─────────────── */

/** Une demande encore ouverte = `pending` non expirée — c'est elle qui bloque le pas. */
export function isPendingOpen(
  a: Pick<OrchestratedApprovalView, "status" | "expiresAt">,
  nowIso: string,
): boolean {
  return isOrchestratedDecidable(a, nowIso);
}

/** Rendu honnête de l'état d'attente (jamais de faux « en cours » — C5/FR rendu). */
export const AWAITING_APPROVAL_LABEL = "En attente d'approbation";

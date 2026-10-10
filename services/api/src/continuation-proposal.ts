/**
 * FOUNDATION-87 — OUTCOME → CONTINUATION PROPOSAL BOUNDARY (services/api, P1).
 *
 * MISSION (§2) : Dans quelles conditions un ExecutionOutcome déjà fermé et vérifié
 * peut-il produire une PROPOSITION DE CONTINUATION, sans accepter automatiquement
 * un objectif, sans autoriser une exécution et sans déclencher un nouveau runtime ?
 *
 *   F85 ExecutionOutcome → F86 consumption/projection → F87 CONTINUATION PROPOSAL
 *     → NO_CONTINUATION | PROPOSED_CONTINUATION → STOP.
 *
 * DOCTRINE — cette frontière est une frontière de PROPOSITION UNIQUEMENT :
 *  - CONTINUES the closed chain : elle CONSOMME l'ExecutionOutcome F85 via la
 *    frontière F86 `consumeVerifiedExecutionOutcome` (qui réutilise findRun +
 *    validateExecutionOutcome : intégrité, plancher sémantique, isolation tenant).
 *    Elle n'IMPLÉMENTE À NOUVEAU aucune lecture, validation, hash ni re-fermeture.
 *  - NE CRÉE AUCUNE AUTORITÉ D'OBJECTIF : elle ne produit PAS un CognitiveObjective,
 *    PAS une CognitiveObjectiveProposal (celle-ci est un brouillon d'OBJECTIF destiné à
 *    acceptObjectiveProposal / F76), n'appelle PAS acceptCognitiveObjective/acceptObjectiveProposal.
 *    Une proposition de continuation reste DISTINCTE d'un objectif et ne franchit JAMAIS F76
 *    (§3/§9/§13/§14).
 *  - ZÉRO autonomie / ZÉRO boucle : F87 ne DÉCIDE jamais de continuer par elle-même. Elle
 *    ne fabrique aucune intention ; elle ne formalise qu'une intention de continuation
 *    explicitement FOURNIE par l'appelant, et reste INERTe (§13).
 *  - DÉTERMINISTE et ZERO-LLM / ZERO-planner / ZERO-exécution (§10/§11) : la politique est
 *    une fonction pure de l'outcome consommé et de l'intention fournie ; aucun appel au
 *    planner, au LLM, à runAgent, à un outil, à une autorisation.
 *  - PLANCHER SÉMANTIQUE (§20) : une proposition n'élève JAMAIS le niveau de preuve de la
 *    source. Elle n'est émise que depuis VERIFIED_SUCCESS (proofLevel porté à l'identique,
 *    jamais supérieur) ; NOT_VERIFIED → NO_CONTINUATION (fail-closed, jamais « exécuté avec succès »).
 *  - SOURCE DE VÉRITÉ (§6/§16) : la source de vérité reste l'ExecutionOutcome F85. La
 *    ContinuationProposal est un objet de service LOCAL, DÉRIVÉ, NON persisté, marqué
 *    notASourceOfTruth/notAccepted/notExecutable/notAuthorizing ; sa persistance serait
 *    reconstruisable depuis l'outcome (§17 : F87 ne persiste RIEN).
 *  - HASH (§18) : aucune nouvelle autorité de hash. L'identité de la proposition dérive des
 *    données canoniques EXISTANTES (l'outcomeId est déjà addressé par contenu) ; aucune
 *    composition createHash/hashContent parallèle.
 *  - TENANT (§19) : le tenant ne vient QUE du principal authentifié ; un outcome d'un autre
 *    tenant est refusé fail-closed (via la consommation F86).
 *
 * NOUVELLE SURFACE AUTORITAIRE : aucune (NEW_CONTRACT=0, NEW_TABLES/STORES/MIGRATIONS=0,
 * NEW_AUTHORITIES/PROOF/HASH/GOVERNOR/PLANNER/LLM/EXECUTION/AGENT_RUNTIME=0).
 */

import { consumeVerifiedExecutionOutcome } from './outcome-consumption.js';
import type { OutcomeConsumptionDeps, ExecutionOutcomeProjection } from './outcome-consumption.js';
import type { Principal } from './principal.js';

/** Le statut de la frontière F87 (§7) : proposition ou absence de proposition. */
export const CONTINUATION_PROPOSAL_STATES = ['NO_CONTINUATION', 'PROPOSED_CONTINUATION'] as const;
export type ContinuationProposalState = (typeof CONTINUATION_PROPOSAL_STATES)[number];

/** L'état propre d'une proposition (§14) : TOUJOURS PROPOSED, jamais ACCEPTED. */
export const CONTINUATION_PROPOSAL_STATUS = 'PROPOSED' as const;
export type ContinuationProposalStatus = typeof CONTINUATION_PROPOSAL_STATUS;

/** Intention de continuation explicitement FOURNIE par l'appelant. F87 ne la FABRIQUE
 *  jamais : sans elle, NO_CONTINUATION (§13, aucune autonomie). */
export interface ContinuationIntent {
  /** Le sujet envisagé pour une éventuelle suite (echo, jamais un objectif gouverné). */
  subject: string;
  /** Raison humaine optionnelle fournie par l'appelant (echo déterministe). */
  reason?: string | null;
}

/** Paramètres de la frontière (§8 : principal = seule source du tenant). */
export interface ContinuationProposalParams {
  /** Identifiant du run-vertical outcome F85 à consommer puis proposer. */
  outcomeId: string;
  /** Principal authentifié ; null => AUTH_REQUIRED (fail-closed). */
  principal: Principal | null;
  /** Trace de la frontière F87 (traçabilité ; non autoritative). */
  traceId: string;
  /** Intention de continuation éventuelle, TOUJOURS fournie par l'appelant. */
  intent?: ContinuationIntent | null;
}

/** Niveau de preuve porté par la proposition : reprise À L'IDENTIQUE de la source,
 *  JAMAIS supérieur (§20). */
export type ContinuationProofLevel = 'VERIFIED' | 'NOT_VERIFIED';

/** La projection de PROPOSITION de continuation (objet de service LOCAL, DÉRIVÉ,
 *  NON persisté, NON une source de vérité, NON un objectif). */
export interface ContinuationProposal {
  representation: 'CONTINUATION_PROPOSAL';
  version: 'f87.1';
  /** Identifiant dérivé À PARTIR des données canoniques existantes (aucun nouveau hash). */
  proposalId: string;
  tenantId: string;
  /** Traçabilité de la source (issue de la projection F86). */
  sourceOutcomeId: string;
  sourceAgentRunId: string;
  /** État de la source, porté À L'IDENTIQUE (jamais amélioré). */
  sourceState: ExecutionOutcomeProjection['state'];
  /** Niveau de preuve porté à l'identique de la source, jamais supérieur. */
  proofLevel: ContinuationProofLevel;
  /** État de la proposition : TOUJOURS PROPOSED, jamais ACCEPTED (§14). */
  proposalState: ContinuationProposalStatus;
  /** Invariants négatifs explicitement observables. */
  accepted: false;
  executable: false;
  authorizing: false;
  /** Echo de l'intention fournie par l'appelant (F87 ne l'a pas fabriquée). */
  proposedSubject: string;
  proposedReason: string | null;
  /** Étiquette déterministe justifiant la proposition. */
  policyReason: string;
  /** Intégrité DÉRIVÉE des autorités existantes (aucune nouvelle autorité). */
  integrity: {
    sourceOutcomeHash: string;
    objectiveHash: string;
  };
  provenance: {
    derivedFrom: 'F85.ExecutionOutcome via F86 consumption';
    noLlmUsed: true;
    noPlannerUsed: true;
    noNewAgentRun: true;
    noNewObjective: true;
    noNewAuthorization: true;
    noExecution: true;
    notAccepted: true;
    notASourceOfTruth: true;
  };
}

/** Résultat de la frontière F87 : une PROPOSITION (ou son absence) + zéro effet. */
export interface ContinuationProposalResult {
  ok: boolean;
  /** La source a-t-elle passé consommation + intégrité + tenant (admissible) ? */
  admitted: boolean;
  proposalState: ContinuationProposalState;
  proposal: ContinuationProposal | null;
  /** Étiquette déterministe du dénouement (proposé ou refusé/absent). */
  reason: string;
  // ── preuves d'inertie (§10/§15) : structurellement à 0 ──────────────────
  executionCalls: 0;
  plannerCalls: 0;
  llmCalls: 0;
  agentRuns: 0;
  toolExecutions: 0;
  outcomeDelta: 0;
  errors: string[];
}

/** Réponse non admise : fail-closed, aucune proposition, zéro effet. */
function notAdmitted(reason: string, errors: readonly string[]): ContinuationProposalResult {
  return {
    ok: false,
    admitted: false,
    proposalState: 'NO_CONTINUATION',
    proposal: null,
    reason,
    executionCalls: 0,
    plannerCalls: 0,
    llmCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    errors: [...errors],
  };
}

/** Absence de continuation : source admissible mais aucune proposition justifiée. */
function noContinuation(reason: string): ContinuationProposalResult {
  return {
    ok: true,
    admitted: true,
    proposalState: 'NO_CONTINUATION',
    proposal: null,
    reason,
    executionCalls: 0,
    plannerCalls: 0,
    llmCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    errors: [],
  };
}

/** Identité de proposition DÉRIVÉE des données canoniques existantes (aucun nouveau hash) :
 *  l'outcomeId source est déjà addressé par contenu ; on le préfixe de façon déterministe. */
function deriveProposalId(sourceOutcomeId: string): string {
  const tail = sourceOutcomeId.replace(/^execution_outcome_/, '');
  return `continuation_${tail}`;
}

/** Construit la projection de proposition À PARTIR de la projection F86, en portant
 *  l'état et le niveau de preuve À L'IDENTIQUE de la source (jamais améliorés). */
function buildProposal(p: ExecutionOutcomeProjection, intent: ContinuationIntent, tenantId: string): ContinuationProposal {
  return {
    representation: 'CONTINUATION_PROPOSAL',
    version: 'f87.1',
    proposalId: deriveProposalId(p.outcomeId),
    tenantId,
    sourceOutcomeId: p.outcomeId,
    sourceAgentRunId: p.agentRunId,
    sourceState: p.state,
    proofLevel: p.verified ? 'VERIFIED' : 'NOT_VERIFIED',
    proposalState: 'PROPOSED',
    accepted: false,
    executable: false,
    authorizing: false,
    proposedSubject: intent.subject.trim(),
    proposedReason: intent.reason != null ? String(intent.reason).trim() : null,
    policyReason: 'VERIFIED_SUCCESS_WITH_EXPLICIT_INTENT',
    integrity: {
      sourceOutcomeHash: p.integrity.outcomeHash,
      objectiveHash: p.integrity.objectiveHash,
    },
    provenance: {
      derivedFrom: 'F85.ExecutionOutcome via F86 consumption',
      noLlmUsed: true,
      noPlannerUsed: true,
      noNewAgentRun: true,
      noNewObjective: true,
      noNewAuthorization: true,
      noExecution: true,
      notAccepted: true,
      notASourceOfTruth: true,
    },
  };
}

/**
 * FRONTIÈRE F87 — Outcome → Continuation Proposal (read-only derivation via F86, INERTE).
 *
 * Admission fail-closed (§8) : on CONSOMME d'abord l'outcome via F86 (auth + lecture
 * tenant-scopée + validateExecutionOutcome). Puis politique déterministe (§12) :
 *  - source NON VERIFIED_SUCCESS (ou non vérifiée) => NO_CONTINUATION (§20, jamais amélioré) ;
 *  - aucune intention fournie => NO_CONTINUATION (§13, F87 n'invente pas de suite) ;
 *  - sinon => PROPOSED_CONTINUATION, dérivée, non acceptée, non exécutable, non autorisante.
 *
 * ZÉRO exécution / planner / LLM / AgentRun / autorisation / objectif / boucle / persistance.
 */
export async function proposeContinuationFromOutcome(
  deps: OutcomeConsumptionDeps,
  params: ContinuationProposalParams,
): Promise<ContinuationProposalResult> {
  // 1-5 : réutilisation COMPLÈTE de la consommation F86 (auth, lecture tenant, intégrité,
  // plancher sémantique, absence d'exécution). On ne redécris aucune de ces autorités.
  const consumed = await consumeVerifiedExecutionOutcome(deps, {
    outcomeId: params.outcomeId,
    principal: params.principal,
    traceId: params.traceId,
  });
  if (!consumed.admitted || !consumed.projection) {
    return notAdmitted(consumed.state ? `CONSUMPTION_REFUSED_${consumed.state}` : 'CONSUMPTION_REFUSED', consumed.errors);
  }
  const p = consumed.projection;
  // Le tenant provient UNIQUEMENT du principal authentifié (défensif : F86 impose déjà
  // AUTH_REQUIRED sur un principal null ; ici admitted=true implique principal non-null).
  if (!params.principal) {
    return notAdmitted('AUTH_REQUIRED', ['AUTH_REQUIRED']);
  }
  const tenantId = params.principal.tenantId;

  // 6-7 : politique déterministe, fail-closed, sans autonomie ni élévation de preuve.
  // Une continuation n'est envisageable que depuis un succès VÉRIFIÉ (jamais NOT_VERIFIED
  // transformé en succès : §20). proofLevel porté à l'identique, jamais supérieur.
  if (p.state !== 'VERIFIED_SUCCESS' || p.verified !== true) {
    return noContinuation('SOURCE_NOT_VERIFIED_SUCCESS');
  }

  // §13 : F87 ne FABRIQUE aucune intention. Sans intention explicite de l'appelant,
  // aucune règle de continuation n'est satisfaite => NO_CONTINUATION.
  const intent = params.intent;
  if (!intent || typeof intent.subject !== 'string' || intent.subject.trim() === '') {
    return noContinuation('NO_CONTINUATION_INTENT');
  }

  // PROPOSED_CONTINUATION : dérivée de la source, jamais acceptée, jamais exécutoire.
  return {
    ok: true,
    admitted: true,
    proposalState: 'PROPOSED_CONTINUATION',
    proposal: buildProposal(p, intent, tenantId),
    reason: 'VERIFIED_SUCCESS_WITH_EXPLICIT_INTENT',
    executionCalls: 0,
    plannerCalls: 0,
    llmCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    errors: [],
  };
}

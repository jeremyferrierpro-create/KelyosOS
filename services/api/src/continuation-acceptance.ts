/**
 * FOUNDATION-88 — CONTINUATION PROPOSAL ACCEPTANCE BOUNDARY (services/api, P1).
 *
 * MISSION (§2) : Établir la plus petite frontière gouvernée permettant à une
 * `ContinuationProposal` F87 explicitement produite d'être REJECTED ou ACCEPTED et,
 * dans le seul cas ACCEPTED, de produire un `CognitiveObjective` accepté réutilisant
 * les autorités F74/F76 EXISTANTES.
 *
 *   F87 ContinuationProposal → F88 ACCEPTANCE BOUNDARY → REJECTED | ACCEPTED
 *     CognitiveObjective → STOP.
 *
 * DOCTRINE — cette frontière est une frontière d'ACCEPTATION UNIQUEMENT :
 *  - RÉUTILISE F76 (§5/§6/§10) : l'autorité canonique d'acceptation d'une PROPOSITION
 *    d'objectif est F76 `proposeCognitiveObjective` + `acceptObjectiveProposal`. F88 est
 *    un MINCE COMPOSITEUR : il ADAPTE la `ContinuationProposal` F87 vers un brouillon
 *    d'objectif, le confie à la MÊME autorité F76, et restitue l'`CognitiveObjective`
 *    canonique F74. Il ne crée AUCUNE seconde autorité d'acceptation (§5 NEW_AUTHORITY=0 ;
 *    interdit ContinuationAcceptanceAuthority / ContinuationGovernor / SecondObjectiveAcceptance).
 *  - PROPOSÉ ≠ ACCEPTÉ (§7/§9) : une proposition reste PROPOSED tant que F88 ne l'a pas
 *    explicitement acceptée. F88 n'accepte JAMAIS automatiquement : il exige une DÉCISION
 *    explicite de l'appelant (`decision === 'ACCEPT'`). Une proposition valide est seulement
 *    ADMISSIBLE à l'acceptation — jamais acceptée d'office (§9 distingue PROPOSAL VALIDITY de
 *    ACCEPTANCE DECISION).
 *  - LE CONTENU DE L'OBJECTIF EST FOURNI À L'ACCEPTATION (§6/§11, limitation documentée) :
 *    une `ContinuationProposal` ne porte qu'un `proposedSubject` (libellé), PAS les champs
 *    structurés d'un objectif gouverné (taskType/slots/scopeIsExhaustive). On NE FORCE PAS
 *    artificiellement le type F87 dans F76 : l'appelant qui ACCEPTE fournit le brouillon
 *    d'objectif STRUCTURÉ explicite. Sans lui, REJECTED fail-closed (le texte libre ne devient
 *    jamais un objectif — doctrine F75).
 *  - INTÉGRITÉ DE LA SOURCE (§14) : avant toute acceptation, F88 RE-VÉRIFIE l'outcome source
 *    via la frontière F86 `consumeVerifiedExecutionOutcome` (qui réutilise findRun +
 *    validateExecutionOutcome). Un outcome falsifié / étranger / absent ⇒ REJECTED. Un hash
 *    d'outcome incohérent avec la proposition ⇒ REJECTED.
 *  - PLANCHER SÉMANTIQUE (§15/§20) : une continuation issue de NOT_VERIFIED ne peut PAS devenir
 *    un objectif accepté (REJECTED) ; le niveau de preuve n'est JAMAIS élevé.
 *  - ZÉRO autonomie / ZÉRO boucle (§19) : F88 s'ARRÊTE à l'objectif accepté. Il ne reconnecte
 *    JAMAIS automatiquement cet objectif à F78→F84. Aucun appel au planner, à runAgent, à une
 *    autorisation, à un outil, à un LLM. Aucune récursion, retry, replan, self-heal.
 *  - SOURCE DE VÉRITÉ (§21) : après acceptation, l'`CognitiveObjective` F74 est la représentation
 *    canonique selon l'autorité objective EXISTANTE ; le résultat F88 est un DTO de service LOCAL,
 *    DÉRIVÉ, NON persisté, marqué notASourceOfTruth. F87/F88 ne deviennent JAMAIS une seconde
 *    source de vérité.
 *  - PERSISTENCE (§20/§24) : F76 n'offre AUCUNE persistance d'objectif (F74/F75/F76 sont purs).
 *    F88 n'en crée PAS : NEW_TABLES/STORES/MIGRATIONS=0. L'identité de l'objectif accepté est
 *    addressée par contenu (hashContent F74) donc reproductible/revérifiable de façon
 *    déterministe depuis l'outcome F85 durable + la proposition + le brouillon explicite.
 *  - HASH (§12) : aucune nouvelle autorité de hash. F88 n'appelle PAS createHash/hashContent ;
 *    l'identité provient de l'autorité objective F74 (via F76) et de l'outcome F85 (via F86).
 *  - TENANT (§13) : le tenant ne vient QUE du principal authentifié ; proposition d'un autre
 *    tenant, outcome étranger, principal absent ⇒ REJECTED / AUTH_REQUIRED fail-closed.
 *
 * NOUVELLE SURFACE AUTORITAIRE : aucune (NEW_CONTRACTS/NEW_TABLES/NEW_STORES/NEW_MIGRATIONS/
 * NEW_AUTHORITIES/NEW_PROOF/HASH/GOVERNOR/PLANNER/LLM_PATHS/EXECUTION_DOORS/AGENT_RUNTIMES/
 * AGENT_RUNS/TOOL_EXECUTORS/AUTONOMOUS_LOOPS/BUSINESS_CAPABILITIES = 0).
 */

import {
  proposeCognitiveObjective,
  acceptObjectiveProposal,
  validateCognitiveObjective,
  validateCognitiveObjectiveAcquisition,
} from "@kelyos/contracts";
import type {
  CognitiveObjective,
  CognitiveObjectiveAcquisition,
  CognitiveObjectiveSlot,
} from "@kelyos/contracts";

import { consumeVerifiedExecutionOutcome } from "./outcome-consumption.js";
import type { OutcomeConsumptionDeps } from "./outcome-consumption.js";
import type { ContinuationProposal } from "./continuation-proposal.js";
import type { Principal } from "./principal.js";

/** Le vocabulaire de DÉCISION explicite exigé par F88 (§7/§9) : ACCEPT ou REJECT. */
export const CONTINUATION_ACCEPTANCE_DECISIONS = ["ACCEPT", "REJECT"] as const;
export type ContinuationAcceptanceDecision = (typeof CONTINUATION_ACCEPTANCE_DECISIONS)[number];

/** Le dénouement observable de la frontière (§7) : ACCEPTED ou REJECTED. */
export const CONTINUATION_ACCEPTANCE_OUTCOMES = ["ACCEPTED", "REJECTED"] as const;
export type ContinuationAcceptanceOutcome = (typeof CONTINUATION_ACCEPTANCE_OUTCOMES)[number];

/** Brouillon d'objectif STRUCTURÉ fourni par l'appelant au moment de l'ACCEPTATION (§6/§11).
 *  Le `tenantId` n'est PAS fourni ici : il vient UNIQUEMENT du principal authentifié (§13). */
export interface ContinuationObjectiveDraft {
  taskType: string;
  subject: string;
  slots: readonly CognitiveObjectiveSlot[];
  scopeIsExhaustive: boolean;
}

/** Paramètres de la frontière F88 (§8 : principal = seule source du tenant ; decision =
 *  acceptation EXPLICITE, jamais implicite). */
export interface ContinuationAcceptanceParams {
  /** La `ContinuationProposal` produite par F87 (null ⇒ REJECTED PROPOSAL_MISSING). */
  proposal: ContinuationProposal | null;
  /** Principal authentifié ; null/incorrect ⇒ AUTH_REQUIRED (fail-closed). */
  principal: Principal | null;
  /** Trace de la frontière (traçabilité ; non autoritative, jamais hashée). */
  traceId: string;
  /** DÉCISION explicite de l'appelant (§9). Toute valeur autre que "ACCEPT" ⇒ REJECTED. */
  decision: ContinuationAcceptanceDecision;
  /** Brouillon d'objectif STRUCTURÉ, requis uniquement pour ACCEPTER (§6/§11). */
  objectiveDraft?: ContinuationObjectiveDraft | null;
}

/** Marqueurs de subordination du résultat F88 (le DTO n'est PAS une source de vérité ;
 *  l'autorité canonique reste F76 → objectif F74). */
export interface ContinuationAcceptanceProvenance {
  readonly derivedFrom: "F87 ContinuationProposal via F76 acceptance authority";
  readonly reusedAcceptanceAuthority: "F76 proposeCognitiveObjective + acceptObjectiveProposal";
  readonly noLlmUsed: true;
  readonly noPlannerUsed: true;
  readonly noNewAgentRun: true;
  readonly noNewAuthorization: true;
  readonly noNewObjectiveAuthority: true;
  readonly noExecution: true;
  readonly noAutomaticLoop: true;
  readonly f76Canonical: true;
  readonly notASourceOfTruth: true;
}

/** Résultat de la frontière F88 : une DÉCISION explicite + l'objectif canonique UNIQUEMENT si
 *  ACCEPTED + preuves d'inertie. DTO de service LOCAL (§21), jamais une source de vérité. */
export interface ContinuationAcceptanceResult {
  ok: boolean;
  /** La proposition était-elle ADMISSIBLE à l'acceptation (§8/§9 : valide, intègre, PROPOSED) ? */
  admissible: boolean;
  /** Dénouement explicite (§7). */
  decision: ContinuationAcceptanceOutcome;
  /** true UNIQUEMENT quand decision === "ACCEPTED" et qu'un objectif canonique a été produit. */
  accepted: boolean;
  /** L'objectif canonique F74 (null sauf ACCEPTED). */
  objective: CognitiveObjective | null;
  objectiveId: string | null;
  /** L'enregistrement d'acceptation F76 (traçabilité ; null sauf ACCEPTED). */
  acquisition: CognitiveObjectiveAcquisition | null;
  /** Identité de la proposition source (traçabilité ; null si absente). */
  proposalId: string | null;
  /** Étiquette déterministe justifiant le dénouement. */
  reason: string;
  provenance: ContinuationAcceptanceProvenance;
  // ── preuves d'inertie (§16/§17/§18) : structurellement à 0 ────────────────
  executionCalls: 0;
  plannerCalls: 0;
  llmCalls: 0;
  agentRuns: 0;
  toolExecutions: 0;
  outcomeDelta: 0;
  errors: string[];
}

const PROVENANCE: ContinuationAcceptanceProvenance = {
  derivedFrom: "F87 ContinuationProposal via F76 acceptance authority",
  reusedAcceptanceAuthority: "F76 proposeCognitiveObjective + acceptObjectiveProposal",
  noLlmUsed: true,
  noPlannerUsed: true,
  noNewAgentRun: true,
  noNewAuthorization: true,
  noNewObjectiveAuthority: true,
  noExecution: true,
  noAutomaticLoop: true,
  f76Canonical: true,
  notASourceOfTruth: true,
};

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** Réponse REJECTED fail-closed : aucun objectif, zéro effet, compteur d'inertie à 0. */
function reject(
  admissible: boolean,
  reason: string,
  errors: readonly string[],
  proposalId: string | null,
): ContinuationAcceptanceResult {
  return {
    ok: true,
    admissible,
    decision: "REJECTED",
    accepted: false,
    objective: null,
    objectiveId: null,
    acquisition: null,
    proposalId,
    reason,
    provenance: PROVENANCE,
    executionCalls: 0,
    plannerCalls: 0,
    llmCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    errors: [...errors],
  };
}

/** Validation STRUCTURALE fail-closed d'une `ContinuationProposal` F87 (§8.5) : la proposition
 *  doit être une vraie projection F87, en état PROPOSED, explicitement non acceptée / non
 *  exécutable / non autorisante, et dérivée (notASourceOfTruth). N'ÉLÈVE jamais le niveau de
 *  preuve : le `sourceState`/`proofLevel` sont relus tels quels. */
function validateProposalShape(p: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    return { ok: false, errors: ["PROPOSAL_INVALID: a continuation proposal object is required"] };
  }
  const x = p as ContinuationProposal;
  if (x.representation !== "CONTINUATION_PROPOSAL") errors.push("PROPOSAL_INVALID: not a CONTINUATION_PROPOSAL");
  if (x.version !== "f87.1") errors.push("PROPOSAL_INVALID: unknown continuation proposal version");
  if (!isNonEmpty(x.proposalId)) errors.push("PROPOSAL_INVALID: proposalId is required");
  if (!isNonEmpty(x.tenantId)) errors.push("PROPOSAL_INVALID: tenantId is required");
  if (!isNonEmpty(x.sourceOutcomeId)) errors.push("PROPOSAL_INVALID: sourceOutcomeId is required");
  if (x.proposalState !== "PROPOSED") errors.push("PROPOSAL_INVALID: a proposal must be PROPOSED (§8.8)");
  if (x.accepted !== false) errors.push("PROPOSAL_INVALID: a proposal must not be accepted (§8.8)");
  if (x.executable !== false) errors.push("PROPOSAL_INVALID: a proposal must not be executable");
  if (x.authorizing !== false) errors.push("PROPOSAL_INVALID: a proposal must not be authorizing");
  if (!isNonEmpty(x.integrity?.sourceOutcomeHash)) errors.push("PROPOSAL_INVALID: sourceOutcomeHash is required");
  if (x.provenance?.notAccepted !== true) errors.push("PROPOSAL_INVALID: provenance.notAccepted must be true");
  if (x.provenance?.notASourceOfTruth !== true) errors.push("PROPOSAL_INVALID: provenance.notASourceOfTruth must be true");
  return { ok: errors.length === 0, errors };
}

/**
 * FRONTIÈRE F88 — Continuation Proposal → Acceptance (thin F76 compositor, INERTE).
 *
 * Ordre fail-closed (§8) : décision explicite → auth/tenant → forme de la proposition →
 * appartenance tenant → ré-intégrité source (via F86) → cohérence hash source → source
 * VERIFIED_SUCCESS (§15) → intention présente → brouillon d'objectif structuré requis →
 * F76 `proposeCognitiveObjective` + `acceptObjectiveProposal` → objectif canonique F74 validé.
 *
 * ZÉRO exécution / planner / LLM / AgentRun / autorisation / outil / boucle / persistance.
 * La chaîne s'ARRÊTE à l'objectif accepté (§19) : AUCUNE reconnexion automatique à F78→F84.
 */
export async function acceptContinuationProposal(
  deps: OutcomeConsumptionDeps,
  params: ContinuationAcceptanceParams,
): Promise<ContinuationAcceptanceResult> {
  const proposalId = params.proposal?.proposalId ?? null;

  // §9 — AUCUNE acceptation implicite : la décision explicite de l'appelant est requise.
  // Une décision absente / "REJECT" laisse la proposition PROPOSED et ne produit rien.
  if (params.decision !== "ACCEPT") {
    return reject(false, "NO_EXPLICIT_ACCEPTANCE", ["NO_EXPLICIT_ACCEPTANCE"], proposalId);
  }

  // §8.2/§13 — principal authentifié : seule source du tenant.
  const principal = params.principal;
  if (!principal || !isNonEmpty(principal.tenantId) || !isNonEmpty(principal.actorId)) {
    return reject(false, "AUTH_REQUIRED", ["AUTH_REQUIRED"], proposalId);
  }
  const tenantId = principal.tenantId;

  // §8.1/§8.5 — la proposition existe et passe sa validation de forme F87.
  if (!params.proposal) {
    return reject(false, "PROPOSAL_MISSING", ["PROPOSAL_MISSING"], null);
  }
  const shape = validateProposalShape(params.proposal);
  if (!shape.ok) {
    return reject(false, "PROPOSAL_INVALID", shape.errors, proposalId);
  }
  const proposal = params.proposal;

  // §8.4/§13 — la proposition appartient au tenant du principal authentifié.
  if (proposal.tenantId !== tenantId) {
    return reject(true, "TENANT_MISMATCH", [`TENANT_MISMATCH: proposal tenant "${proposal.tenantId}" differs from the principal tenant "${tenantId}"`], proposalId);
  }

  // §8.6/§14 — RÉ-VÉRIFICATION de l'intégrité + de l'appartenance de l'outcome SOURCE via F86
  // (réutilise findRun + validateExecutionOutcome : aucune seconde autorité de validation/hash).
  const consumed = await consumeVerifiedExecutionOutcome(deps, {
    outcomeId: proposal.sourceOutcomeId,
    principal,
    traceId: params.traceId,
  });
  if (!consumed.admitted || !consumed.projection) {
    return reject(true, "SOURCE_INTEGRITY_FAILED", consumed.errors.length ? consumed.errors : ["SOURCE_INTEGRITY_FAILED"], proposalId);
  }
  const projection = consumed.projection;

  // §8.7 — la proposition reste cohérente avec sa source (hash d'outcome identique ; pas de
  // substitution entre l'émission F87 et l'acceptation F88).
  if (projection.integrity.outcomeHash !== proposal.integrity.sourceOutcomeHash) {
    return reject(true, "SOURCE_HASH_MISMATCH", ["SOURCE_HASH_MISMATCH: the proposal source outcome hash no longer matches the durable outcome"], proposalId);
  }

  // §15/§20 — plancher sémantique : une continuation n'est acceptable que depuis VERIFIED_SUCCESS.
  // NOT_VERIFIED ne peut JAMAIS devenir un objectif accepté ; le niveau de preuve n'est jamais élevé.
  if (projection.state !== "VERIFIED_SUCCESS" || projection.verified !== true || proposal.proofLevel !== "VERIFIED") {
    return reject(true, "SOURCE_NOT_VERIFIED_SUCCESS", ["SOURCE_NOT_VERIFIED_SUCCESS: a NOT_VERIFIED continuation is never upgraded to an accepted objective (§15)"], proposalId);
  }

  // §8.9 — l'intention de continuation doit réellement exister (la proposition en porte la trace).
  if (!isNonEmpty(proposal.proposedSubject)) {
    return reject(true, "NO_CONTINUATION_INTENT", ["NO_CONTINUATION_INTENT: the proposal carries no continuation intent"], proposalId);
  }

  // §6/§11 — limitation documentée : la proposition ne contient PAS un objectif gouverné complet.
  // L'appelant qui ACCEPTE fournit le brouillon STRUCTURÉ explicite ; le texte libre ne devient
  // jamais un objectif (doctrine F75). Sans brouillon, REJECTED fail-closed (on ne FORCE pas F87 dans F76).
  const draft = params.objectiveDraft;
  if (!draft || typeof draft !== "object") {
    return reject(true, "OBJECTIVE_DRAFT_REQUIRED", ["OBJECTIVE_DRAFT_REQUIRED: accepting a continuation requires an explicit structured objective draft"], proposalId);
  }

  // Provenance reutilisant le champ F76 EXISTANT (§11) : source=CONTINUATION, sourceRef=proposalId
  // (traçable vers l'outcome F85). Aucun nouveau système de provenance, aucun nouveau champ.
  const objectiveCore = {
    tenantId,
    taskType: String(draft.taskType ?? "").trim(),
    subject: String(draft.subject ?? "").trim(),
    slots: draft.slots ?? [],
    scopeIsExhaustive: draft.scopeIsExhaustive === true,
  };
  const provenance = {
    actorId: principal.actorId,
    tenantId,
    contextTraceId: params.traceId,
    source: "CONTINUATION",
    sourceRef: proposal.proposalId,
    conversationId: null,
    turnId: null,
  };

  // §5/§6/§10/§12 — ADAPTATION vers une `CognitiveObjectiveProposal` F76-compatible puis
  // ACCEPTATION par l'AUTORITÉ CANONIQUE F76 (`acceptObjectiveProposal`), qui réutilise la
  // normalisation + validation + hash + identité F74. Aucune seconde autorité n'est créée.
  const wrapped = proposeCognitiveObjective(objectiveCore, provenance);
  if (!wrapped.ok || !wrapped.proposal) {
    return reject(true, "PROPOSAL_WRAP_FAILED", wrapped.errors.length ? wrapped.errors : ["PROPOSAL_WRAP_FAILED"], proposalId);
  }
  const acquisition = acceptObjectiveProposal(wrapped.proposal, tenantId);

  const validateAcq = validateCognitiveObjectiveAcquisition(acquisition, tenantId);
  if (!validateAcq.ok) {
    return reject(true, "ACCEPTANCE_VALIDATION_FAILED", validateAcq.errors, proposalId);
  }

  if (acquisition.status !== "ACCEPTED" || !acquisition.objective || !acquisition.objectiveId) {
    // F76 refuse l'acceptation (draft invalide, ambiguïté, incohérence) → REJECTED fail-closed.
    return reject(true, `F76_${acquisition.status}`, acquisition.reasons.length ? acquisition.reasons : ["F76_REFUSED"], proposalId);
  }

  // §8.11 — l'objectif résultant respecte les invariants F74 (revérification défensive).
  const objV = validateCognitiveObjective(acquisition.objective, tenantId);
  if (!objV.ok) {
    return reject(true, "OBJECTIVE_F74_INVALID", objV.errors, proposalId);
  }

  // ACCEPTED : l'`CognitiveObjective` canonique F74 est produit par l'autorité F76 EXISTANTE.
  // STOP (§19) : rien ne reconnecte cet objectif à F78→F84. Aucun effet d'exécution/planner/LLM.
  return {
    ok: true,
    admissible: true,
    decision: "ACCEPTED",
    accepted: true,
    objective: acquisition.objective,
    objectiveId: acquisition.objectiveId,
    acquisition,
    proposalId,
    reason: "EXPLICIT_ACCEPTANCE_VIA_F76",
    provenance: PROVENANCE,
    executionCalls: 0,
    plannerCalls: 0,
    llmCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    errors: [],
  };
}

/**
 * FOUNDATION-89 — ACCEPTED OBJECTIVE → REASONING RE-ENTRY BOUNDARY (services/api, P1).
 *
 * MISSION (§2) : Établir la plus petite frontière permettant à un `CognitiveObjective`
 * ACCEPTÉ provenant de F88 de ré-entrer proprement dans le pipeline de raisonnement
 * EXISTANT via F78, SANS lancer le planner, le LLM, l'autorisation ou l'exécution.
 *
 *   F88 ACCEPTED CognitiveObjective → F89 RE-ENTRY BOUNDARY → existing F78
 *     ReasoningRequest → STOP.
 *
 * DOCTRINE — cette frontière est une frontière de RÉENTRÉE UNIQUEMENT (§7) :
 *  - RÉUTILISE F78 (§5/§6) : `toReasoningRequest` est DÉJÀ générique — il accepte TOUT
 *    `CognitiveObjective` accepté post-F76 (objectiveId porteur, aucune marque
 *    proposal/draft/candidate), le valide via F74, lie le tenant, préserve la provenance,
 *    et projette un `ReasoningRequest` inerté. F89 est donc un MINCE COMPOSITEUR de F78.
 *    `EXISTING_REASONING_REENTRY_AUTHORITY = YES` ; `NEW_CONTRACT = 0` ; `NEW_AUTHORITY = 0`.
 *    Interdits respectés : aucun `ContinuationReasoningRequest` / `ReentryObjective` /
 *    `ContinuationReasoningAuthority` / `ObjectiveReentryStore` créé.
 *  - RÉENTRÉE ≠ PLANIFICATION (§7) : F89 ne produit QUE le `ReasoningRequest`. Il ne produit
 *    JAMAIS ReasoningInput (F79) / PlanProposal / AcceptedCognitivePlan (F81) /
 *    ExecutionCandidate (F82) / ExecutionAuthorization (F83) / ExecutionProof / ExecutionOutcome
 *    (F85). Il n'appelle JAMAIS F79/F80/le planner.
 *  - ZÉRO-LLM (§8) / ZÉRO-PLANNER (§9) / ZÉRO-EXÉCUTION (§10) : aucun gateway, Ollama, model
 *    call, `proposeCognitivePlan`/`planFromReasoningInput`/`runCognitiveAgent`, `runAgent`,
 *    `runOrchestration`, ToolExecutor, AgentRun. Compteurs structurellement à 0.
 *  - PAS DE BOUCLE (§11, invariant critique) : même si F89 relie F88 → F78, il s'ARRÊTE
 *    immédiatement après la création/validation du `ReasoningRequest`. Il ne poursuit JAMAIS
 *    F78→F79→F80→…→F84→F85→F87→F88→F89. Aucune récursion, retry, replan, self-heal. Il ne
 *    rappelle JAMAIS F87/F88.
 *  - INTÉGRITÉ DE L'OBJECTIF (§12) : l'objectif accepté est validé par l'autorité EXISTANTE
 *    (F78 réutilise `validateCognitiveObjective`). Un objectif falsifié / hors-tenant /
 *    non-accepté ⇒ REJECTED fail-closed. F89 ne reconstruit JAMAIS une identité objective
 *    propre (réutilise le hash/identité F74 portés par F78).
 *  - TENANT (§13) : le tenant ne vient QUE du principal authentifié ; principal absent ⇒
 *    AUTH_REQUIRED ; autre tenant ⇒ refus via F78 (`OBJECTIVE_TENANT_MISMATCH`).
 *  - PROVENANCE (§14) : la provenance de continuation produite par F88 (acquisition F76 :
 *    source PROPOSAL + sourceRef = proposalId) est TRANSMISE À F78 et conservée sur le
 *    `ReasoningRequest`. Elle n'est JAMAIS détruite silencieusement. Aucun 2ᵉ système.
 *  - HASH / IDENTITÉ (§15) : aucune nouvelle autorité de hash. F89 n'appelle PAS
 *    createHash/hashContent ; l'`objectiveHash` (F74) et le `requestHash` (F78) proviennent
 *    des autorités EXISTANTES via `toReasoningRequest`.
 *  - PERSISTENCE (§17) : F89 ne crée AUCUNE persistance (NEW_TABLES/STORES/MIGRATIONS = 0).
 *    Le `ReasoningRequest` est déterministe et reconstructible depuis l'objectif accepté +
 *    le principal (identité liée au contenu, aucune horloge, aucun aléa).
 *  - SOURCE DE VÉRITÉ : l'`ReasoningRequest` F78 reste la représentation canonique produite
 *    par l'autorité F78 EXISTANTE ; le résultat F89 est un DTO de service LOCAL, DÉRIVÉ,
 *    marqué notASourceOfTruth / f78Canonical. F89 n'est JAMAIS une seconde source de vérité.
 *
 * NOUVELLE SURFACE AUTORITAIRE : aucune (NEW_CONTRACTS/NEW_TABLES/NEW_STORES/NEW_MIGRATIONS/
 * NEW_AUTHORITIES/NEW_PROOF/HASH/GOVERNOR/PLANNER/LLM_PATHS/EXECUTION_DOORS/AGENT_RUNTIMES/
 * AGENT_RUNS/TOOL_EXECUTORS/AUTONOMOUS_LOOPS/BUSINESS_CAPABILITIES = 0).
 */

import { toReasoningRequest } from "@kelyos/contracts";
import type {
  CognitiveObjective,
  CognitiveObjectiveProvenance,
  ContextReadinessState,
  ReasoningRequest,
} from "@kelyos/contracts";

import type { Principal } from "./principal.js";

/** Dénouement observable de la frontière (§7) : REENTERED (ReasoningRequest produit) ou REJECTED. */
export const REASONING_REENTRY_OUTCOMES = ["REENTERED", "REJECTED"] as const;
export type ReasoningReentryOutcome = (typeof REASONING_REENTRY_OUTCOMES)[number];

/** Paramètres de la frontière F89 (§13 : principal = seule source du tenant). */
export interface ReasoningReentryParams {
  /** L'`CognitiveObjective` ACCEPTÉ produit par F88 (null ⇒ REJECTED OBJECTIVE_ABSENT). */
  objective: CognitiveObjective | null;
  /** Principal authentifié ; null/incorrect ⇒ AUTH_REQUIRED (fail-closed). Le tenant n'est
   *  JAMAIS lu depuis l'objectif : il provient du principal, et F78 confronte les deux. */
  principal: Principal | null;
  /** Trace de la frontière (traçabilité ; non autoritative, jamais hashée). */
  traceId: string;
  /** Provenance de continuation préservée (§14) — typiquement `f88.acquisition.provenance`.
   *  null ⇒ le ReasoningRequest porte une provenance nulle (pas d'invention de provenance). */
  provenance?: CognitiveObjectiveProvenance | null;
  /** État de readiness F73 TRANSMIS À F78 sans réinterprétation (§12 pas-à-pas) ; null par
   *  défaut. F89 ne FABRIQUE JAMAIS un readiness (aucune assemblage de contexte = pas de F79). */
  readiness?: ContextReadinessState | null;
}

/** Marqueurs de subordination du résultat F89 (le DTO n'est PAS une source de vérité ;
 *  l'autorité canonique du ReasoningRequest reste F78). */
export interface ReasoningReentryProvenance {
  readonly derivedFrom: "F88 ACCEPTED CognitiveObjective via the existing F78 toReasoningRequest";
  readonly reusedReasoningAuthority: "F78 toReasoningRequest (existing, generic over any accepted objective)";
  readonly reentryNotPlanning: true;
  readonly noLlmUsed: true;
  readonly noPlannerUsed: true;
  readonly noNewAgentRun: true;
  readonly noNewAuthorization: true;
  readonly noExecution: true;
  readonly noAutomaticLoop: true;
  readonly neverCallsF79F80: true;
  readonly f78Canonical: true;
  readonly notASourceOfTruth: true;
}

/** Résultat de la frontière F89 : le `ReasoningRequest` UNIQUEMENT si REENTERED + preuves
 *  d'inertie. DTO de service LOCAL (§14 source de truth), jamais une source de vérité. */
export interface ReasoningReentryResult {
  ok: boolean;
  /** L'objectif accepté était-il ADMISSIBLE à la réentrée (accepté, intègre, même tenant) ? */
  admissible: boolean;
  /** Dénouement explicite (§7). */
  outcome: ReasoningReentryOutcome;
  /** true UNIQUEMENT quand un `ReasoningRequest` a réellement été produit. */
  reentered: boolean;
  /** Le `ReasoningRequest` canonique F78 (null sauf REENTERED). */
  request: ReasoningRequest | null;
  requestId: string | null;
  objectiveId: string | null;
  /** empreinte de l'objectif, produite par F74 via F78 (jamais re-hashée par F89). */
  objectiveHash: string | null;
  tenantId: string | null;
  /** Étiquette déterministe justifiant le dénouement (premier code d'erreur F78 le cas échéant). */
  reason: string;
  provenance: ReasoningReentryProvenance;
  // ── preuves d'inertie (§8/§9/§10/§11) : structurellement à 0 / false ──────
  llmCalls: 0;
  plannerCalls: 0;
  executionCalls: 0;
  agentRuns: 0;
  toolExecutions: 0;
  outcomeDelta: 0;
  /** F89 ne produit JAMAIS d'étape aval (RÉENTRÉE ≠ PLANIFICATION §7). */
  reasoningInputCreated: false;
  planProposalCreated: false;
  executionCandidateCreated: false;
  executionAuthorizationCreated: false;
  errors: string[];
}

const PROVENANCE: ReasoningReentryProvenance = {
  derivedFrom: "F88 ACCEPTED CognitiveObjective via the existing F78 toReasoningRequest",
  reusedReasoningAuthority: "F78 toReasoningRequest (existing, generic over any accepted objective)",
  reentryNotPlanning: true,
  noLlmUsed: true,
  noPlannerUsed: true,
  noNewAgentRun: true,
  noNewAuthorization: true,
  noExecution: true,
  noAutomaticLoop: true,
  neverCallsF79F80: true,
  f78Canonical: true,
  notASourceOfTruth: true,
};

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** Étiquette coarse du dénouement : premier code d'erreur (avant « : »), sinon générique. */
function reasonCodeOf(errors: readonly string[]): string {
  const first = errors[0] ?? "";
  const code = first.split(":")[0].trim();
  return code.length ? code : "REENTRY_REJECTED";
}

/** Réponse REJECTED fail-closed : aucun ReasoningRequest, zéro effet, inertie à 0. */
function reject(admissible: boolean, reason: string, errors: readonly string[]): ReasoningReentryResult {
  return {
    ok: true,
    admissible,
    outcome: "REJECTED",
    reentered: false,
    request: null,
    requestId: null,
    objectiveId: null,
    objectiveHash: null,
    tenantId: null,
    reason,
    provenance: PROVENANCE,
    llmCalls: 0,
    plannerCalls: 0,
    executionCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    reasoningInputCreated: false,
    planProposalCreated: false,
    executionCandidateCreated: false,
    executionAuthorizationCreated: false,
    errors: [...errors],
  };
}

/**
 * FRONTIÈRE F89 — Accepted CognitiveObjective → ReasoningRequest (thin F78 compositor, INERTE).
 *
 * Ordre fail-closed (§12/§13) : principal authentifié (AUTH_REQUIRED) → objectif présent
 * (OBJECTIVE_ABSENT) → RÉENTRÉE via l'autorité EXISTANTE F78 `toReasoningRequest` (qui valide
 * l'acceptation §4, l'intégrité F74, le lien tenant, préserve provenance/readiness et produit
 * l'identité par le hash UNIQUE hashContent). Tout refus F78 ⇒ REJECTED, jamais un request fabriqué.
 *
 * ZÉRO LLM / planner / exécution / AgentRun / outil / boucle / persistance. La chaîne s'ARRÊTE
 * au ReasoningRequest (§11) : AUCUN appel vers F79/F80/planner, AUCUN rappel de F87/F88.
 */
export function reenterAcceptedObjectiveForReasoning(
  params: ReasoningReentryParams,
): ReasoningReentryResult {
  // §13 — principal authentifié : seule source du tenant.
  const principal = params.principal;
  if (!principal || !isNonEmpty(principal.tenantId) || !isNonEmpty(principal.actorId)) {
    return reject(false, "AUTH_REQUIRED", ["AUTH_REQUIRED: an authenticated principal is required"]);
  }
  const tenantId = principal.tenantId;

  // §12 — l'objectif accepté doit exister (sinon rien à ré-entrer ; fail-closed).
  if (!params.objective || typeof params.objective !== "object") {
    return reject(false, "OBJECTIVE_ABSENT", ["OBJECTIVE_ABSENT: an accepted CognitiveObjective is required"]);
  }

  // §5/§6/§12/§14/§15 — RÉENTRÉE par l'AUTORITÉ CANONIQUE F78 EXISTANTE. `toReasoningRequest`
  // réutilise validateCognitiveObjective (F74) — refusant un objectif non-accepté (§4),
  // falsifié (OBJECTIVE_ID_MISMATCH) ou étranger (OBJECTIVE_TENANT_MISMATCH) — préserve la
  // provenance/readiness VERBATIM et produit l'identité via le hashContent UNIQUE. Aucune
  // seconde autorité de validation/hash/identité n'est introduite ici.
  const res = toReasoningRequest(params.objective, {
    tenantId,
    readiness: params.readiness ?? null,
    provenance: params.provenance ?? null,
  });

  if (!res.request) {
    // F78 refuse la réentrée (invalide / falsifié / hors-tenant / non-accepté) ⇒ REJECTED fail-closed.
    const errors = res.errors.length ? res.errors : ["REENTRY_REJECTED"];
    return reject(false, reasonCodeOf(errors), errors);
  }

  const request = res.request;
  // REENTERED : le `ReasoningRequest` canonique F78 est produit par l'autorité EXISTANTE.
  // STOP (§11) : rien ne poursuit F78→F79→F80→…; aucun rappel de F87/F88 ; aucun effet LLM/planner/exécution.
  return {
    ok: true,
    admissible: true,
    outcome: "REENTERED",
    reentered: true,
    request,
    requestId: request.requestId,
    objectiveId: request.objectiveId,
    objectiveHash: request.objectiveHash,
    tenantId: request.tenantId,
    reason: "REENTRY_VIA_F78",
    provenance: PROVENANCE,
    llmCalls: 0,
    plannerCalls: 0,
    executionCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    reasoningInputCreated: false,
    planProposalCreated: false,
    executionCandidateCreated: false,
    executionAuthorizationCreated: false,
    errors: [],
  };
}

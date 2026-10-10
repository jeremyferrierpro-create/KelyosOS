/**
 * FOUNDATION-90 — REASONING REQUEST → REASONING INPUT BOUNDARY (services/api, P1).
 *
 * MISSION (§1/§6) : Établir la plus petite frontière gouvernée permettant à un
 * `ReasoningRequest` valide (produit par la réentrée F89) de devenir un
 * `ReasoningInput` valide, en RÉUTILISANT EXCLUSIVEMENT l'autorité EXISTANTE de F79.
 *
 *   F89 ReasoningRequest → F90 BOUNDARY → existing F79 ReasoningInput → STOP.
 *
 * QUESTION ARCHITECTURALE (§4) — réponse après inspection RÉELLE du code :
 *   `EXISTING_REASONING_INPUT_AUTHORITY = YES`. F79 possède DÉJÀ l'autorité canonique :
 *   - contrat : `buildReasoningInput` (packages/contracts/src/cognitive.ts) — valide
 *     l'intégrité du `ReasoningRequest` (re-dérive requestId/requestHash : preuve de
 *     falsification), le `CognitiveContext` (validateCognitiveContext F56), le readiness
 *     (validateCognitiveContextReadiness F73), l'objectif ACCEPTÉ (validateCognitiveObjective
 *     F74 + gate §4 anti-contournement F76), la fidélité request↔objectif, le lien tenant,
 *     les sous-vues cross-tenant, PUIS applique la GATE READY-only déterministe ;
 *   - validateur aval : `validateReasoningInput` (même contrat) ;
 *   - compositeur de service : `assembleReasoningInput` (services/api/src/reasoning-input.ts)
 *     — adaptateur MINCE et PUR qui DÉRIVE le readiness via l'évaluateur EXISTANT
 *     `evaluateCognitiveContextReadiness` puis délègue à `buildReasoningInput`.
 *
 *   F90 est donc un MINCE COMPOSITEUR de F79 : il délègue INTÉGRALEMENT l'assemblage,
 *   la validation, l'intégrité, le hash, la gate readiness et le lien tenant à l'autorité
 *   F79 EXISTANTE. `NEW_CONTRACT = 0` (le `ReasoningInput` est un contrat F79 EXISTANT) ;
 *   `NEW_AUTHORITY = 0`. Interdits respectés : aucun `ContinuationReasoningInput` /
 *   `ReentryReasoningInput` / `F90ReasoningInput` / `AcceptedReasoningInput` /
 *   `ReasoningInputV2` créé ; aucune seconde autorité de validation/hash/gate.
 *
 * DOCTRINE — cette frontière est une frontière de TRANSFORMATION/VALIDATION UNIQUEMENT :
 *  - ENTRÉE : le `ReasoningRequest` (F89) — projection INERTE à transformer. Le F74
 *    objectif accepté et le F56 `CognitiveContext` sont les autorités EXISTANTES
 *    coréférencées que F79 exige déjà (ce ne sont PAS de nouveaux concepts F90) :
 *    un `ReasoningRequest` seul ne porte pas le contexte, donc F79 consomme
 *    request + objectif + contexte, et F90 les transmet SANS réinterprétation.
 *  - SORTIE : le `ReasoningInput` F79 validé, IMMÉATEMENT suivi de STOP (§2/§14).
 *  - REASONING INPUT ≠ PLAN / ≠ AUTORISATION / ≠ EXÉCUTION / ≠ OUTCOME / ≠ AUTONOMIE
 *    (§26). F90 ne produit JAMAIS PlanProposal / AcceptedCognitivePlan (F81) /
 *    ExecutionCandidate (F82) / ExecutionAuthorization (F83) / ExecutionOutcome (F85).
 *  - ZÉRO-LLM (§7) / ZÉRO-PLANNER (§7) / ZÉRO-EXÉCUTION (§7) : aucun gateway, Ollama,
 *    model call, `proposeCognitivePlan`/`planFromReasoningInput`/`runCognitiveAgent`,
 *    `runAgent`, `runOrchestration`, ToolExecutor, AgentRun. Compteurs structurellement à 0.
 *    F90 ne transforme JAMAIS automatiquement `ReasoningInput` en `PlanProposal` : il
 *    n'appelle PAS `plannerInputFromReasoningInput` (composition planner F79) ni F80.
 *  - PAS DE BOUCLE (§14, invariant critique) : la chaîne s'ARRÊTE au `ReasoningInput`.
 *    F90 ne rappelle JAMAIS F87/F88 ; ne poursuit PAS F79→F80→…→F84→F85→F87→F88→F89→F90.
 *    Aucune récursion, callback automatique, scheduler, retry, continuation implicite.
 *  - INTÉGRITÉ / TENANT / PROVENANCE (§8/§10/§11) : délégués à F79. La provenance portée
 *    par le `ReasoningRequest` (F75/F76/F89) est CONSERVÉE VERBATIM dans
 *    `ReasoningInput.reasoningRequest.provenance` (F79 réutilise le request VERBATIM).
 *    Le tenant ne vient QUE du principal authentifié ; F79 confronte request/context/objectif.
 *  - HASH / IDENTITÉ (§8) : aucune nouvelle autorité de hash. F90 n'appelle PAS
 *    createHash/hashContent/computeReasoningInputHash/deriveReasoningInputId ; l'identité
 *    `inputId`/`reasoningInputHash` provient de F79 (compose les sous-hash EXISTANTS).
 *  - DÉTERMINISME (§12) : F90 est PUR (aucune deps, aucun IO, aucune horloge, aucun aléa).
 *    Même entrée valide ⇒ `ReasoningInput` identique (identité liée au contenu via F79).
 *  - PERSISTENCE (§13) : F90 ne crée AUCUNE persistance (NEW_TABLES/STORES/MIGRATIONS = 0).
 *    Le `ReasoningInput` est déterministe et reconstructible (§17 reconstruction process frais).
 *  - SOURCE DE VÉRITÉ : le `ReasoningInput` F79 reste la représentation canonique produite
 *    par l'autorité F79 EXISTANTE ; le résultat F90 est un DTO de service LOCAL, DÉRIVÉ,
 *    marqué notASourceOfTruth / f79Canonical / reasoningInputNotPlan. F90 n'est JAMAIS une
 *    seconde source de vérité.
 *
 * NOUVELLE SURFACE AUTORITAIRE : aucune (NEW_CONTRACTS/NEW_TABLES/NEW_STORES/NEW_MIGRATIONS/
 * NEW_AUTHORITIES/NEW_PROOF/HASH/GOVERNOR/PLANNER/LLM_PATHS/EXECUTION_DOORS/AGENT_RUNTIMES/
 * AGENT_RUNS/TOOL_EXECUTORS/AUTONOMOUS_LOOPS/BUSINESS_CAPABILITIES = 0).
 */

import type {
  CognitiveContext,
  CognitiveContextReadiness,
  CognitiveObjective,
  ReasoningInput,
  ReasoningInputResult,
  ReasoningInputStatus,
  ReasoningRequest,
} from "@kelyos/contracts";

import { assembleReasoningInput } from "./reasoning-input.js";
import type { Principal } from "./principal.js";

/** Dénouement observable de la frontière : calqué sur le `ReasoningInputStatus` F79
 *  (autorité canonique), sans inventer d'état parallèle (§14 no-implicit-behavior). */
export const REASONING_INPUT_REENTRY_OUTCOMES = [
  "PRODUCED",
  "BLOCKED_CONFLICT",
  "INSUFFICIENT_EVIDENCE",
  "REJECTED",
] as const;
export type ReasoningInputReentryOutcome = (typeof REASONING_INPUT_REENTRY_OUTCOMES)[number];

/** Paramètres de la frontière F90 (§10 : principal = seule source du tenant). */
export interface ReasoningInputReentryParams {
  /** Le `ReasoningRequest` produit par F89 — l'entrée PRIMAIRE à transformer (§6).
   *  null/absent ⇒ REJECTED REQUEST_ABSENT (fail-closed ; jamais un input fabriqué). */
  reasoningRequest: ReasoningRequest | null;
  /** L'`CognitiveObjective` ACCEPTÉ (F74) coréférencé par le request — exigé par F79.
   *  null ⇒ REJECTED OBJECTIVE_ABSENT. F90 ne le reconstruit ni ne le re-hashte. */
  objective: CognitiveObjective | null;
  /** Le `CognitiveContext` validé (F56) — exigé par F79 (le request seul ne porte pas le
   *  contexte). null ⇒ REJECTED CONTEXT_ABSENT. Réutilisé VERBATIM par F79. */
  cognitiveContext: CognitiveContext | null;
  /** Principal authentifié ; null/incorrect ⇒ AUTH_REQUIRED (fail-closed). Le tenant n'est
   *  JAMAIS lu depuis le request/objectif/contexte : il provient du principal, et F79
   *  confronte les trois à cette autorité (§10). */
  principal: Principal | null;
  /** Trace de la frontière (traçabilité ; non autoritative, jamais hashée). */
  traceId: string;
  /** Readiness F73 optionnel, TRANSMIS à F79 sans réinterprétation ; sinon F79 le DÉRIVE
   *  via l'évaluateur EXISTANT `evaluateCognitiveContextReadiness` (aucune gate parallèle). */
  readiness?: CognitiveContextReadiness | null;
}

/** Marqueurs de subordination du résultat F90 (le DTO n'est PAS une source de vérité ;
 *  l'autorité canonique du ReasoningInput reste F79). */
export interface ReasoningInputReentryProvenance {
  readonly derivedFrom: "F89 re-entry ReasoningRequest + F74 accepted objective + F56 CognitiveContext via the existing F79 assembleReasoningInput";
  readonly reusedReasoningInputAuthority: "F79 assembleReasoningInput delegating to the canonical F79 buildReasoningInput authority";
  readonly reasoningInputNotPlan: true;
  readonly reasoningInputNotAuthorization: true;
  readonly reasoningInputNotExecution: true;
  readonly noLlmUsed: true;
  readonly noPlannerUsed: true;
  readonly noNewAgentRun: true;
  readonly noNewAuthorization: true;
  readonly noExecution: true;
  readonly noAutomaticLoop: true;
  readonly neverCallsPlanner: true;
  readonly f79Canonical: true;
  readonly notASourceOfTruth: true;
}

/** Résultat de la frontière F90 : le `ReasoningInput` UNIQUEMENT si ADMITTED + preuves
 *  d'inertie. DTO de service LOCAL (§11 source de truth), jamais une source de vérité. */
export interface ReasoningInputReentryResult {
  ok: boolean;
  /** Le `ReasoningInput` a-t-il RÉELLEMENT été produit (status ADMITTED de F79) ? */
  admitted: boolean;
  /** Dénouement explicite, aligné sur le `ReasoningInputStatus` F79 (§14). */
  outcome: ReasoningInputReentryOutcome;
  /** Le status F79 canonique restitué (ADMITTED | BLOCKED_CONFLICT | INSUFFICIENT_EVIDENCE | REJECTED). */
  status: ReasoningInputStatus;
  /** true UNIQUEMENT quand un `ReasoningInput` a réellement été produit (ADMITTED). */
  reasoningInputCreated: boolean;
  /** Le `ReasoningInput` canonique F79 (null sauf ADMITTED). Réutilisé VERBATIM, non remodelé. */
  input: ReasoningInput | null;
  inputId: string | null;
  reasoningInputHash: string | null;
  /** le requestId du `ReasoningRequest` consommé (traçabilité ; non re-dérivé par F90). */
  requestId: string | null;
  objectiveId: string | null;
  tenantId: string | null;
  /** readiness porté par l'input ADMIS (null sauf ADMITTED) — DATA, jamais une décision (§6 F79). */
  readinessState: CognitiveContextReadiness["state"] | null;
  /** Étiquette déterministe justifiant le dénouement (status F79 ou premier code d'erreur). */
  reason: string;
  provenance: ReasoningInputReentryProvenance;
  // ── preuves d'inertie (§7/§13/§14) : structurellement à 0 / false ──────────
  llmCalls: 0;
  plannerCalls: 0;
  executionCalls: 0;
  agentRuns: 0;
  toolExecutions: 0;
  outcomeDelta: 0;
  /** F90 ne produit JAMAIS d'étape aval (REASONING INPUT ≠ PLAN §2/§26). */
  planProposalCreated: false;
  executionCandidateCreated: false;
  executionAuthorizationCreated: false;
  errors: string[];
}

const PROVENANCE: ReasoningInputReentryProvenance = {
  derivedFrom:
    "F89 re-entry ReasoningRequest + F74 accepted objective + F56 CognitiveContext via the existing F79 assembleReasoningInput",
  reusedReasoningInputAuthority:
    "F79 assembleReasoningInput delegating to the canonical F79 buildReasoningInput authority",
  reasoningInputNotPlan: true,
  reasoningInputNotAuthorization: true,
  reasoningInputNotExecution: true,
  noLlmUsed: true,
  noPlannerUsed: true,
  noNewAgentRun: true,
  noNewAuthorization: true,
  noExecution: true,
  noAutomaticLoop: true,
  neverCallsPlanner: true,
  f79Canonical: true,
  notASourceOfTruth: true,
};

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** Étiquette coarse du dénouement : premier code d'erreur (avant « : »), sinon le status. */
function reasonCodeOf(status: ReasoningInputStatus, errors: readonly string[]): string {
  const first = errors[0] ?? "";
  const code = first.split(":")[0].trim();
  return code.length ? code : status;
}

/** Mapping du `ReasoningInputStatus` F79 canonique vers le dénouement F90 (aucun état parallèle). */
function outcomeOf(status: ReasoningInputStatus): ReasoningInputReentryOutcome {
  if (status === "ADMITTED") return "PRODUCED";
  if (status === "BLOCKED_CONFLICT") return "BLOCKED_CONFLICT";
  if (status === "INSUFFICIENT_EVIDENCE") return "INSUFFICIENT_EVIDENCE";
  return "REJECTED";
}

/** Réponse REJECTED fail-closed (pré-délégation) : aucun ReasoningInput, zéro effet, inertie à 0. */
function reject(status: ReasoningInputStatus, reason: string, errors: readonly string[]): ReasoningInputReentryResult {
  return {
    ok: true,
    admitted: false,
    outcome: "REJECTED",
    status,
    reasoningInputCreated: false,
    input: null,
    inputId: null,
    reasoningInputHash: null,
    requestId: null,
    objectiveId: null,
    tenantId: null,
    readinessState: null,
    reason,
    provenance: PROVENANCE,
    llmCalls: 0,
    plannerCalls: 0,
    executionCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    planProposalCreated: false,
    executionCandidateCreated: false,
    executionAuthorizationCreated: false,
    errors: [...errors],
  };
}

/**
 * FRONTIÈRE F90 — ReasoningRequest → ReasoningInput (thin F79 compositor, INERTE).
 *
 * Ordre fail-closed (§9/§10) AVANT délégation : principal authentifié (AUTH_REQUIRED) →
 * ReasoningRequest présent (REQUEST_ABSENT) → objectif accepté présent (OBJECTIVE_ABSENT) →
 * CognitiveContext présent (CONTEXT_ABSENT). Ces garde-fous de PRÉSENCE ne réimplémentent
 * AUCUNE règle métier : la validation structurelle, l'intégrité (re-dérivation des hash),
 * le lien/cross-tenant, la provenance, la fidélité request↔objectif et la GATE READY-only
 * sont INTÉGRALEMENT délégués à l'autorité F79 EXISTANTE `assembleReasoningInput`
 * (→ `buildReasoningInput`).
 *
 * ZÉRO LLM / planner / exécution / AgentRun / outil / boucle / persistance. La chaîne
 * s'ARRÊTE au ReasoningInput (§14) : AUCUN appel vers F80/planner, AUCUN rappel de F87/F88,
 * AUCUNE transformation automatique ReasoningInput → PlanProposal.
 */
export function materializeReentryReasoningInput(
  params: ReasoningInputReentryParams,
): ReasoningInputReentryResult {
  // §10 — principal authentifié : seule source du tenant.
  const principal = params.principal;
  if (!principal || !isNonEmpty(principal.tenantId) || !isNonEmpty(principal.actorId)) {
    return reject("REJECTED", "AUTH_REQUIRED", ["AUTH_REQUIRED: an authenticated principal is required"]);
  }

  // §9 — le ReasoningRequest (F89) doit exister (sinon rien à transformer ; fail-closed).
  if (!params.reasoningRequest || typeof params.reasoningRequest !== "object") {
    return reject("REJECTED", "REQUEST_ABSENT", ["REQUEST_ABSENT: a ReasoningRequest (F78/F89) is required"]);
  }

  // §8/§9 — l'objectif ACCEPTÉ (F74) et le contexte (F56) doivent être présents : F79 les
  // exige et les valide. F90 ne FABRIQUE ni objectif ni contexte (aucune 2ᵉ autorité).
  if (!params.objective || typeof params.objective !== "object") {
    return reject("REJECTED", "OBJECTIVE_ABSENT", ["OBJECTIVE_ABSENT: the accepted CognitiveObjective (F74) is required"]);
  }
  if (!params.cognitiveContext || typeof params.cognitiveContext !== "object") {
    return reject("REJECTED", "CONTEXT_ABSENT", ["CONTEXT_ABSENT: a CognitiveContext (F56) is required"]);
  }

  // §5/§6/§8/§10/§11/§12 — TRANSFORMATION par l'AUTORITÉ CANONIQUE F79 EXISTANTE.
  // `assembleReasoningInput` réutilise `buildReasoningInput` (validation / intégrité /
  // tenant / cross-tenant / provenance / fidélité request↔objectif / gate READY-only) et
  // DÉRIVE le readiness via `evaluateCognitiveContextReadiness` quand il n'est pas fourni.
  // Aucune seconde autorité de validation/hash/gate n'est introduite ici.
  const res: ReasoningInputResult = assembleReasoningInput({
    reasoningRequest: params.reasoningRequest,
    cognitiveContext: params.cognitiveContext,
    objective: params.objective,
    tenantId: principal.tenantId,
    readiness: params.readiness ?? undefined,
  });

  const outcome = outcomeOf(res.status);

  // STOP (§14) : rien ne poursuit F79→F80→… ; aucun rappel de F87/F88. Le DTO restitue
  // l'output F79 VERBATIM (non remodelé) + les preuves d'inertie structurelles.
  if (res.status === "ADMITTED" && res.input) {
    const input = res.input;
    return {
      ok: true,
      admitted: true,
      outcome,
      status: res.status,
      reasoningInputCreated: true,
      input,
      inputId: input.inputId,
      reasoningInputHash: input.reasoningInputHash,
      requestId: input.reasoningRequest.requestId,
      objectiveId: input.reasoningRequest.objectiveId,
      tenantId: input.tenantId,
      readinessState: input.readiness.state,
      reason: "REASONING_INPUT_ADMITTED_VIA_F79",
      provenance: PROVENANCE,
      llmCalls: 0,
      plannerCalls: 0,
      executionCalls: 0,
      agentRuns: 0,
      toolExecutions: 0,
      outcomeDelta: 0,
      planProposalCreated: false,
      executionCandidateCreated: false,
      executionAuthorizationCreated: false,
      errors: [],
    };
  }

  // BLOCKED_CONFLICT / INSUFFICIENT_EVIDENCE / REJECTED : aucun ReasoningInput admissible,
  // jamais upgradé (§6/§12). Le status F79 est restitué TEL QUEL (pas d'état parallèle).
  const errors = res.errors.length ? res.errors : [`REASONING_INPUT_${res.status}`];
  return {
    ok: true,
    admitted: false,
    outcome,
    status: res.status,
    reasoningInputCreated: false,
    input: null,
    inputId: null,
    reasoningInputHash: null,
    requestId: params.reasoningRequest.requestId ?? null,
    objectiveId: params.reasoningRequest.objectiveId ?? null,
    tenantId: principal.tenantId,
    readinessState: null,
    reason: reasonCodeOf(res.status, errors),
    provenance: PROVENANCE,
    llmCalls: 0,
    plannerCalls: 0,
    executionCalls: 0,
    agentRuns: 0,
    toolExecutions: 0,
    outcomeDelta: 0,
    planProposalCreated: false,
    executionCandidateCreated: false,
    executionAuthorizationCreated: false,
    errors: [...errors],
  };
}

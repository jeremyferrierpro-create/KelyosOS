// @kelyos/contracts/execution-authorization — FOUNDATION-83 EXECUTION AUTHORIZATION BOUNDARY.
//
// A deterministic, ZERO-LLM, ZERO-EXECUTION authorization DECISION over the FOUNDATION-82
// inert `ExecutionCandidate`. It answers the single mission question (§0):
//
//   "Under what conditions may an ExecutionCandidate be considered AUTHORIZED to be
//    submitted to the FUTURE execution runtime?"
//
// It produces a decision ONLY — DENIED / REQUIRES_APPROVAL / AUTHORIZED — and STOPS there.
// It NEVER executes the candidate, NEVER creates the execution runtime, NEVER creates an
// AgentRun, NEVER calls a business tool. Even an AUTHORIZED decision triggers NOTHING.
//
// Doctrine (F83 §2 / §19 / §28) — coded and tested:
//   READY != AUTHORIZED.  AUTHORIZED != EXECUTED.  AUTHORIZATION != EXECUTION.
//   EXECUTION_CANDIDATE != AGENT_RUN.
//   LLM != AUTHORITY.  LLM != AUTHORIZATION.  LLM != GOVERNOR.
//   REQUIRES_APPROVAL != AUTHORIZED != EXECUTE.
//
// NO SECOND AUTHORITY (§16): this module owns NO store, NO executor, NO governor, NO
// ApprovalStore, NO gateway and NO hash/risk authority. It REUSES the ONE risk taxonomy
// (`AGENT_RISK_BANDS`/`riskRank`/`isRiskWithin`/`AgentRiskPolicy`, F58), the ONE candidate
// fingerprint (`computeExecutionCandidateHash`/`deriveExecutionCandidateId`, F82), the ONE
// accepted-plan fingerprint (`computeAcceptedPlanHash`/`deriveAcceptedPlanId`, F81), the ONE
// policy validator (`validateAgentRiskPolicy`, F58), and the ONE hash (`hashContent`, F18).
// The `governPlan` gate is NOT reused because it is private to the agent runtime and
// execution-coupled (AgentProfile + ToolPlane descriptors + a clamped Goal feeding
// `runOrchestration`); reaching it would open the very execution doors F83 forbids (§14).

import { hashContent } from "./context.js";
import type { AgentRiskPolicy } from "./agent.js";
import { AGENT_RISK_BANDS, riskRank, isRiskWithin, validateAgentRiskPolicy } from "./agent.js";
import type { AcceptedCognitivePlan } from "./plan-acceptance.js";
import { computeAcceptedPlanHash, deriveAcceptedPlanId } from "./plan-acceptance.js";
import type { ExecutionCandidate, MaterializedStep } from "./plan-materialization.js";
import { computeExecutionCandidateHash, deriveExecutionCandidateId } from "./plan-materialization.js";

/** The authorization contract version (stamped for forward compatibility). */
export const AUTHORIZATION_VERSION = "f83.1" as const;

/** The three decisions the boundary may reach (§6). NO EXECUTED / COMPLETED / SUCCESS:
 *  authorization never prejudges the future execution outcome. */
export const AUTHORIZATION_DECISIONS = ["DENIED", "REQUIRES_APPROVAL", "AUTHORIZED"] as const;
export type AuthorizationDecisionType = (typeof AUTHORIZATION_DECISIONS)[number];

/** The provenance of the decision — CLOCK-FREE so the identity is deterministic (§17). */
export interface ExecutionAuthorizationProvenance {
  readonly actorId: string;
  readonly decidedBy: "F83.AuthorizationPolicyGate";
  readonly basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy";
}

/**
 * The single, inert authorization DECISION. It links the materialized candidate to a
 * governed decision + the reused risk policy snapshot + the accepted-plan/objective binding,
 * and carries a deterministic fingerprint. It has NO `agentRunId`, NO execution result,
 * NO tool result, NO business mutation, NO `goalId`, NO orchestration `limits`.
 */
export interface ExecutionAuthorization {
  /** content-bound id `execution_authorization_<hashContent(core)>` (deterministic, no clock). */
  authorizationId: string;
  version: string;
  /** the authoritative tenant (from the authenticated principal, never LLM/user input). */
  tenantId: string;
  decision: AuthorizationDecisionType;
  /** machine-readable reason codes (deterministic order); empty for an unconditional AUTHORIZED. */
  reasons: readonly string[];
  /** the materialized candidate this decision is about — bound by its EXISTING fingerprints. */
  candidateId: string;
  candidateHash: string;
  /** the accepted-plan / objective binding carried by the candidate (identity linkage, §9). */
  acceptedPlanId: string;
  acceptedPlanHash: string;
  objectiveId: string | null;
  objectiveHash: string | null;
  /** the reused risk policy snapshot that produced the decision (NOT a new policy engine). */
  riskCeiling: string;
  approvalAboveRisk: string | null;
  provenance: ExecutionAuthorizationProvenance;
  /** a structural marker: this is an authorization DECISION, NOT an execution, NOT a run. */
  representation: "EXECUTION_AUTHORIZATION";
  /** composed from EXISTING fingerprints + the decision fold (no new hash authority). */
  authorizationHash: string;
}

/** Fail-closed authorization outcome.
 *  - `ok === false` + `authorization === null`: a SECURITY / INTEGRITY rejection (tampered
 *    candidate, foreign/forged tenant, a non-candidate input, a broken plan binding, an
 *    invalid policy). The gate REFUSES to decide — never a fabricated authorization (§18).
 *  - `ok === true`: the gate ran and produced a decision (DENIED / REQUIRES_APPROVAL /
 *    AUTHORIZED). `AUTHORIZED` means ONLY "governed to be submittable to a FUTURE runtime",
 *    NEVER "executed". */
export interface ExecutionAuthorizationResult {
  readonly ok: boolean;
  readonly authorization: ExecutionAuthorization | null;
  readonly errors: readonly string[];
}

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** True when the risk band is a known, rankable band (unknown => fail-closed). */
function riskKnown(riskClass: unknown): boolean {
  return typeof riskClass === "string" && (AGENT_RISK_BANDS as readonly string[]).includes(riskClass) && riskRank(riskClass) >= 0;
}

/** The canonical authorization core (excludes the derived id + hash). */
function authorizationCore(a: Omit<ExecutionAuthorization, "authorizationId" | "authorizationHash">): unknown {
  return {
    version: a.version,
    tenantId: a.tenantId,
    decision: a.decision,
    reasons: [...a.reasons],
    candidateId: a.candidateId,
    candidateHash: a.candidateHash,
    acceptedPlanId: a.acceptedPlanId,
    acceptedPlanHash: a.acceptedPlanHash,
    objectiveId: a.objectiveId,
    objectiveHash: a.objectiveHash,
    riskCeiling: a.riskCeiling,
    approvalAboveRisk: a.approvalAboveRisk,
    provenance: { actorId: a.provenance.actorId, decidedBy: a.provenance.decidedBy, basis: a.provenance.basis },
    representation: a.representation,
  };
}

/** The ONE authorization fingerprint (reuses hashContent; never a second authority). */
export function computeExecutionAuthorizationHash(a: Omit<ExecutionAuthorization, "authorizationId" | "authorizationHash">): string {
  return hashContent(authorizationCore(a));
}

/** Deterministic, content-bound authorization id. Pure, time-independent. */
export function deriveExecutionAuthorizationId(a: Omit<ExecutionAuthorization, "authorizationId" | "authorizationHash">): string {
  return `execution_authorization_${computeExecutionAuthorizationHash(a).slice(0, 24)}`;
}

/**
 * THE F83 AUTHORIZATION GATE (§7/§8/§9/§12/§14/§15/§17): decide whether an inert
 * F82 `ExecutionCandidate` may be considered authorized for a FUTURE execution runtime.
 * Deterministic, fail-closed, tenant-safe, ZERO-LLM, ZERO-EXECUTION, in this exact order:
 *   1. an authoritative runtime tenant is required (§8) — never from LLM/user input;
 *   2. the input MUST be an F82 ExecutionCandidate (`representation === "EXECUTION_CANDIDATE"`)
 *      — a raw PlanProposal / accepted plan / forged object is REFUSED (§10, §21.K);
 *   3. candidate integrity — recompute candidateHash + candidateId with the F82 authorities;
 *      a tampered candidate is REFUSED (§18);
 *   4. tenant match (§8/§21.F/Q);
 *   5. policy validity — reuse `validateAgentRiskPolicy` (F58); a malformed ceiling fails closed;
 *   6. accepted-plan BINDING (§9) when the accepted plan is supplied — reuse the F81
 *      authorities; a forged plan/objective identity is REFUSED;
 *   --- the gate now DECIDES (ok=true) — it never executes ---
 *   7. READINESS (§7): a non-READY candidate, or any step not READY, is DENIED.
 *      UNKNOWN / BLOCKED / INSUFFICIENT is NEVER promoted to AUTHORIZED;
 *   8. RISK (§12): a step whose band exceeds the ceiling (or is unknown) is DENIED;
 *   9. APPROVAL (§11/§19): a mutation-bearing step / an approval-above-risk breach is
 *      REQUIRES_APPROVAL (NOT authorized, NOT executed) — the existing approval SIGNAL,
 *      never a second ApprovalStore;
 *  10. otherwise AUTHORIZED — a decision ONLY, with no runtime, no AgentRun, no tool call.
 *
 * It does NOT call `runAgent`/`runOrchestration`, a ToolExecutor/ToolPlane, the
 * GovernanceGate, an ApprovalStore, the ResourceGovernor, a gateway/LLM, nor does it mutate
 * any business domain, touch Git/filesystem, or create an AgentRun. AUTHORIZED != EXECUTED.
 */
export function authorizeExecutionCandidate(
  candidate: unknown,
  opts: {
    expectedTenantId: string;
    actorId: string;
    policy: AgentRiskPolicy;
    acceptedPlan?: AcceptedCognitivePlan | null;
  },
): ExecutionAuthorizationResult {
  const reject = (errors: readonly string[]): ExecutionAuthorizationResult => ({ ok: false, authorization: null, errors });

  // 1. authoritative tenant from the runtime principal, never LLM/user input (§8).
  if (!isNonEmpty(opts.expectedTenantId)) return reject(["TENANT_INVALID: an authoritative runtime tenant is required"]);
  if (!isNonEmpty(opts.actorId)) return reject(["ACTOR_INVALID: an authoritative actor is required"]);

  // 2. the input MUST be an F82 ExecutionCandidate — never a PlanProposal / accepted plan.
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return reject(["CANDIDATE_ABSENT: an ExecutionCandidate object is required"]);
  }
  const c = candidate as ExecutionCandidate;
  if (c.representation !== "EXECUTION_CANDIDATE") {
    return reject(["NOT_AN_EXECUTION_CANDIDATE: only an F82 ExecutionCandidate may be authorized (a proposed/accepted plan is never authorized directly)"]);
  }

  // 3. candidate integrity — reuse the F82 authorities (no second hash authority).
  if (c.candidateHash !== computeExecutionCandidateHash(c)) {
    return reject(["CANDIDATE_HASH_MISMATCH: candidateHash does not reconstruct from the canonical content (tampered)"]);
  }
  if (c.candidateId !== deriveExecutionCandidateId(c)) {
    return reject(["CANDIDATE_ID_MISMATCH: candidateId does not reconstruct from the canonical content (tampered)"]);
  }

  // 4. tenant match (§8).
  if (!isNonEmpty(c.tenantId) || c.tenantId !== opts.expectedTenantId) {
    return reject([`CANDIDATE_TENANT_MISMATCH: candidate tenant "${String(c.tenantId)}" differs from the authoritative tenant`]);
  }

  // 5. policy validity — reuse the F58 risk-policy validator.
  const pv = validateAgentRiskPolicy(opts.policy);
  if (!pv.ok) return reject(pv.errors.map((e) => `POLICY_${e}`));

  // 6. accepted-plan binding (§9) when the accepted plan is supplied.
  const plan = opts.acceptedPlan ?? null;
  if (plan) {
    if (plan.representation !== "ACCEPTED_PLAN") return reject(["BINDING_NOT_AN_ACCEPTED_PLAN: the supplied plan is not an F81 AcceptedCognitivePlan"]);
    if (plan.acceptedPlanHash !== computeAcceptedPlanHash(plan) || plan.acceptedPlanId !== deriveAcceptedPlanId(plan)) {
      return reject(["BINDING_PLAN_INTEGRITY_MISMATCH: the supplied accepted plan does not reconstruct (forged plan identity)"]);
    }
    if (c.acceptedPlanId !== plan.acceptedPlanId || c.acceptedPlanHash !== plan.acceptedPlanHash) {
      return reject(["BINDING_PLAN_MISMATCH: the candidate is not bound to this accepted plan"]);
    }
    if ((c.objectiveId ?? null) !== (plan.objectiveId ?? null) || (c.objectiveHash ?? null) !== (plan.objectiveHash ?? null)) {
      return reject(["BINDING_OBJECTIVE_MISMATCH: the candidate objective binding differs from the accepted plan"]);
    }
  }

  // 7. candidate must have steps to authorize.
  const steps: readonly MaterializedStep[] = Array.isArray(c.steps) ? c.steps : [];
  if (steps.length === 0) return reject(["CANDIDATE_EMPTY: an ExecutionCandidate with no steps cannot be authorized"]);

  // ---- the gate DECIDES (never executes) ----
  const reasons: string[] = [];
  const policy = opts.policy;
  const ceilingRank = riskRank(policy.maxRiskClass);
  let requiresApproval = false;

  // READINESS gate (§7): readiness must be READY and EVERY step materialized READY.
  if (c.readiness !== "READY") {
    reasons.push(`READINESS_NOT_READY:${c.readiness}`); // NOT_READY / PARTIAL => never authorized
  }
  for (const s of steps) {
    if (s.materializationStatus !== "READY") {
      reasons.push(`STEP_NOT_READY:${s.stepId}:${s.materializationStatus}`); // UNKNOWN/NOT_READY never promoted
    }
  }
  const readinessOk = reasons.length === 0;

  // RISK gate (§12): every step band must be known and within the ceiling (fail-closed).
  for (const s of steps) {
    if (!riskKnown(s.riskClass)) {
      reasons.push(`RISK_UNKNOWN:${s.stepId}`); // an unknown band can NEVER satisfy "within ceiling"
    } else if (!isRiskWithin(s.riskClass as string, policy.maxRiskClass) || riskRank(s.riskClass as string) > ceilingRank) {
      reasons.push(`RISK_EXCEEDED:${s.stepId}:${s.riskClass}`);
    }
  }
  const riskOk = !steps.some((s) => !riskKnown(s.riskClass) || !isRiskWithin(s.riskClass as string, policy.maxRiskClass) || riskRank(s.riskClass as string) > ceilingRank);

  // APPROVAL signal (§11/§19): reuse the candidate's existing mutation/approval signal.
  for (const s of steps) {
    const approvalBlocker = c.blockers.some((b) => b.startsWith("MUTATION_AUTHORIZATION_REQUIRED:") && b.endsWith(`:${s.stepId}`));
    const abv = policy.requireApprovalAboveRisk;
    const aboveApprovalLine = abv !== null && abv !== undefined && riskKnown(s.riskClass) && riskRank(s.riskClass as string) > riskRank(abv);
    if (s.mutationPotential === "MUTATION_BEARING" || approvalBlocker || aboveApprovalLine) {
      requiresApproval = true;
      reasons.push(`APPROVAL_REQUIRED:${s.stepId}`);
    }
  }

  // DECISION fold. Readiness + risk integrity decide DENIED; approval => REQUIRES_APPROVAL.
  let decision: AuthorizationDecisionType;
  if (!readinessOk || !riskOk) decision = "DENIED";
  else if (requiresApproval) decision = "REQUIRES_APPROVAL";
  else decision = "AUTHORIZED";

  const core: Omit<ExecutionAuthorization, "authorizationId" | "authorizationHash"> = {
    version: AUTHORIZATION_VERSION,
    tenantId: opts.expectedTenantId,
    decision,
    reasons,
    candidateId: c.candidateId,
    candidateHash: c.candidateHash,
    acceptedPlanId: c.acceptedPlanId,
    acceptedPlanHash: c.acceptedPlanHash,
    objectiveId: c.objectiveId ?? null,
    objectiveHash: c.objectiveHash ?? null,
    riskCeiling: policy.maxRiskClass,
    approvalAboveRisk: policy.requireApprovalAboveRisk ?? null,
    provenance: { actorId: opts.actorId, decidedBy: "F83.AuthorizationPolicyGate", basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy" },
    representation: "EXECUTION_AUTHORIZATION",
  };
  const authorization: ExecutionAuthorization = {
    ...core,
    authorizationId: deriveExecutionAuthorizationId(core),
    authorizationHash: computeExecutionAuthorizationHash(core),
  };
  return { ok: true, authorization, errors: [] };
}

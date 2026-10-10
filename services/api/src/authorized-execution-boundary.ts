// services/api/authorized-execution-boundary — FOUNDATION-84 AUTHORIZED EXECUTION BOUNDARY.
//
// THE RUNTIME SEAM. This is the FIRST foundation permitted to consume an execution door.
// It proves the single mandated chain step:
//
//   F83 ExecutionAuthorization (decision === AUTHORIZED, inert)
//     -> re-verify the EXISTING F82/F83 integrity bindings (existing authorities ONLY)
//     -> tenant + authorization PRECONDITION (fail-closed, §5)
//     -> map the inert F82 candidate steps -> an AgentPlanStepTemplate[]
//     -> THE EXISTING GOVERNED EXECUTION RUNTIME: runAgent(...) EXACTLY ONCE (§8/§9)
//     -> real AgentRun + derived ExecutionProof + existing verification (§10/§14)
//     -> STOP.
//
// Doctrine honoured here (F84 §1): AUTHORIZED != EXECUTED, EXECUTED != VERIFIED,
// VERIFIED != AUTONOMOUS. An authorization is a PRECONDITION, never a decision this
// boundary makes: if the F83 decision is not AUTHORIZED we refuse (DENIED / REQUIRES_APPROVAL
// / missing / forged / tampered => ZERO execution). We NEVER upgrade REQUIRES_APPROVAL to
// AUTHORIZED, NEVER create an authorization, NEVER call an LLM to authorize/execute/replan.
//
// NO SECOND ANYTHING (§8/§9/§11/§14/§16/§17): this module is a THIN COMPOSITOR / ADAPTER,
// not a competing authority. It owns NO store, NO executor, NO RunRegistry, NO ApprovalStore,
// NO governor, NO gateway, NO second runtime, NO second proof authority, NO second hash
// authority, NO new table, NO autonomous loop. It REUSES:
//   - the ONE execution runtime (`runAgent`, F58 -> runOrchestration, F10);
//   - the ONE execution proof (`ExecutionProof`, persisted on the AgentRun);
//   - the ONE verification (`verifyRun`, invoked by runAgent);
//   - the ONE authorization fingerprint (compute/derive ExecutionAuthorization, F83);
//   - the ONE candidate fingerprint (compute/derive ExecutionCandidate, F82);
//   - the ONE accepted-plan fingerprint (compute/derive AcceptedCognitivePlan, F81);
//   - the ONE risk taxonomy + policy (AGENT_RISK_BANDS / AgentRiskPolicy, F58);
//   - the ONE idempotence (`AgentRunParams.idempotencyKey` + content-addressed agentRunId).
// It mirrors the CANONICAL existing adapter shape (`runCognitiveAgent` -> runAgent).

import type {
  AcceptedCognitivePlan,
  AgentProfile,
  AgentRiskBand,
  AgentRun,
  AgentRunStatus,
  AgentVerification,
  ExecutionAuthorization,
  ExecutionCandidate,
  ExecutionProof,
} from "@kelyos/contracts";
import {
  computeAcceptedPlanHash,
  computeExecutionAuthorizationHash,
  computeExecutionCandidateHash,
  deriveAcceptedPlanId,
  deriveExecutionAuthorizationId,
  deriveExecutionCandidateId,
} from "@kelyos/contracts";
import { runAgent, type AgentRuntimeDeps } from "./agent-runtime.js";
import type { Principal } from "./principal.js";

/** The single authorization ceiling this boundary will run under. It is derived ONLY
 *  from the reused F83 authorization + F82 candidate; it never widens a permission. */
const AUTHORIZED_PROFILE_ID_PREFIX = "f83-authorized-";
/** A bounded wall-clock budget for the one governed execution (never an infinite loop). */
const AUTHORIZED_MAX_DURATION_MS = 300_000;
/** The hard ceiling on the orchestration scheduler cycle budget. This is a single-pass
 *  bounded guard, NEVER an autonomous/recurring loop (§9/§20): the fixed planTemplate
 *  makes one deterministic pass, so this only absorbs the scheduler's per-step bookkeeping. */
const AUTHORIZED_CYCLE_HEADROOM = 4;

/** Params for the F84 authorized execution seam.
 *  - `authorization` is the EXISTING F83 ExecutionAuthorization (null when F83 halted).
 *  - `candidate` is the SAME EXISTING F82 ExecutionCandidate the authorization is about
 *     (bound by candidateId/candidateHash). Null => nothing may execute.
 *  - `acceptedPlan` is the SAME F81 accepted plan (optional identity binding re-check §6).
 *  - `principal` is the authenticated principal — the ONLY tenant/actor authority (§7). */
export interface AuthorizedExecutionParams {
  authorization: ExecutionAuthorization | null;
  candidate: ExecutionCandidate | null;
  acceptedPlan?: AcceptedCognitivePlan | null;
  principal: Principal | null;
  traceId: string;
  /** Optional caller-supplied stamp forwarded to the existing runtime. */
  now?: string;
}

/** The F84 result — a services DTO (NOT a new domain contract, §4 NEW_CONTRACT=0). It
 *  surfaces the admission decision + the real run + the EXISTING proof/verification. */
export interface AuthorizedExecutionResult {
  /** True ONLY when every fail-closed precondition passed AND the runtime was invoked. */
  admitted: boolean;
  /** Number of times the existing execution runtime (`runAgent`) was invoked: 0 or 1. */
  executionCalls: 0 | 1;
  /** The reused F83 authorization id (null when no valid authorization was supplied). */
  authorizationId: string | null;
  /** The existing AgentRun identity produced by the runtime ("" when not invoked). */
  agentRunId: string;
  /** The existing AgentRun terminal status ("" when not invoked). */
  status: AgentRunStatus | "";
  /** The durable AgentRun produced by the existing runtime (null when not invoked). */
  run: AgentRun | null;
  /** The EXISTING ExecutionProof derived by the runtime (null when not invoked / no proof). */
  executionProof: ExecutionProof | null;
  /** The EXISTING verification result (§14) — never fabricated. */
  verification: AgentVerification | null;
  /** Mirrors the runtime success signal: run reached SUCCEEDED + verified. */
  ok: boolean;
  /** The single halt / runtime error code (null on success). */
  error: string | null;
  /** Machine-readable halt reason codes (empty on a clean admission). */
  errors: readonly string[];
}

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** A fail-closed halt BEFORE any execution door is opened: ZERO execution calls. */
function halt(
  authorizationId: string | null,
  errors: readonly string[],
): AuthorizedExecutionResult {
  return {
    admitted: false,
    executionCalls: 0,
    authorizationId,
    agentRunId: "",
    status: "",
    run: null,
    executionProof: null,
    verification: null,
    ok: false,
    error: errors[0] ?? "NOT_ADMITTED",
    errors,
  };
}

/** Map the inert F82 candidate steps -> the EXISTING AgentPlanStepTemplate[]. This is the
 *  ONLY plan material F84 produces; it is a string-named intent list handed to the existing
 *  runtime — never a second plan builder, never an execution, never a permission (§8/§12). */
function candidateStepsToTemplate(candidate: ExecutionCandidate): AgentProfile["planTemplate"] {
  return candidate.steps.map((s) => ({
    toolId: s.requiredTool,
    input: s.inputs,
    dependsOn: [...s.dependencies],
    dataRefs: s.dataRefs.map((r) => ({ param: r.param, ref: r.ref })),
    label: s.stepId,
  }));
}

/**
 * THE F84 AUTHORIZED EXECUTION BOUNDARY: consume a valid F83 AUTHORIZED execution
 * authorization in the EXISTING governed runtime to produce ONE real execution and its
 * verifiable ExecutionProof. Fail-closed, tenant-safe, ZERO-LLM, in this exact order
 * (every check BEFORE the runtime is touched, so a refusal yields executionCalls === 0):
 *
 *   1. an authenticated principal supplies the authoritative tenant + actor (§7);
 *   2. an authorization is PRESENT (§5 — a missing authorization is NEVER ignorable);
 *   3. it is a real F83 EXECUTION_AUTHORIZATION (representation guard);
 *   4. its DECISION is AUTHORIZED — DENIED / REQUIRES_APPROVAL are REFUSED (§5/§11);
 *   5. authorization INTEGRITY — recompute authorizationHash + authorizationId (F83);
 *   6. the F82 candidate is present + a real EXECUTION_CANDIDATE + INTEGRITY recomputed;
 *   7. BINDING — the authorization points at THIS candidate (candidateId/Hash) so F83
 *      cannot be bypassed by swapping a valid authorization onto another candidate;
 *   8. TENANT match across principal / authorization / candidate (§7);
 *   9. accepted-plan BINDING + INTEGRITY re-check when supplied (§6);
 *  10. READINESS — candidate READY + EVERY step materialization READY (§12);
 *  11. non-empty steps.
 *  ---- only then ---- build a CEILING AgentProfile (allowedTools = unique step tools;
 *  capabilities = union of step capabilities, NEVER widened; riskPolicy from the reused
 *  authorization ceiling/approval line; autonomy BOUNDED — never loop) and call
 *  `runAgent` EXACTLY ONCE with idempotencyKey = authorizationId (reuse §16 idempotence).
 *
 * The proof + verification come ONLY from the existing runtime's returned run record.
 * A run is presented as successful ONLY when the existing verification says verified —
 * never because the runtime was called (§14). AUTHORIZED -> STARTED -> COMPLETED ->
 * VERIFIED -> PROOF, or a fail-closed halt with ZERO execution.
 */
export async function executeAuthorizedExecution(
  deps: AgentRuntimeDeps,
  params: AuthorizedExecutionParams,
): Promise<AuthorizedExecutionResult> {
  const traceId = isNonEmpty(params.traceId) ? params.traceId : "trace-unknown";

  // 1. authenticated principal — the ONLY tenant/actor authority (§7).
  const principal = params.principal;
  if (!principal || !isNonEmpty(principal.tenantId) || !isNonEmpty(principal.actorId)) {
    return halt(null, ["AUTH_REQUIRED: an authenticated principal is required"]);
  }

  // 2. an authorization is a PRECONDITION; a missing one is never ignorable (§5/§15-I).
  const authorization = params.authorization;
  if (!authorization || typeof authorization !== "object") {
    return halt(null, ["NO_AUTHORIZATION: an F83 ExecutionAuthorization is required (missing authorization is never ignorable)"]);
  }

  // 3. it MUST be a real F83 EXECUTION_AUTHORIZATION (never a plan / candidate / forged object).
  if (authorization.representation !== "EXECUTION_AUTHORIZATION") {
    return halt(authorization.authorizationId ?? null, ["NOT_AN_EXECUTION_AUTHORIZATION: only an F83 ExecutionAuthorization may be executed"]);
  }

  // 4. the DECISION must be AUTHORIZED — DENIED / REQUIRES_APPROVAL => REFUSE (§5/§11/§15-A/B).
  //    F84 NEVER upgrades REQUIRES_APPROVAL to AUTHORIZED and NEVER asks the executor to
  //    decide whether a missing/insufficient authorization can be ignored.
  if (authorization.decision !== "AUTHORIZED") {
    return halt(authorization.authorizationId, [
      `NOT_AUTHORIZED: decision "${authorization.decision}" may not be executed (AUTHORIZED is required; DENIED/REQUIRES_APPROVAL => NO EXECUTION)`,
    ]);
  }

  // 5. authorization INTEGRITY — reuse the F83 authorities (tampered authorization => refuse §15-D).
  if (authorization.authorizationHash !== computeExecutionAuthorizationHash(authorization)) {
    return halt(authorization.authorizationId, ["AUTHORIZATION_HASH_MISMATCH: authorizationHash does not reconstruct from the canonical content (tampered)"]);
  }
  if (authorization.authorizationId !== deriveExecutionAuthorizationId(authorization)) {
    return halt(authorization.authorizationId, ["AUTHORIZATION_ID_MISMATCH: authorizationId does not reconstruct from the canonical content (tampered)"]);
  }

  // 6. the F82 candidate must be present, be a real candidate, and reconstruct (§15-E).
  const candidate = params.candidate;
  if (!candidate || typeof candidate !== "object") {
    return halt(authorization.authorizationId, ["NO_CANDIDATE: the authorized ExecutionCandidate is required"]);
  }
  if (candidate.representation !== "EXECUTION_CANDIDATE") {
    return halt(authorization.authorizationId, ["NOT_AN_EXECUTION_CANDIDATE: the supplied object is not an F82 ExecutionCandidate"]);
  }
  if (candidate.candidateHash !== computeExecutionCandidateHash(candidate) || candidate.candidateId !== deriveExecutionCandidateId(candidate)) {
    return halt(authorization.authorizationId, ["CANDIDATE_INTEGRITY_MISMATCH: candidate does not reconstruct from the canonical content (tampered)"]);
  }

  // 7. BINDING — the authorization points at THIS candidate. This is the F83-bypass guard:
  //    a valid authorization can never be replayed onto a different candidate (§18).
  if (authorization.candidateId !== candidate.candidateId || authorization.candidateHash !== candidate.candidateHash) {
    return halt(authorization.authorizationId, ["AUTHORIZATION_CANDIDATE_BINDING_MISMATCH: the authorization does not bind this candidate"]);
  }

  // 8. TENANT match across principal / authorization / candidate (§7/§15-F cross-tenant/forged).
  if (authorization.tenantId !== principal.tenantId || candidate.tenantId !== principal.tenantId) {
    return halt(authorization.authorizationId, ["TENANT_MISMATCH: principal, authorization and candidate must share the authoritative tenant"]);
  }

  // 9. accepted-plan BINDING + INTEGRITY re-check when the plan is supplied (§6/§15-G/H).
  const plan = params.acceptedPlan ?? null;
  if (plan) {
    if (plan.representation !== "ACCEPTED_PLAN") {
      return halt(authorization.authorizationId, ["BINDING_NOT_AN_ACCEPTED_PLAN: the supplied plan is not an F81 AcceptedCognitivePlan"]);
    }
    if (plan.acceptedPlanHash !== computeAcceptedPlanHash(plan) || plan.acceptedPlanId !== deriveAcceptedPlanId(plan)) {
      return halt(authorization.authorizationId, ["BINDING_PLAN_INTEGRITY_MISMATCH: the supplied accepted plan does not reconstruct (forged plan identity)"]);
    }
    if (
      candidate.acceptedPlanId !== plan.acceptedPlanId ||
      candidate.acceptedPlanHash !== plan.acceptedPlanHash ||
      authorization.acceptedPlanId !== plan.acceptedPlanId ||
      authorization.acceptedPlanHash !== plan.acceptedPlanHash
    ) {
      return halt(authorization.authorizationId, ["BINDING_PLAN_MISMATCH: the candidate/authorization are not bound to this accepted plan"]);
    }
    if ((candidate.objectiveId ?? null) !== (plan.objectiveId ?? null) || (candidate.objectiveHash ?? null) !== (plan.objectiveHash ?? null)) {
      return halt(authorization.authorizationId, ["BINDING_OBJECTIVE_MISMATCH: the candidate objective binding differs from the accepted plan"]);
    }
  }

  // 10. READINESS — a READY candidate whose EVERY step is READY. Never execute a non-ready
  //     step (§12). A step that cannot be executed fails closed; F84 does not guess.
  if (candidate.readiness !== "READY") {
    return halt(authorization.authorizationId, [`READINESS_NOT_READY: candidate readiness "${candidate.readiness}" may not execute`]);
  }
  const steps = Array.isArray(candidate.steps) ? candidate.steps : [];
  if (steps.length === 0) {
    return halt(authorization.authorizationId, ["CANDIDATE_EMPTY: an ExecutionCandidate with no steps cannot execute"]);
  }
  if (steps.some((s) => s.materializationStatus !== "READY" || !isNonEmpty(s.requiredTool))) {
    return halt(authorization.authorizationId, ["STEP_NOT_READY: every step must be materialization-READY with a requiredTool before execution"]);
  }

  // 11. build a CEILING AgentProfile from the reused authorization + candidate steps.
  //     allowedTools = unique step tools; capabilities = union of step capabilities
  //     (NEVER widened); riskPolicy comes from the reused F83 ceiling + approval line;
  //     autonomy is BOUNDED (never loop). The EXISTING runtime still intersects this with
  //     the principal scopes + tool-plane descriptors and fail-closes (governPlan, §12).
  const allowedTools = [...new Set(steps.map((s) => s.requiredTool))];
  const capabilities = [...new Set(steps.flatMap((s) => [...s.requiredCapabilities]))];
  const profile: AgentProfile = {
    profileId: `${AUTHORIZED_PROFILE_ID_PREFIX}${authorization.authorizationId}`,
    name: "F84 Authorized Execution",
    purpose: "ONE governed execution of an AUTHORIZED F82/F83 candidate",
    capabilities,
    constraints: ["tenant-bound", "no-llm", "single-execution", "no-autonomous-loop"],
    allowedTools,
    allowedScopes: [],
    riskPolicy: {
      maxRiskClass: authorization.riskCeiling as AgentRiskBand,
      requireApprovalAboveRisk: authorization.approvalAboveRisk as AgentRiskBand | null,
    },
    autonomy: "BOUNDED",
    limits: {
      maxSteps: steps.length,
      maxCycles: Math.min(100, steps.length + AUTHORIZED_CYCLE_HEADROOM),
      maxToolCalls: steps.length,
      maxDurationMs: AUTHORIZED_MAX_DURATION_MS,
    },
    planTemplate: candidateStepsToTemplate(candidate),
  };

  // 12. THE ONE authorized execution: hand the candidate's plan to the EXISTING governed
  //     runtime EXACTLY ONCE, reusing its idempotence (idempotencyKey = authorizationId).
  //     All authorization / governance / capability / risk / approval decisions stay in
  //     the reused authorities. We never re-decide whether a missing authorization matters.
  const r = await runAgent(deps, {
    principal,
    traceId,
    profile,
    objective: candidate.objective,
    requestText: candidate.objective,
    idempotencyKey: authorization.authorizationId,
    ...(params.now ? { now: params.now } : {}),
  });

  // 13. surface the EXISTING proof + verification ONLY — never fabricate success (§14).
  return {
    admitted: true,
    executionCalls: 1,
    authorizationId: authorization.authorizationId,
    agentRunId: r.agentRunId,
    status: r.status,
    run: r.run,
    executionProof: r.run ? r.run.executionProof : null,
    verification: r.run ? r.run.verification : null,
    ok: r.ok,
    error: r.error,
    errors: r.error ? [r.error] : [],
  };
}

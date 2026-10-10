// services/api/execution-outcome-boundary — FOUNDATION-85 EXECUTION OUTCOME & CLOSURE BOUNDARY.
//
// THE CLOSURE SEAM. This is the smallest deterministic boundary that REPRESENTS and CLOSES the
// outcome of a REAL, ALREADY-VERIFIED execution performed through the existing governed runtime
// (F84). It answers the mission question (§0/§1): how does KelyOS formally represent, persist,
// reconstruct and expose the outcome/closure of a verified execution WITHOUT triggering another
// decision or another execution?
//
//   F84 (runAgent -> REAL EXECUTION -> verifyRun -> ExecutionProof)
//     -> F85 closeVerifiedExecutionOutcome(...)  [CONSUMES the durable verified AgentRun]
//     -> inert ExecutionOutcome / CLOSURE  -> STOP.
//
// ABSOLUTE DOCTRINE (§2/§5/§11/§13/§14/§15/§16):
//   VERIFIED != AUTONOMOUS. The outcome is a CONSUMER of an already verified execution. It:
//   - NEVER authorizes execution, NEVER calls runAgent / runOrchestration / ToolExecutor / a tool
//     adapter / any execution door (§13 NO NEW EXECUTION, guard asserts ZERO such calls);
//   - NEVER calls the planner or an LLM (§14 ZERO-LLM: no gateway, no model, no interpretation);
//   - NEVER creates a new AgentRun (§5 — it only references the executed run by id);
//   - NEVER creates a second runtime / proof authority / verification authority / hash authority
//     (§8/§9/§20 — it reuses `projectExecutionOutcome`, which COMPOSES the EXISTING hashes);
//   - NEVER upgrades an execution state, NEVER converts DENIED / REQUIRES_APPROVAL into a
//     successful outcome (§7) — those authorizations are REFUSED before any closure;
//   - NEVER writes a cognitive feedback loop / objective / plan / reasoning input (§16).
//
// REUSE-FIRST (§4/§8/§9/§20/§21): tenant comes ONLY from the authenticated principal (§10); the
// run + proof + verification are read from the EXISTING tenant-gated DataStorePort; integrity is
// re-verified with the EXISTING F81/F82/F83 authorities. Persistence reuses the vertical-as-run
// idiom (a recordType "executionOutcome" RUN through the SAME runs table) — NO new table, store,
// migration, executor, or runtime. This mirrors F84's AuthorizedExecutionResult: the result DTO
// here is a SERVICES-local projection, NOT a second domain authority.

import type {
  AcceptedCognitivePlan,
  AgentRun,
  ExecutionAuthorization,
  ExecutionCandidate,
  ExecutionOutcome,
  ExecutionOutcomeState,
  AgentVerification,
  ExecutionProof,
} from "@kelyos/contracts";
import {
  AGENT_RUN_RECORD_TYPE,
  EXECUTION_OUTCOME_RECORD_TYPE,
  computeExecutionAuthorizationHash,
  computeExecutionCandidateHash,
  computeAcceptedPlanHash,
  deriveExecutionAuthorizationId,
  deriveExecutionCandidateId,
  deriveAcceptedPlanId,
  projectExecutionOutcome,
  validateExecutionOutcome,
} from "@kelyos/contracts";
import type { AgentRuntimeDeps } from "./agent-runtime.js";
import type { Principal } from "./principal.js";

/** Params for the F85 closure seam.
 *  - `agentRunId` identifies the durable, already-executed F84 run (the ONLY thing consumed).
 *  - `principal` is the authenticated principal — the ONLY tenant/actor authority (§10).
 *  - `authorization`/`candidate`/`acceptedPlan` are OPTIONAL upstream bindings; when supplied
 *     their integrity is re-verified with the EXISTING authorities and cross-checked (never
 *     re-decided) so the closure preserves — not recomputes — the chain (§7/§8). */
export interface ClosureParams {
  agentRunId: string;
  principal: Principal | null;
  traceId: string;
  authorization?: ExecutionAuthorization | null;
  candidate?: ExecutionCandidate | null;
  acceptedPlan?: AcceptedCognitivePlan | null;
  /** Optional caller-supplied stamp forwarded to the inert closure (never read for identity). */
  now?: string;
}

/** The F85 result — a services DTO (NOT a new domain contract §4). It surfaces the closure verdict
 *  and the inert ExecutionOutcome (null on any fail-closed halt). */
export interface ExecutionClosureResult {
  /** True ONLY when the closure was produced (a genuine terminal run was found). */
  ok: boolean;
  /** True ONLY when every integrity precondition passed AND a closure was emitted. */
  admitted: boolean;
  /** The content-bound outcome id ("" when halted). */
  outcomeId: string;
  /** Closure state vocabulary ("" when halted). */
  state: ExecutionOutcomeState | "";
  /** VERBATIM: the existing verification said verified. */
  verified: boolean;
  /** The inert ExecutionOutcome, or null on a fail-closed halt. */
  outcome: ExecutionOutcome | null;
  /** Number of NEW AgentRuns created — ALWAYS 0 (§5/§13). Present to make the invariant observable. */
  newAgentRuns: 0;
  /** Number of execution-runtime calls — ALWAYS 0 (§13). Present to make the invariant observable. */
  executionCalls: 0;
  /** Halt reason codes (empty on a clean closure). */
  errors: readonly string[];
}

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** A fail-closed halt BEFORE any closure is emitted: ZERO outcome, ZERO execution. */
function halt(errors: readonly string[]): ExecutionClosureResult {
  return {
    ok: false,
    admitted: false,
    outcomeId: "",
    state: "",
    verified: false,
    outcome: null,
    newAgentRuns: 0,
    executionCalls: 0,
    errors,
  };
}

/**
 * THE F85 CLOSURE SEAM. Consume a durable, ALREADY-VERIFIED F84 execution and emit the inert
 * outcome / closure. Deterministic, fail-closed, tenant-safe, ZERO-LLM, ZERO-EXECUTION, in order:
 *
 *   1. an authenticated principal supplies the authoritative tenant + actor (§10) — never LLM/tool;
 *   2. the `agentRunId` is required;
 *   3. load the run through the EXISTING tenant-gated store (findRun) — a cross-tenant/missing run
 *      fails closed; it must be a real `recordType:"agentRun"` governed run (§5 references only);
 *   4. tenant match — run.tenantId === principal.tenantId (§10);
 *   5. OPTIONAL upstream binding re-verification with the EXISTING authorities (never re-decided):
 *      a supplied authorization must be decision AUTHORIZED + intact + bound to this candidate; a
 *      supplied candidate must be intact; a supplied accepted plan must be intact + bound (DENIED /
 *      REQUIRES_APPROVAL authorizations are REFUSED — §7 never upgrades them);
 *   6. the run must be TERMINAL and carry BOTH a verification and a proof — else FAIL-CLOSED (§11:
 *      "tool returned" / "AgentRun exists" is NEVER a substitute for the existing verification);
 *   7. PRODUCE the closure by COMPOSING the EXISTING evidence (projectExecutionOutcome) — it is
 *      VERIFIED_SUCCESS only when the existing verification/proof genuinely say so, else NOT_VERIFIED;
 *   8. validate the inert closure with the EXISTING validator (never a second authority);
 *   9. PERSIST vertical-as-run (recordType "executionOutcome") through the EXISTING store — idempotent
 *      by content-addressed outcomeId (§12 durability + fresh-process reconstruction).
 *
 * It NEVER calls runAgent / runOrchestration / a tool / the planner / an LLM / the governor / the
 * authorization gate. VERIFIED != AUTONOMOUS: the path terminates at the outcome.
 */
export async function closeVerifiedExecutionOutcome(
  deps: AgentRuntimeDeps,
  params: ClosureParams,
): Promise<ExecutionClosureResult> {
  const principal = params.principal;
  // 1. authoritative tenant + actor from the authenticated principal only (§10).
  if (!principal || !isNonEmpty(principal.tenantId) || !isNonEmpty(principal.actorId)) {
    return halt(["AUTH_REQUIRED: an authenticated principal is required"]);
  }
  const tenantId = principal.tenantId;
  const actorId = principal.actorId;
  // 2. the executed run id is required.
  if (!isNonEmpty(params.agentRunId)) return halt(["AGENT_RUN_ID_MISSING: the executed AgentRun id is required"]);

  // 3. load the durable run through the EXISTING tenant-gated store (non-throwing lookup).
  const row = await deps.store.findRun(tenantId, params.agentRunId);
  if (!row) return halt(["AGENT_RUN_NOT_FOUND: no governed run exists for this tenant + id"]);
  const run = row.result as AgentRun | undefined;
  if (!run || run.recordType !== AGENT_RUN_RECORD_TYPE) {
    return halt(["NOT_AN_AGENT_RUN: the record is not a governed AgentRun closure source"]);
  }

  // 4. tenant match (§10) — defence in depth (findRun is already tenant-scoped).
  if (run.tenantId !== tenantId) return halt([`TENANT_MISMATCH: run tenant "${String(run.tenantId)}" differs from the principal tenant`]);
  // cross-check the run's own actor binding to the trusted principal's actor (§10).
  if (isNonEmpty(run.actorId) && run.actorId !== actorId) {
    return halt([`ACTOR_MISMATCH: run actor "${String(run.actorId)}" differs from the principal actor`]);
  }

  // 5. OPTIONAL upstream binding re-verification with the EXISTING authorities (never re-decided).
  const authorization = params.authorization ?? null;
  const candidate = params.candidate ?? null;
  const plan = params.acceptedPlan ?? null;
  if (authorization) {
    if (authorization.representation !== "EXECUTION_AUTHORIZATION") return halt(["BINDING_NOT_AN_AUTHORIZATION: the supplied object is not an F83 ExecutionAuthorization"]);
    if (authorization.authorizationHash !== computeExecutionAuthorizationHash(authorization) || authorization.authorizationId !== deriveExecutionAuthorizationId(authorization)) {
      return halt(["BINDING_AUTHORIZATION_TAMPERED: the supplied authorization does not reconstruct (forged)"]);
    }
    // §7: a DENIED / REQUIRES_APPROVAL authorization may NEVER yield a successful closure.
    if (authorization.decision !== "AUTHORIZED") return halt([`NOT_AUTHORIZED: decision "${authorization.decision}" cannot produce a verified outcome`]);
    if (candidate && (authorization.candidateId !== candidate.candidateId || authorization.candidateHash !== candidate.candidateHash)) {
      return halt(["BINDING_AUTHORIZATION_CANDIDATE_MISMATCH: the authorization is not bound to this candidate"]);
    }
  }
  if (candidate) {
    if (candidate.representation !== "EXECUTION_CANDIDATE") return halt(["BINDING_NOT_A_CANDIDATE: the supplied object is not an F82 ExecutionCandidate"]);
    if (candidate.candidateHash !== computeExecutionCandidateHash(candidate) || candidate.candidateId !== deriveExecutionCandidateId(candidate)) {
      return halt(["BINDING_CANDIDATE_TAMPERED: the supplied candidate does not reconstruct (forged)"]);
    }
    if (candidate.tenantId !== tenantId) return halt([`BINDING_CANDIDATE_TENANT_MISMATCH: candidate tenant "${String(candidate.tenantId)}" differs from the principal tenant`]);
  }
  if (plan) {
    if (plan.representation !== "ACCEPTED_PLAN") return halt(["BINDING_NOT_AN_ACCEPTED_PLAN: the supplied plan is not an F81 AcceptedCognitivePlan"]);
    if (plan.acceptedPlanHash !== computeAcceptedPlanHash(plan) || plan.acceptedPlanId !== deriveAcceptedPlanId(plan)) {
      return halt(["BINDING_PLAN_TAMPERED: the supplied accepted plan does not reconstruct (forged)"]);
    }
    if (candidate && (plan.acceptedPlanId !== candidate.acceptedPlanId || plan.acceptedPlanHash !== candidate.acceptedPlanHash)) {
      return halt(["BINDING_PLAN_MISMATCH: the accepted plan is not bound to this candidate"]);
    }
  }

  // 6. the run must be a genuine TERMINAL execution carrying BOTH the verification and the proof.
  if (!isTerminal(run.status)) return halt([`RUN_NOT_CLOSED: status "${run.status}" is terminal-settled only for a closure`]);
  const verification: AgentVerification | null = run.verification ?? null;
  const proof: ExecutionProof | null = run.executionProof ?? null;
  if (!verification) return halt(["VERIFICATION_MISSING: the run carries no existing verification (cannot manufacture an outcome §11)"]);
  if (!proof) return halt(["PROOF_MISSING: the run carries no existing ExecutionProof (cannot manufacture an outcome §11)"]);
  // §10/§11: proof tenant must match the trusted principal tenant — a tampered/forged proof fails closed.
  if (proof.tenantId !== tenantId) return halt([`PROOF_TENANT_MISMATCH: proof tenant "${String(proof.tenantId)}" differs from the principal tenant`]);
  // cross-check the closure source against the run's OWN actor binding (§10).
  if (isNonEmpty(verification.reason ?? "") && verification.verified !== true && verification.reason === "VERIFICATION_FAILED:tenantMatch") {
    return halt(["VERIFICATION_TENANT_FAILED: the existing verification reported a tenant mismatch"]);
  }

  // 7. PRODUCE the closure by COMPOSING the EXISTING evidence — never a new proof/verification/hash.
  const bindingIds = {
    authorizationId: authorization?.authorizationId ?? row.idempotencyKey ?? "",
    candidateId: candidate?.candidateId ?? run.governedPlan?.planId ?? "",
    acceptedPlanId: plan?.acceptedPlanId ?? candidate?.acceptedPlanId ?? "",
    objectiveHash: plan?.objectiveHash ?? candidate?.objectiveHash ?? "",
  };
  const outcome = projectExecutionOutcome({
    tenantId,
    agentRunId: run.agentRunId,
    traceId: params.traceId,
    authorizationId: bindingIds.authorizationId,
    candidateId: bindingIds.candidateId,
    acceptedPlanId: bindingIds.acceptedPlanId,
    objectiveHash: bindingIds.objectiveHash,
    proof,
    verification,
    createdAt: params.now ?? run.updatedAt,
  });

  // 8. validate the inert closure with the EXISTING validator (never a second authority).
  const v = validateExecutionOutcome(outcome);
  if (!v.ok) return halt(v.errors);

  // 9. PERSIST vertical-as-run through the EXISTING store (same runs table, no new store/migration).
  //    Idempotent: a caller-supplied / content-addressed runId that already exists returns existing.
  const ctx = { tenantId, traceId: params.traceId, actorId };
  await deps.runs.create(ctx, {
    taskClass: "L0_DIRECT",
    actorId,
    toolName: `outcome:${run.agentRunId}`,
    runId: outcome.outcomeId,
  });
  await deps.store.updateRun(ctx, outcome.outcomeId, { result: outcome });

  return {
    ok: true,
    admitted: true,
    outcomeId: outcome.outcomeId,
    state: outcome.state,
    verified: outcome.verified,
    outcome,
    newAgentRuns: 0,
    executionCalls: 0,
    errors: [],
  };
}

/** A run is closable ONLY when it is in a settled terminal state (never a live run). Reuses the
 *  EXISTING terminal vocabulary; it does NOT import the runtime and does NOT widen any state. */
function isTerminal(status: AgentRun["status"]): boolean {
  return status === "SUCCEEDED" || status === "FAILED" || status === "BLOCKED" || status === "CANCELLED";
}

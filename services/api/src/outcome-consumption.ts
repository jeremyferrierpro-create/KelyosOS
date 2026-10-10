// services/api/outcome-consumption — FOUNDATION-86 OUTCOME CONSUMPTION & RESULT PROJECTION BOUNDARY.
//
// THE CONSUMPTION / PROJECTION SEAM. This is the smallest DETERMINISTIC, INERT, READ-ONLY boundary
// that lets a higher-level KelyOS component CONSUME an already-CLOSED F85 `ExecutionOutcome` and
// obtain a DERIVED, NON-AUTHORITATIVE projection of it — WITHOUT triggering another execution,
// authorization, objective, planner cycle, LLM call, or autonomous loop. It answers the single
// mission question (§1/§2):
//
//   "Under what conditions may a verified ExecutionOutcome be consumed or projected as a result for
//    a higher-level KelyOS component without creating a new execution, authorization, objective,
//    planner cycle, or autonomous loop?"
//
// Chain position (F86 §32 doctrine):
//   F85 OUTCOME / CLOSURE  ->  F86 CONSUMPTION / PROJECTION  ->  STOP.
//   (NEVER: OUTCOME -> NEW OBJECTIVE -> PLAN -> EXECUTION -> ...)
//
// ABSOLUTE DOCTRINE (§7/§10/§11/§12/§14):
//   EXECUTION_OUTCOME != NEW_EXECUTION. Consuming an outcome NEVER causes:
//   - an AgentRun / a tool execution / any execution door (§9 / guard 14au: ZERO such calls);
//   - a new authorization / a new objective / a new plan / a new candidate / a new reasoning input
//     (§10/§11 — those belong to F83/F76/F80/F82 and are OUT OF SCOPE here);
//   - a retry / a replan / a delegation / a self-heal / an autonomous loop (§12);
//   - an LLM / planner / gateway call (§8 ZERO-LLM).
//   SEMANTIC FLOOR (§14): a NOT_VERIFIED outcome is returned honestly as NOT_VERIFIED. This seam
//   NEVER upgrades NOT_VERIFIED -> VERIFIED_SUCCESS, NEVER invents completed/verified/success from
//   technical signals, and NEVER becomes a new source of truth (§16).
//
// REUSE-FIRST / NO SECOND ANYTHING (§3/§4/§6/§13/§16/§20/§21):
//   - the SINGLE source of truth is the F85 ExecutionOutcome (this seam only READS it);
//   - tenant comes ONLY from the authenticated principal (§17) and the read is tenant-scoped via the
//     EXISTING DataStorePort.findRun (a foreign/missing outcome fails closed);
//   - integrity is verified with the EXISTING F85 authority `validateExecutionOutcome` (which
//     reconstructs the outcome hash/id and enforces the semantic floor) — NO second validation
//     function, NO new hash authority (`hashContent` untouched here), NO new proof authority;
//   - it PERSISTS NOTHING — no new table / store / migration (§20 default 0), so it cannot create a
//     second result/proof/response authority (§21);
//   - the returned `ExecutionOutcomeProjection` is a SERVICES-local, DERIVED read-only view (like
//     F84's AuthorizedExecutionResult / F85's ExecutionClosureResult), NOT a domain contract, NOT
//     hashed, NOT stored, and explicitly marked `notASourceOfTruth` (§15/§16).

import type { ExecutionOutcome, ExecutionOutcomeState } from "@kelyos/contracts";
import { validateExecutionOutcome } from "@kelyos/contracts";
import type { AgentRuntimeDeps } from "./agent-runtime.js";
import type { Principal } from "./principal.js";

/** The consumption seam needs ONLY the tenant-gated read authority — never runs/events/executor. */
export type OutcomeConsumptionDeps = Pick<AgentRuntimeDeps, "store">;

/** Params for the F86 consumption seam.
 *  - `outcomeId` identifies the durable, already-CLOSED F85 ExecutionOutcome (the ONLY thing read).
 *  - `principal` is the authenticated principal — the ONLY tenant/actor authority (§17). */
export interface ConsumptionParams {
  outcomeId: string;
  principal: Principal | null;
  /** Request trace (forwarded into the projection for observability; never hashed, never identity). */
  traceId: string;
}

/**
 * The DERIVED, read-only projection handed to a higher-level consumer. It is NOT a new source of
 * truth: every semantic field is mirrored VERBATIM from the F85 ExecutionOutcome, the identity
 * fields (hash / ids) are the EXISTING ones (never recomputed), and `summary` is a deterministic
 * honest rendering of the closure STATE — never a fabricated success message (§14). It carries NO
 * decision, NO goal, NO plan, NO limits, NO tool call (nothing that could authorize or execute).
 */
export interface ExecutionOutcomeProjection {
  /** the F85 content-bound outcome id (referenced, never re-derived here). */
  outcomeId: string;
  /** the executed run this outcome closes (a reference). */
  agentRunId: string;
  /** VERBATIM mirror of the closure verdict vocabulary (§14 — never upgraded). */
  state: ExecutionOutcomeState;
  /** VERBATIM: the existing F85 evidence said verified. */
  verified: boolean;
  /** a deterministic, honest, human/upper-layer readable rendering of the closure state. */
  summary: string;
  /** integrity identities carried forward from the outcome (references, not re-hashed). */
  integrity: {
    outcomeHash: string;
    proofRunId: string;
    authorizationId: string;
    candidateId: string;
    acceptedPlanId: string;
    objectiveHash: string;
  };
  /** markers that keep the projection subordinate to the F85 outcome (§15/§16). */
  provenance: {
    source: "F85.ExecutionOutcome";
    derived: true;
    notASourceOfTruth: true;
    noNewExecution: true;
    noNewAuthorization: true;
    noNewObjective: true;
    noLlmUsed: true;
  };
}

/** The F86 result — a services DTO (NOT a new domain contract §6). Fail-closed: `projection` is
 *  null on any refusal. The zero counters make the §9/§8/§12 invariants observable. */
export interface OutcomeConsumptionResult {
  ok: boolean;
  /** True ONLY when the outcome was found, tenant-bound, integrity-valid AND projected. */
  admitted: boolean;
  /** True ONLY when a genuine closure was consumed (admitted implies consumed). */
  consumed: boolean;
  /** Closure state mirrored from the outcome ("" when halted). */
  state: ExecutionOutcomeState | "";
  /** VERBATIM verified flag (false when halted). */
  verified: boolean;
  /** The consumed outcome id ("" when halted). */
  outcomeId: string;
  /** The derived read-only projection, or null on a fail-closed halt. */
  projection: ExecutionOutcomeProjection | null;
  /** Number of execution-runtime calls — ALWAYS 0 (§9). */
  executionCalls: 0;
  /** Number of NEW AgentRuns created — ALWAYS 0 (§9). */
  newAgentRuns: 0;
  /** Number of tool executions — ALWAYS 0 (§9). */
  toolExecutions: 0;
  /** Number of LLM / planner calls — ALWAYS 0 (§8). */
  llmCalls: 0;
  /** Halt reason codes (empty on a clean consumption). */
  errors: readonly string[];
}

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** A fail-closed halt BEFORE any projection is emitted: ZERO consumption, ZERO execution. */
function halt(errors: readonly string[]): OutcomeConsumptionResult {
  return {
    ok: false,
    admitted: false,
    consumed: false,
    state: "",
    verified: false,
    outcomeId: "",
    projection: null,
    executionCalls: 0,
    newAgentRuns: 0,
    toolExecutions: 0,
    llmCalls: 0,
    errors,
  };
}

/** A deterministic, honest rendering of the closure state. It NEVER manufactures a success the
 *  outcome did not report (§14) and NEVER proposes a next action (§12). */
function honestSummary(state: ExecutionOutcomeState, agentRunId: string): string {
  return state === "VERIFIED_SUCCESS"
    ? `Verified execution closed successfully (run ${agentRunId}).`
    : `Execution outcome is NOT verified (run ${agentRunId}); no success is claimed.`;
}

/**
 * THE F86 CONSUMPTION / PROJECTION SEAM. Read + validate + project a durable F85 ExecutionOutcome,
 * fail-closed, tenant-safe, ZERO-LLM, ZERO-EXECUTION, in order:
 *
 *   1. an authenticated principal supplies the authoritative tenant + actor (§17) — never LLM/tool;
 *   2. the `outcomeId` is required;
 *   3. load the outcome through the EXISTING tenant-gated store (findRun) — a cross-tenant / missing
 *      outcome fails closed (foreign tenant is REFUSED, §17);
 *   4. the record must be a genuine `representation: "EXECUTION_OUTCOME"` closure;
 *   5. tenant match (defence in depth over the already tenant-scoped read);
 *   6. validate the outcome with the EXISTING F85 authority (`validateExecutionOutcome`) — tampered
 *      content / forged identity / manufactured VERIFIED_SUCCESS fails closed (§13/§18);
 *   7. project a DERIVED, read-only view; BOTH VERIFIED_SUCCESS and NOT_VERIFIED are consumable, but
 *      the state is mirrored VERBATIM and NEVER upgraded (§14).
 *
 * It NEVER calls runAgent / runOrchestration / a tool / the planner / an LLM / the governor / the
 * authorization gate, NEVER authorizes, NEVER creates an objective/plan/execution, and NEVER starts
 * a loop. CONSUMPTION != NEW EXECUTION: the path terminates at the projection.
 */
export async function consumeVerifiedExecutionOutcome(
  deps: OutcomeConsumptionDeps,
  params: ConsumptionParams,
): Promise<OutcomeConsumptionResult> {
  const principal = params.principal;
  // 1. authoritative tenant + actor from the authenticated principal only (§17).
  if (!principal || !isNonEmpty(principal.tenantId) || !isNonEmpty(principal.actorId)) {
    return halt(["AUTH_REQUIRED: an authenticated principal is required"]);
  }
  const tenantId = principal.tenantId;
  // 2. the closed outcome id is required.
  if (!isNonEmpty(params.outcomeId)) return halt(["OUTCOME_ID_MISSING: the ExecutionOutcome id is required"]);

  // 3. load the durable outcome through the EXISTING tenant-gated store (non-throwing lookup).
  const row = await deps.store.findRun(tenantId, params.outcomeId);
  if (!row) return halt(["OUTCOME_NOT_FOUND: no execution outcome exists for this tenant + id"]);
  const outcome = row.result as ExecutionOutcome | undefined;
  // 4. it must be a real EXECUTION_OUTCOME closure (not a run / not a memory / not a projection).
  if (!outcome || outcome.representation !== "EXECUTION_OUTCOME") {
    return halt(["NOT_AN_OUTCOME: the record is not a durable F85 ExecutionOutcome"]);
  }
  // 5. tenant match (§17) — defence in depth (findRun is already tenant-scoped).
  if (outcome.tenantId !== tenantId) {
    return halt([`TENANT_MISMATCH: outcome tenant "${String(outcome.tenantId)}" differs from the principal tenant`]);
  }
  // 6. integrity — reuses the EXISTING F85 validator (no second validation/hash authority, §13).
  const v = validateExecutionOutcome(outcome);
  if (!v.ok) return halt(v.errors.map((e) => `OUTCOME_INTEGRITY_FAILED:${e}`));

  // 7. project a DERIVED, read-only view; state mirrored VERBATIM, never upgraded (§14).
  const projection: ExecutionOutcomeProjection = {
    outcomeId: outcome.outcomeId,
    agentRunId: outcome.agentRunId,
    state: outcome.state,
    verified: outcome.verified,
    summary: honestSummary(outcome.state, outcome.agentRunId),
    integrity: {
      outcomeHash: outcome.outcomeHash,
      proofRunId: outcome.proofRunId,
      authorizationId: outcome.authorizationId,
      candidateId: outcome.candidateId,
      acceptedPlanId: outcome.acceptedPlanId,
      objectiveHash: outcome.objectiveHash,
    },
    provenance: {
      source: "F85.ExecutionOutcome",
      derived: true,
      notASourceOfTruth: true,
      noNewExecution: true,
      noNewAuthorization: true,
      noNewObjective: true,
      noLlmUsed: true,
    },
  };

  return {
    ok: true,
    admitted: true,
    consumed: true,
    state: outcome.state,
    verified: outcome.verified,
    outcomeId: outcome.outcomeId,
    projection,
    executionCalls: 0,
    newAgentRuns: 0,
    toolExecutions: 0,
    llmCalls: 0,
    errors: [],
  };
}

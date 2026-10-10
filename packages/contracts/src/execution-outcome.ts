// @kelyos/contracts/execution-outcome — FOUNDATION-85 EXECUTION OUTCOME & CLOSURE BOUNDARY.
//
// The smallest DETERMINISTIC, INERT boundary that represents and CLOSES the outcome of a
// REAL, ALREADY-VERIFIED execution performed through the existing governed runtime (F84). It
// answers the single mission question (§0/§1):
//
//   "How does KelyOS formally represent, persist, reconstruct and expose the outcome/closure
//    of a VERIFIED execution WITHOUT triggering another decision or another execution?"
//
// Chain position (F85 §5 / §31 doctrine):
//   F84 REAL EXECUTION -> VERIFICATION -> EXECUTION PROOF -> F85 OUTCOME / CLOSURE -> STOP
//
// ABSOLUTE DOCTRINE (F85 §2) — this type makes the distinction observable, never collapsed:
//   AUTHORIZED != EXECUTED.  EXECUTED != VERIFIED.  VERIFIED != AUTONOMOUS.
//   EXECUTION PROOF != EXECUTION OUTCOME != COGNITIVE DECISION != AUTONOMY.
// The outcome is a CONSUMER of an already verified execution. It:
//   - NEVER authorizes execution, NEVER executes tools, NEVER calls runAgent/runOrchestration,
//   - NEVER calls the planner or an LLM, NEVER creates a new AgentRun, NEVER creates a runtime,
//   - NEVER upgrades an execution state, NEVER converts DENIED / REQUIRES_APPROVAL into a
//     successful outcome, NEVER produces a new objective/plan/authorization/execution (that would
//     be autonomy — OUT OF SCOPE §2/§15/§16).
//
// NO SECOND ANYTHING (§8/§9/§20/§21): this module owns NO store, NO executor, NO governor, NO
// gateway, NO proof authority, NO verification authority, NO hash authority. It REUSES:
//   - the ONE hash authority (`hashContent`, F18) — the outcome fingerprint COMPOSES the existing
//     run/proof/verification/binding hashes; it never re-hashes a semantic object a second time
//     with a new strategy (§9, HASH_AUTHORITIES_AFTER = 0);
//   - the ONE proof authority (`deriveExecutionProof` in execution-spine, consumed via F84);
//   - the ONE verification authority (`verifyRun`/`AgentVerification`, F58, consumed via F84).
// It is PURE S3: no IO, no clock, no model, no provider, no agent runtime, no tool plane.

import { hashContent } from "./context.js";
import type { AgentVerification } from "./agent.js";
import type { ExecutionProof } from "./index.js";

/** The outcome contract version (stamped for forward compatibility). */
export const EXECUTION_OUTCOME_VERSION = "f85.1" as const;

/** The record discriminator for a durable execution-outcome closure (a vertical-as-run
 *  recordType — exactly like "agentRun"/"memory"/"project" — NO new table, NO new store). */
export const EXECUTION_OUTCOME_RECORD_TYPE = "executionOutcome" as const;

/**
 * The closure VERDICT vocabulary. It reuses the EXISTING verified/successful terminology of the
 * governed runtime (§11: the real F84 verification result) — there is NO new status enum. A
 * VERIFIED_SUCCESS outcome is emitted ONLY when the existing verification says `verified===true`
 * AND the existing proof is finalized/COMPLETED. Everything else is NOT_VERIFIED (fail-closed).
 */
export const EXECUTION_OUTCOME_STATES = ["VERIFIED_SUCCESS", "NOT_VERIFIED"] as const;
export type ExecutionOutcomeState = (typeof EXECUTION_OUTCOME_STATES)[number];

/** Provenance of the closure — CLOCK-FREE source markers so the identity is deterministic (§7). */
export interface ExecutionOutcomeProvenance {
  readonly source: "F84.VerifiedExecution";
  readonly derivedFrom: "AgentRun+ExecutionProof+AgentVerification";
  readonly noLlmUsed: true;
  readonly noNewAgentRun: true;
}

/**
 * The single, inert EXECUTION OUTCOME / CLOSURE. It is derived ONLY from an already executed +
 * VERIFIED F84 run and preserves the integrity bindings (tenant / objective / plan / candidate /
 * authorization) WITHOUT re-deciding them. It has NO authorization, NO execution result, NO new
 * objective/plan, NO tool call, NO decision field — it is a terminal closure projection.
 */
export interface ExecutionOutcome {
  /** content-bound id `execution_outcome_<hashContent(core)>` (deterministic, no clock). */
  outcomeId: string;
  version: string;
  /** the authoritative tenant — copied ONLY from the trusted run/proof, never LLM/tool/client (§10). */
  tenantId: string;
  /** the ONE executed run this closure is about — a REFERENCE, never a duplicate AgentRun (§5). */
  agentRunId: string;
  traceId: string;
  /** integrity bindings preserved from the upstream chain (identity linkage, never re-decided). */
  authorizationId: string;
  candidateId: string;
  acceptedPlanId: string;
  objectiveHash: string;
  /** the governed execution run the EXISTING ExecutionProof was derived from (§8/§20). */
  proofRunId: string;
  /** closure verdict — reuses the existing verified/successful vocabulary (§11). */
  state: ExecutionOutcomeState;
  /** VERBATIM evidence mirrored from the existing verification + proof (never manufactured). */
  verified: boolean;
  finalized: boolean;
  statusCompleted: boolean;
  allStepsCompleted: boolean;
  provenance: ExecutionOutcomeProvenance;
  /** structural marker: this is an OUTCOME CLOSURE, NOT a proof, NOT a run, NOT a decision. */
  representation: "EXECUTION_OUTCOME";
  /** COMPOSED from EXISTING fingerprints (no new hash authority — §9). */
  outcomeHash: string;
  /** durable stamp (caller-supplied clock only — never read by an inert boundary for identity). */
  createdAt: string;
}

/** Fail-closed outcome result. `outcome` is null on any refusal — never a fabricated closure. */
export interface ExecutionOutcomeResult {
  readonly ok: boolean;
  readonly outcome: ExecutionOutcome | null;
  readonly errors: readonly string[];
}

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/** The canonical outcome core (excludes the derived id + hash). */
function outcomeCore(o: Omit<ExecutionOutcome, "outcomeId" | "outcomeHash">): unknown {
  return {
    version: o.version,
    tenantId: o.tenantId,
    agentRunId: o.agentRunId,
    traceId: o.traceId,
    authorizationId: o.authorizationId,
    candidateId: o.candidateId,
    acceptedPlanId: o.acceptedPlanId,
    objectiveHash: o.objectiveHash,
    proofRunId: o.proofRunId,
    state: o.state,
    verified: o.verified,
    finalized: o.finalized,
    statusCompleted: o.statusCompleted,
    allStepsCompleted: o.allStepsCompleted,
    provenance: {
      source: o.provenance.source,
      derivedFrom: o.provenance.derivedFrom,
      noLlmUsed: o.provenance.noLlmUsed,
      noNewAgentRun: o.provenance.noNewAgentRun,
    },
    representation: o.representation,
    createdAt: o.createdAt,
  };
}

/** The ONE outcome fingerprint — REUSES the single hashContent authority (never a second hash). */
export function computeExecutionOutcomeHash(o: Omit<ExecutionOutcome, "outcomeId" | "outcomeHash">): string {
  return hashContent(outcomeCore(o));
}

/** Deterministic, content-bound outcome id. Pure, time-independent. */
export function deriveExecutionOutcomeId(o: Omit<ExecutionOutcome, "outcomeId" | "outcomeHash">): string {
  return `execution_outcome_${computeExecutionOutcomeHash(o).slice(0, 24)}`;
}

/**
 * Fail-closed structural validation of an outcome (§7). It asserts the inert closure shape AND
 * the semantic floor: a VERIFIED_SUCCESS closure is IMPOSSIBLE unless the mirrored evidence
 * (verified / finalized / statusCompleted / allStepsCompleted) is genuinely all true — so no
 * tampered/manufactured successful outcome can pass validation.
 */
export function validateExecutionOutcome(x: unknown): { ok: boolean; errors: readonly string[] } {
  const errors: string[] = [];
  if (!x || typeof x !== "object" || Array.isArray(x)) return { ok: false, errors: ["INVALID_OUTCOME: object required"] };
  const o = x as Partial<ExecutionOutcome>;
  if (!isNonEmpty(o.outcomeId)) errors.push("INVALID_OUTCOME: outcomeId is required");
  if (o.version !== EXECUTION_OUTCOME_VERSION) errors.push("INVALID_OUTCOME: version mismatch");
  if (!isNonEmpty(o.tenantId)) errors.push("INVALID_OUTCOME: tenantId is required");
  if (!isNonEmpty(o.agentRunId)) errors.push("INVALID_OUTCOME: agentRunId is required");
  if (!isNonEmpty(o.traceId)) errors.push("INVALID_OUTCOME: traceId is required");
  if (!isNonEmpty(o.authorizationId)) errors.push("INVALID_OUTCOME: authorizationId is required");
  if (!isNonEmpty(o.candidateId)) errors.push("INVALID_OUTCOME: candidateId is required");
  if (!isNonEmpty(o.proofRunId)) errors.push("INVALID_OUTCOME: proofRunId is required");
  if (!(EXECUTION_OUTCOME_STATES as readonly string[]).includes(String(o.state))) errors.push("INVALID_OUTCOME: state must be a known vocabulary");
  if (o.representation !== "EXECUTION_OUTCOME") errors.push("INVALID_OUTCOME: representation must be EXECUTION_OUTCOME");
  if (!o.provenance || o.provenance.source !== "F84.VerifiedExecution" || o.provenance.noLlmUsed !== true || o.provenance.noNewAgentRun !== true) {
    errors.push("INVALID_OUTCOME: provenance must be an F84 no-LLM / no-new-AgentRun closure");
  }
  if (typeof o.verified !== "boolean" || typeof o.finalized !== "boolean" || typeof o.statusCompleted !== "boolean" || typeof o.allStepsCompleted !== "boolean") {
    errors.push("INVALID_OUTCOME: mirrored evidence flags must be boolean");
  }
  // semantic floor: a VERIFIED_SUCCESS closure requires ALL mirrored evidence true.
  if (o.state === "VERIFIED_SUCCESS" && !(o.verified && o.finalized && o.statusCompleted && o.allStepsCompleted)) {
    errors.push("INVALID_OUTCOME: VERIFIED_SUCCESS requires genuinely verified+finalized+completed evidence (never manufactured)");
  }
  if (o.outcomeHash !== computeExecutionOutcomeHash(o as Omit<ExecutionOutcome, "outcomeId" | "outcomeHash">)) {
    errors.push("INVALID_OUTCOME: outcomeHash does not reconstruct from the canonical content (tampered)");
  }
  if (o.outcomeId !== deriveExecutionOutcomeId(o as Omit<ExecutionOutcome, "outcomeId" | "outcomeHash">)) {
    errors.push("INVALID_OUTCOME: outcomeId does not reconstruct from the canonical content (tampered)");
  }
  return { ok: errors.length === 0, errors };
}

/**
 * THE F85 CLOSURE PRODUCER (pure, deterministic, §7). Given the EXISTING run reference + the
 * EXISTING ExecutionProof + the EXISTING AgentVerification (all consumed from F84), it COMPOSES
 * an inert ExecutionOutcome. It NEVER re-runs, NEVER re-verifies, NEVER re-authorizes; it only
 * projects the already-computed evidence into a closure. The state is `VERIFIED_SUCCESS` ONLY when
 * the existing verification/proof genuinely say so; otherwise `NOT_VERIFIED` (fail-closed).
 *
 * `verified` / `finalized` / `statusCompleted` / `allStepsCompleted` are read VERBATIM from the
 * EXISTING authorities — never manufactured from "tool returned" / "HTTP 200" / "did not throw" /
 * "AgentRun exists" (§11). No new proof, no new verification, no new hash strategy (§8/§9/§20).
 */
export function projectExecutionOutcome(args: {
  tenantId: string;
  agentRunId: string;
  traceId: string;
  authorizationId: string;
  candidateId: string;
  acceptedPlanId: string;
  objectiveHash: string;
  proof: ExecutionProof | null;
  verification: AgentVerification | null;
  createdAt: string;
}): ExecutionOutcome {
  const verified = args.verification?.verified === true;
  const finalized = args.proof?.finalized === true;
  const statusCompleted = args.proof?.status === "COMPLETED";
  const allStepsCompleted = args.verification?.checks.allStepsCompleted === true;
  const okClosure = verified && finalized && statusCompleted && allStepsCompleted;

  const core: Omit<ExecutionOutcome, "outcomeId" | "outcomeHash"> = {
    version: EXECUTION_OUTCOME_VERSION,
    tenantId: args.tenantId,
    agentRunId: args.agentRunId,
    traceId: args.traceId,
    authorizationId: args.authorizationId,
    candidateId: args.candidateId,
    acceptedPlanId: args.acceptedPlanId,
    objectiveHash: args.objectiveHash,
    proofRunId: args.proof?.runId ?? "",
    state: okClosure ? "VERIFIED_SUCCESS" : "NOT_VERIFIED",
    verified,
    finalized,
    statusCompleted,
    allStepsCompleted,
    provenance: { source: "F84.VerifiedExecution", derivedFrom: "AgentRun+ExecutionProof+AgentVerification", noLlmUsed: true, noNewAgentRun: true },
    representation: "EXECUTION_OUTCOME",
    createdAt: args.createdAt,
  };
  const outcome: ExecutionOutcome = {
    ...core,
    outcomeId: deriveExecutionOutcomeId(core),
    outcomeHash: computeExecutionOutcomeHash(core),
  };
  return outcome;
}

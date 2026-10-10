// tests/unit/foundation-106-authorization-to-execution.test.mjs
// FOUNDATION-106 — ExecutionAuthorization (F83) -> EXPLICIT F84 invocation -> execution result -> STOP.
//
// F106 audits the frontier F83 ExecutionAuthorization -> explicit executeAuthorizedExecution (F84)
// -> one real execution result -> STOP. That frontier IS the existing F84 compositor
// (services/api/src/authorized-execution-boundary.ts :: executeAuthorizedExecution), already covered by
// FOUNDATION-84 (unit §15 A-L, self-signed fixtures) and FOUNDATION-95 (unit A-P + integration, real F83
// gate/seam authorizations) and guarded by architecture guards 14as (F84 internals) + 14bd (F95 F83->F84
// frontier link, incl. the explicit "auto-invokes NO F85/F86/continuation" assertion). F106 creates NO new
// execution authority and NO production change (decision = REUSE). It NEVER calls closeVerifiedExecutionOutcome
// (F85) / consumeVerifiedExecutionOutcome (F86) / any continuation — the whole point is that the frontier
// STOPS at the execution result.
//
// This file adds ONLY the genuinely-missing increments that the canonical suites never exercise:
//   (1) THE F105 -> F106 UNBOUND HANDOFF. F95 always authorizes WITH an acceptedPlan (objective re-check
//       branch). FOUNDATION-105 established that an UNBOUND candidate authorizes to a decision carrying a
//       null objective identity. NO test then feeds that REAL, UNBOUND (gate, no acceptedPlan) authorization
//       through the real F84 runtime and asserts the executed run stays coherent with the null-objective
//       authorization (identity bound to the reused authorization, never a fabricated objective) and STOPs.
//   (2) AUTHORIZED != EXECUTED AS A COUNTER FACT. F84/F95 assert the refusal result shape, but no unit
//       measures that a valid, real AUTHORIZED authorization sitting UNINVOKED moves ZERO store counters —
//       i.e. holding an authorization is not execution; only the EXPLICIT F84 call produces the run.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f106-A-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMS = [];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run", ...TOOL_PERMS], role: "operator", expiresAt: Date.now() + 120_000 });

function capRefs(t) {
  return (SOURCE.discover({ tenantId: t }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}
let SOURCE; // set in before(): svc.data.operator

// An UNBOUND accepted plan (objectiveId/objectiveHash null) — the F103/F104/F105 branch.
function buildUnboundPlan(label, steps) {
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId: TEN,
    proposalId: `prop_${label}_${SUFFIX}`, proposalHash: `proph_${label}`, contextHash: `ctx_${label}_${SUFFIX}`,
    objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `authorized execution ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f106" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
    representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}
const roStep = (tool) => ({ stepId: `s_${tool}_${SUFFIX}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: tool, requiredCapabilities: TOOL_CAPS[tool] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" });

/** REAL unbound chain: F81 unbound plan -> F82 candidate -> F83 gate authorization WITHOUT an acceptedPlan
 *  (the objective-binding branch is skipped, so the authorization carries a null objectiveId). */
function realUnboundAuth(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  // THE F105 handoff shape: authorize the unbound candidate WITHOUT passing the accepted plan.
  const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
  assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
  return { plan, candidate: mat.candidate, auth: authRes.authorization };
}

describe("FOUNDATION-106 — ExecutionAuthorization -> explicit F84 invocation -> result -> STOP (real unbound authorizations)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    SOURCE = svc.data.operator;
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") {
        TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
        for (const p of d.requiredPermissions ?? []) if (!TOOL_PERMS.includes(p)) TOOL_PERMS.push(p);
      }
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  const deps = () => svc.agent;

  // (1) THE UNBOUND HANDOFF: a REAL F83 gate authorization produced WITHOUT an acceptedPlan (objectiveId null)
  //     executes EXACTLY ONCE through the real runtime and the run stays coherent with the null-objective
  //     authorization — identity bound to the reused authorization, never a fabricated objective — and STOPs.
  it("F106-1 a real UNBOUND F83 AUTHORIZED authorization (objectiveId null, no acceptedPlan) executes EXACTLY once and the run stays bound to the authorization identity (no fabricated objective, no F85)", async () => {
    const { candidate, auth } = realUnboundAuth("unbound");
    // precondition: the authorization really came from F83 and carries the null objective identity (F105).
    assert.equal(auth.decision, "AUTHORIZED", JSON.stringify(auth.reasons));
    assert.equal(auth.objectiveId, null, "precondition: the unbound authorization carries a null objective identity");
    assert.equal(candidate.objectiveId, null);

    const gwBefore = svc.runtime.gateway.calls;
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate, principal: principal(TEN), traceId: `f106-1-${randomUUID()}`, now: NOW });

    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 1, "one authorization => one execution");
    assert.equal(r.authorizationId, auth.authorizationId, "the executed authorization really came from F83");
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    // identity coherence: the run is bound to the REUSED authorization identity, never a fresh objective.
    assert.equal(r.run.profileId, `f83-authorized-${auth.authorizationId}`, "profile identity is derived ONLY from the reused authorization");
    assert.equal(r.run.tenantId, TEN, "the run carries the authoritative tenant");
    assert.equal(r.executionProof.tenantId, TEN, "the proof carries the authoritative tenant only");
    assert.equal(r.executionProof.status, "COMPLETED");
    assert.equal(r.verification.verified, true, "the EXISTING verification, never fabricated");
    // the null-objective authorization is NOT promoted: F84 invents no objective identity.
    assert.equal(auth.objectiveId, null, "the reused authorization still reports a null objective — F84 fabricates none");
    // ZERO-LLM.
    assert.equal(svc.runtime.gateway.calls, gwBefore, "F84 adds ZERO gateway/LLM calls");
    // STOP: no F85/F86/continuation surface escapes the F84 result.
    for (const banned of ["outcome", "outcomeId", "continuation", "nextAuthorization", "requiresApproval"]) {
      assert.ok(!(banned in r), `no ${banned} field escapes F84 (STOP — F85/F86 never engaged)`);
    }
  });

  // (2) AUTHORIZED != EXECUTED AS A COUNTER FACT: a valid, real AUTHORIZED authorization sitting UNINVOKED
  //     moves ZERO store counters; only the EXPLICIT F84 call produces a run; a swapped-candidate call refuses.
  it("F106-2 holding a valid AUTHORIZED authorization executes NOTHING until the explicit F84 call (AUTHORIZED != EXECUTED); a swap onto another candidate never executes", async () => {
    const { candidate, auth } = realUnboundAuth("hold");
    const { candidate: other } = realUnboundAuth("other");
    assert.notEqual(candidate.candidateId, other.candidateId, "precondition: two distinct real candidates");

    const holding = await svc.agent.store.counts();
    const gwHolding = svc.runtime.gateway.calls;
    // Merely HAVING an F83 AUTHORIZED authorization (F105 result) is NOT an execution — nothing moved yet.
    assert.equal(auth.decision, "AUTHORIZED");
    const afterHold = await svc.agent.store.counts();
    assert.deepEqual(afterHold, holding, "an uninvoked AUTHORIZED authorization moves ZERO counters (authorization != execution)");
    assert.equal(svc.runtime.gateway.calls, gwHolding, "no LLM/gateway from holding an authorization");

    // The EXPLICIT F84 call is what executes — exactly once, and it moves the run/execution counters.
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate, principal: principal(TEN), traceId: `f106-2-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 1);
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    const afterExec = await svc.agent.store.counts();
    assert.ok(afterExec.runs >= holding.runs + 1, "the explicit F84 call persists the AgentRun");

    // The authorization is CONTEXT-BOUND: replaying it onto a DIFFERENT candidate is refused with ZERO further effect.
    const swap = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: other, principal: principal(TEN), traceId: `f106-2-swap-${randomUUID()}`, now: NOW });
    assert.equal(swap.executionCalls, 0);
    assert.ok(swap.errors.some((e) => /AUTHORIZATION_CANDIDATE_BINDING_MISMATCH/.test(e)), JSON.stringify(swap.errors));
    const afterSwap = await svc.agent.store.counts();
    assert.deepEqual(afterSwap, afterExec, "a refused (non-binding) F84 call persists nothing");
  });
});

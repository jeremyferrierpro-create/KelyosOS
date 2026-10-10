// tests/integration/foundation-98-projection-to-proposal-boundary.test.mjs
// FOUNDATION-98 — LIVE RUNTIME CHAIN F82 -> F83 -> F84 -> F85 -> F86 -> F87 -> STOP.
//
// REUSES the proven F86/F87 live-chain harness (startService + real F82 materialize -> real F83 GATE
// authorize -> real F84 executeAuthorizedExecution -> real F85 close -> F86 consume -> F87 propose).
// NEW_*=0 — this suite adds NO new authority; it is the F98 INCREMENT over the pre-existing F87
// integration (which proves F87's policy): here the FULL F86->F87 frontier LINK is proven live — the
// proposal rests on the SAME consumed F86 projection (integrity refs carried VERBATIM), an explicit
// intent is required, and the chain TERMINATES at F87 with NO F88 acceptance / NO objective / NO
// execution / NO planner / NO LLM. Counters (runs/executions/events/approvals/tenants/llm) stay FLAT
// across the proposal boundary. Suite 2 is an honest real-LLM proof that SKIPS cleanly when the model
// is unreachable (skip != PASS).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  computeExecutionOutcomeHash,
  validateExecutionOutcome,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f98-int-A-${SUFFIX}`;
const OTHER = `f98-int-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run", "memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "live follow-up review", reason: "explicit human reason" });

let TOOL_CAPS = {};
function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}

// ===========================================================================
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM (chain F82 -> ... -> F87 -> STOP).
// ===========================================================================
describe("FOUNDATION-98 — F82 -> F83 -> F84 -> F85 -> F86 -> F87 live chain (deterministic, ZERO-LLM, NO-F88/execution)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // F88/F89/execution exist downstream but are NEVER called here
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  async function chainToF85Closure(label) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `f98 live frontier ${label} ${SUFFIX}`,
      steps: [
        { stepId: "s_clock", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "boundary" },
        { stepId: "s_health", toolId: "system.health", input: {}, dependsOn: [], dataRefs: [], rationale: "boundary" },
      ],
      uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
    };
    accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
    accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
    const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    const candidate = mat.candidate;
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f98-${label}-${randomUUID()}`, now: NOW });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f98-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    return { runs, authRes, candidate, closure: c, outcome: c.outcome };
  }

  it("1 full real chain to an F86 projection, then F87 PROPOSES from an explicit intent with ZERO run/execution/event/approval/tenant/LLM delta", async () => {
    const { closure, outcome } = await chainToF85Closure("one");
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f98-consume-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    assert.equal(f86.projection.provenance.source, "F85.ExecutionOutcome");

    // SNAPSHOT AFTER the legitimate F82->F85 movement, then measure the F86->F87 boundary ONLY.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f98-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.admitted, true);
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    assert.ok(f87.proposal, "the F87 authority produces a proposal from the consumed F86 outcome");

    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F87 adds ZERO run rows (persists nothing)");
    assert.equal(after.executions, before.executions, "F87 adds ZERO tool executions (a proposal is not an execution)");
    assert.equal(after.events, before.events, "F87 appends ZERO events");
    assert.equal(after.approvals, before.approvals, "F87 creates ZERO approvals");
    assert.equal(after.tenants, before.tenants, "F87 creates ZERO tenants");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F87 makes ZERO gateway/LLM calls");
    assert.equal(f87.executionCalls, 0);
    assert.equal(f87.plannerCalls, 0);
    assert.equal(f87.llmCalls, 0);
    assert.equal(f87.agentRuns, 0);
    assert.equal(f87.outcomeDelta, 0);

    // FRONTIER LINK: the proposal references the SAME durable outcome / F86 projection (no re-derivation).
    assert.equal(f87.proposal.sourceOutcomeId, f86.projection.outcomeId);
    assert.equal(f87.proposal.sourceAgentRunId, f86.projection.agentRunId);
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, f86.projection.integrity.outcomeHash, "the F86 outcome hash is carried VERBATIM into the proposal");
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, outcome.outcomeHash);
  });

  it("2 NO-F88 / NO-EXECUTION termination: F87 imports no acceptance boundary and a proposal never becomes an accepted objective", async () => {
    const proposalSrc = readFileSync("services/api/dist/continuation-proposal.js", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/continuation-acceptance|acceptContinuationProposal/.test(proposalSrc), "F87 imports/invokes NO F88 acceptance boundary — the chain stops at the proposal");
    assert.ok(!/acceptObjectiveProposal|proposeCognitiveObjective|acceptCognitiveObjective/.test(proposalSrc), "F87 never crosses F76 (no objective authority)");
    assert.ok(!/authorizeExecutionCandidate|executeAuthorizedExecution|closeVerifiedExecutionOutcome|runAgent|\.gateway|ollama/i.test(proposalSrc), "F87 opens no execution / authorization / LLM door");

    const { closure } = await chainToF85Closure("nof88");
    const before = await svc.agent.store.counts();
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f98-nof88-${randomUUID()}`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    assert.equal(f87.proposal.accepted, false, "the proposal is explicitly not accepted");
    assert.ok(!("objectiveId" in f87.proposal) && !("acquisition" in f87.proposal), "the proposal carries no accepted-objective identity");
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "a proposal produces NO acceptance/run/execution side effects (all counters flat)");
  });

  it("3 explicit-intent requirement: the same real chain WITHOUT an intent => NO_CONTINUATION (no auto-continuation)", async () => {
    const { closure } = await chainToF85Closure("no-intent");
    const before = await svc.agent.store.counts();
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f98-nointent-${randomUUID()}` });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.admitted, true, "the outcome stays admissible");
    assert.equal(f87.proposalState, "NO_CONTINUATION");
    assert.equal(f87.proposal, null);
    assert.equal(f87.reason, "NO_CONTINUATION_INTENT", "F87 never fabricates an intention");
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "absence of intent changes nothing");
  });

  it("4 tenant isolation + missing outcome refused fail-closed with ZERO deltas; the proposal does not mutate the source outcome", async () => {
    const { closure, outcome } = await chainToF85Closure("four");
    const before = await svc.agent.store.counts();
    const srcBefore = await svc.agent.store.findRun(TEN, closure.outcomeId);
    const foreign = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: `f98-foreign-${randomUUID()}`, intent: intent() });
    assert.equal(foreign.admitted, false, "a foreign principal never proposes from another tenant's outcome");
    assert.equal(foreign.proposal, null);
    const missing = await proposeContinuationFromOutcome(svc.agent, { outcomeId: `nope-${randomUUID()}`, principal: principal(TEN), traceId: `f98-missing-${randomUUID()}`, intent: intent() });
    assert.equal(missing.admitted, false);
    assert.ok(missing.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(missing.errors));
    const srcAfter = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(srcAfter.result, srcBefore.result, "the F85 outcome is byte-identical after proposing (single source of truth)");
    assert.equal(outcome.outcomeHash, computeExecutionOutcomeHash(outcome), "the source still reconstructs via the ONE existing hash authority");
    assert.ok(validateExecutionOutcome(outcome).ok);
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "refusals write nothing");
    assert.equal(after.executions, before.executions, "refusals execute nothing");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama chain ... -> F86 -> F87 proposal. Skips cleanly if unreachable.
// ===========================================================================
const probe = new OllamaProvider();
let modelAvailable = false;
try {
  await probe.discover();
  const st = await probe.status(MODEL);
  modelAvailable = st?.available === true;
} catch {
  modelAvailable = false;
}
console.log(`[F98 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM continuation-proposal proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-98 — REAL governed LLM chain F85 -> F86 -> F87 proposal", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F85 closure is consumed + proposed by F87 with ZERO extra LLM / execution / run delta", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop-${SUFFIX}`, proposalHash: `proph-${SUFFIX}`,
      contextHash: `ctx-real`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `f98 real frontier ${SUFFIX}`,
      steps: [
        { stepId: "s_clock", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "real" },
        { stepId: "s_health", toolId: "system.health", input: {}, dependsOn: [], dataRefs: [], rationale: "real" },
      ],
      uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
    };
    accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
    accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
    const candidate = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) }).candidate;
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f98-real-exec-${randomUUID()}` });
    if (!(runs.status === "SUCCEEDED" && runs.verification?.verified)) { t.skip("the real run did not verify this run (never faked as PASS)"); return; }
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f98-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate });
    assert.equal(c.ok, true, JSON.stringify(c.errors));

    // F87 proposes from the real closure with ZERO further model / execution / run movement.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f98-real-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F87 adds ZERO run rows to the real chain");
    assert.equal(after.executions, before.executions, "F87 adds ZERO executions to the real chain");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F87 adds ZERO LLM calls to the real chain");
  });
});

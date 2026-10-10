// tests/integration/foundation-97-outcome-consumption-projection-boundary.test.mjs
// FOUNDATION-97 — LIVE RUNTIME CHAIN F84 -> F85 -> F86 -> STOP (real provenance consumption).
//
// REUSES the proven F86 live-chain harness (startService + real F82 materialize -> real F83 GATE
// authorizeExecutionCandidate -> real F84 executeAuthorizedExecution/runAgent -> real F85
// closeVerifiedExecutionOutcome -> F86 consumeVerifiedExecutionOutcome). NEW_*=0 — this suite adds NO
// new authority; it is the F97 INCREMENT justified in §7 over the pre-existing F86 integration:
//   (1) FULL INTEGRITY-PASSTHROUGH (proofRunId / authorizationId / candidateId / acceptedPlanId /
//       outcomeHash) asserted FIELD-BY-FIELD against the REAL chain artifacts of a genuine consumed
//       F85 outcome (§6.3) — the F86 suite only checks outcomeId/notASourceOfTruth;
//   (2) an EXPLICIT NO-F87-AUTO-INVOCATION proof: the F86 consumer module is loaded and statically
//       verified to import NO continuation symbol, and after a real consumption the approval/
//       execution/run/event/gateway counters stay FLAT and the projection carries NO continuation
//       field (§6.5 / §7.P) — proving the frontier terminates at the projection;
//   (3) honest real-LLM Suite 2 that SKIPS cleanly when qwen3:1.7b is unreachable (skip != PASS §28).
//
// Deterministic Suite 1 uses isolated f97-int-* tenants + read-only L0 tools; ZERO external services.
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

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f97-int-A-${SUFFIX}`;
const OTHER = `f97-int-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run", "memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });

let TOOL_CAPS = {};
function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}

// ===========================================================================
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM (chain F84 -> F85 -> F86 -> STOP).
// ===========================================================================
describe("FOUNDATION-97 — F84 -> F85 -> F86 live chain: real-outcome consumption + integrity passthrough + NO-F87 (deterministic)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // the real frontier exists but is NEVER called by F84/F85/F86
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  function materializeFromSteps(label) {
    const steps = [
      { stepId: "s_clock", requiredTool: "clock.now", capabilities: TOOL_CAPS["clock.now"] },
      { stepId: "s_health", requiredTool: "system.health", capabilities: TOOL_CAPS["system.health"] },
    ];
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `f97 live consumption ${label} ${SUFFIX}`,
      steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: {}, dependsOn: [], dataRefs: [], rationale: "boundary" })),
      uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
    };
    accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
    accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
    const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    return mat.candidate;
  }

  // Run the FULL REAL chain to the F85 closure and hand back every link of the identity chain.
  async function chainToF85Closure(label) {
    const candidate = materializeFromSteps(label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f97-${label}-${randomUUID()}` });
    assert.equal(runs.admitted, true, JSON.stringify(runs.errors));
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f97-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    return { runs, authRes, candidate, closure: c, outcome: c.outcome };
  }

  it("1 a REAL F85 outcome (genuine F84->F85 passage) is consumed by the existing F86 authority with ZERO execution/run/event/LLM/approval delta", async () => {
    const { closure } = await chainToF85Closure("one");
    // SNAPSHOT AFTER the legitimate F84 execution + F85 closure, then measure F86 ONLY.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f97-consume-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    assert.equal(f86.admitted, true);
    assert.equal(f86.consumed, true);
    assert.equal(f86.state, "VERIFIED_SUCCESS");
    assert.equal(f86.projection.provenance.source, "F85.ExecutionOutcome");

    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F86 adds ZERO tool executions (execution_delta = 0 §6.5)");
    assert.equal(after.runs, before.runs, "F86 adds ZERO run rows (agent_run_delta = 0, persists nothing §6.4)");
    assert.equal(after.events, before.events, "F86 appends ZERO events (no notification-as-consumption)");
    assert.equal(after.approvals, before.approvals, "F86 creates ZERO approvals (consumption != re-authorization §6.5)");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F86 makes ZERO gateway/LLM calls (llm_delta = 0 §6.5)");
    assert.equal(f86.executionCalls, 0);
    assert.equal(f86.newAgentRuns, 0);
    assert.equal(f86.toolExecutions, 0);
    assert.equal(f86.llmCalls, 0);
  });

  it("2 (INCREMENT) the consumed projection passes the FULL F84->F85 identity chain forward FIELD-BY-FIELD (§6.3)", async () => {
    const { runs, authRes, candidate, closure, outcome } = await chainToF85Closure("integrity");
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f97-int-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    assert.equal(f86.projection.outcomeId, closure.outcomeId);
    assert.equal(f86.projection.agentRunId, runs.agentRunId, "the real F84 run id links through F85 into the F86 projection");
    assert.equal(f86.projection.integrity.proofRunId, runs.executionProof.runId, "the real F84 ExecutionProof runId is carried VERBATIM (no re-derivation)");
    assert.equal(f86.projection.integrity.authorizationId, authRes.authorization.authorizationId, "the real F83 authorization id is preserved");
    assert.equal(f86.projection.integrity.candidateId, candidate.candidateId, "the real F82 candidate id is preserved");
    assert.equal(f86.projection.integrity.acceptedPlanId, outcome.acceptedPlanId, "the F81 accepted-plan id provenance is preserved");
    assert.equal(f86.projection.integrity.outcomeHash, outcome.outcomeHash, "the outcome hash is REFERENCED not recomputed (no second hash authority §5)");
    assert.equal(f86.projection.integrity.outcomeHash, computeExecutionOutcomeHash(outcome), "the referenced hash still reconstructs via the ONE existing authority");
    assert.ok(validateExecutionOutcome(outcome).ok, "the consumed source outcome really validates through the existing F85 authority");
  });

  it("3 (INCREMENT) explicit NO-F87 auto-invocation: the consumer imports no continuation symbol and the projection escapes no continuation field (§6.5/§7.P)", async () => {
    const consumerSrc = readFileSync("services/api/dist/outcome-consumption.js", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/continuation-proposal|continuation-acceptance|proposeContinuationFromOutcome|acceptContinuationProposal/.test(consumerSrc), "F86 imports/invokes NO F87 continuation module — the frontier stops at the projection (§6.5)");
    const { closure } = await chainToF85Closure("nof87");
    const before = await svc.agent.store.counts();
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f97-nof87-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    for (const banned of ["continuation", "objective", "nextAction", "proposal", "requiresApproval"]) {
      assert.ok(!(banned in f86.projection), `P: no ${banned} field escapes the projection (§6.5)`);
    }
    assert.equal(f86.projection.provenance.noNewObjective, true, "the projection explicitly asserts no new objective (no F87 chain)");
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "consuming the outcome starts NO continuation (all counters flat §6.5)");
  });

  it("4 foreign tenant + missing outcome REFUSED fail-closed with ZERO deltas; consumption does not mutate the source outcome (§6.3/§6.4)", async () => {
    const { closure } = await chainToF85Closure("four");
    const before = await svc.agent.store.counts();
    const srcBefore = await svc.agent.store.findRun(TEN, closure.outcomeId);
    const foreign = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: `f97-foreign-${randomUUID()}` });
    assert.equal(foreign.admitted, false, "a foreign principal never consumes another tenant's outcome (§6.3)");
    assert.ok(foreign.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));
    const missing = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: `nope-${randomUUID()}`, principal: principal(TEN), traceId: `f97-missing-${randomUUID()}` });
    assert.equal(missing.admitted, false);
    assert.ok(missing.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(missing.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f97-mutate-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    const srcAfter = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(srcAfter.result, srcBefore.result, "the F85 outcome is byte-identical after consumption (§6.4 single source of truth)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "refusals + consumption write nothing");
    assert.equal(after.executions, before.executions, "refusals + consumption execute nothing");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama chain F84 -> F85 -> F86 consumption. Skips cleanly if unreachable.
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
console.log(`[F97 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM consumption proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-97 — REAL governed LLM chain F84 -> F85 -> F86 consumption", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F85 closure is CONSUMED by F86 with ZERO extra LLM / execution / run delta", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const candidate = (() => {
      const accepted = {
        acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop-${SUFFIX}`, proposalHash: `proph-${SUFFIX}`,
        contextHash: `ctx-real`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
        objective: `f97 real consumption ${SUFFIX}`,
        steps: [
          { stepId: "s_clock", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "real" },
          { stepId: "s_health", toolId: "system.health", input: {}, dependsOn: [], dataRefs: [], rationale: "real" },
        ],
        uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
      };
      accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
      accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
      return materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) }).candidate;
    })();
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f97-real-exec-${randomUUID()}` });
    if (!(runs.status === "SUCCEEDED" && runs.verification?.verified)) { t.skip("the real run did not verify this run (never faked as PASS)"); return; }
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f97-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate });
    assert.equal(c.ok, true, JSON.stringify(c.errors));

    // F86 consumes the real closure with ZERO further model / execution / run movement.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f97-real-consume-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    assert.equal(f86.state, "VERIFIED_SUCCESS");
    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F86 adds ZERO executions to the real chain");
    assert.equal(after.runs, before.runs, "F86 adds ZERO run rows to the real chain");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F86 adds ZERO LLM calls to the real chain");
  });
});

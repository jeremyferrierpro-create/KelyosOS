// tests/unit/foundation-108-outcome-to-projection-consumption.test.mjs
// FOUNDATION-108 — ExecutionOutcome closed by F85 -> EXPLICIT F86 invocation -> Outcome Projection / safe refusal -> STOP.
//
// F108 audits the frontier F85 ExecutionOutcome -> explicit consumeVerifiedExecutionOutcome (F86) -> one
// DERIVED, read-only ExecutionOutcomeProjection (or a fail-closed refusal) -> STOP. That frontier IS the existing
// F86 consumption/projection seam, already covered by FOUNDATION-86 (F86 unit) and FOUNDATION-97 (unit A-P over a
// REAL production chain F82->F83-GATE->F84->F85->F86) and guarded by architecture guards 14au (F86 internals) +
// 14bf (F85->F86 frontier LINK, incl. "exactly ONE F86 consumer", "the F85<->F86 link carries the identity chain
// FORWARD VERBATIM, no second hash", "F86 NEVER auto-invokes the F87 continuation", "F85 NEVER auto-consumes through
// F86", "no HTTP route reaches the consumer"). F108 creates NO new consumption/projection authority and NO
// production change (decision = REUSE). It NEVER calls the downstream F87 continuation proposal, F88 acceptance or
// F89 reasoning re-entry — the whole point is that the frontier STOPS at the projection.
//
// This file adds ONLY the genuinely-missing increments the canonical suites never isolate:
//   (1) THE F107 -> F108 SEAM HANDOFF. F97 authorizes through the F83 GATE (authorizeExecutionCandidate).
//       FOUNDATION-107 established the F83 SEAM (authorizeCandidate, UNBOUND objectiveId null) -> F84 -> explicit F85
//       closure. NO test then feeds THAT seam-produced, closure-backed outcome into the explicit F86 consumption and
//       asserts the projection carries the SEAM authorization provenance forward (never re-decided) and STOPs.
//   (2) CLOSED != CONSUMED AS A COUNTER FACT. F97 measures consumption is read-only, but no unit frames the
//       frontier handoff: after the F85 closure persists exactly ONE outcome run, the SEPARATE EXPLICIT F86 call
//       moves ZERO run/execution/approval/gateway/LLM counters and leaves the source outcome byte-identical — the
//       closure is not consumption; consumption is a distinct explicit act that persists nothing.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f108-A-${SUFFIX}`;
const OTHER = `f108-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };

let TOOL_CAPS = {};
let TOOL_PERMS = [];
let SOURCE;
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run", ...TOOL_PERMS], role: "operator", expiresAt: Date.now() + 120_000 });

function capRefs(t) {
  return (SOURCE.discover({ tenantId: t }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}
function buildUnboundPlan(label, steps) {
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId: TEN,
    proposalId: `prop_${label}_${SUFFIX}`, proposalHash: `proph_${label}`, contextHash: `ctx_${label}_${SUFFIX}`,
    objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `outcome projection ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f108" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
    representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}
const roStep = (tool) => ({ stepId: `s_${tool}_${SUFFIX}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: tool, requiredCapabilities: TOOL_CAPS[tool] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" });

// REAL UNBOUND chain to a CLOSED F85 outcome: F81 unbound plan -> F82 candidate -> F83 SEAM authorizeCandidate
// (objectiveId null) -> F84 executeAuthorizedExecution (verified run) -> explicit F85 closeVerifiedExecutionOutcome.
async function seamClosedOutcome(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const candidate = mat.candidate;
  const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
  assert.equal(auth.ok, true, JSON.stringify(auth.errors));
  assert.equal(auth.authorization.decision, "AUTHORIZED");
  assert.equal(auth.authorization.objectiveId, null, "precondition: the SEAM authorization carries the null objective identity (F105->F106->F107 branch)");
  const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f108-${label}-exec-${randomUUID()}`, now: NOW });
  assert.equal(exec.status, "SUCCEEDED", JSON.stringify(exec.run && exec.run.error));
  assert.equal(exec.verification.verified, true);
  assert.equal(exec.executionProof.status, "COMPLETED");
  const closure = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: principal(TEN), traceId: `f108-${label}-close-${randomUUID()}`, authorization: auth.authorization, candidate, now: NOW });
  assert.equal(closure.ok, true, JSON.stringify(closure.errors));
  assert.equal(closure.state, "VERIFIED_SUCCESS");
  return { exec, auth: auth.authorization, candidate, closure, outcome: closure.outcome };
}

let svc;

describe("FOUNDATION-108 — F85 outcome -> explicit F86 consumption -> ExecutionOutcomeProjection / refusal -> STOP (real seam closures)", () => {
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

  // (1) THE SEAM HANDOFF + (2) CLOSED != CONSUMED: an EXPLICIT F86 consumption of a seam-produced, F85-closed
  //     VERIFIED_SUCCESS outcome yields a DERIVED read-only projection that carries the SEAM authorization
  //     provenance forward verbatim, moves ZERO counters (a distinct explicit act that persists nothing), leaves
  //     the source byte-identical, and STOPs (no continuation / objective / next-action surface escapes).
  it("F108-1 an explicit F86 consumption of a real SEAM-closed VERIFIED_SUCCESS outcome projects it verbatim, moves ZERO counters (CLOSED != CONSUMED), preserves the source, and STOPs", async () => {
    const { exec, auth, closure, outcome } = await seamClosedOutcome("handoff");

    // CLOSED != CONSUMED: after the legitimate F85 closure the outcome run EXISTS; capture the post-closure baseline.
    const closed = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const srcBefore = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.ok(srcBefore && srcBefore.result.representation === "EXECUTION_OUTCOME", "the closed outcome is the durable frontier carrier");

    // THE audited explicit F86 invocation -> derived, read-only projection.
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f108-1-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    assert.equal(f86.admitted, true);
    assert.equal(f86.consumed, true);
    assert.equal(f86.state, "VERIFIED_SUCCESS", "the projection mirrors the canonical VERIFIED_SUCCESS VERBATIM, never upgraded");
    assert.equal(f86.verified, true);
    assert.equal(f86.outcomeId, closure.outcomeId);
    assert.equal(f86.executionCalls, 0, "F86 opens NO execution door");
    assert.equal(f86.newAgentRuns, 0, "F86 creates NO AgentRun");
    assert.equal(f86.toolExecutions, 0);
    assert.equal(f86.llmCalls, 0, "F86 makes ZERO LLM/planner calls");

    // frontier link: the projection passes the FULL F84->F85->F86 identity chain forward VERBATIM (SEAM provenance preserved).
    assert.equal(f86.projection.outcomeId, outcome.outcomeId);
    assert.equal(f86.projection.agentRunId, exec.agentRunId, "the exact F84 run id is preserved through F85 into the F86 view");
    assert.equal(f86.projection.integrity.proofRunId, exec.executionProof.runId, "the F84 ExecutionProof runId links forward (no re-derivation)");
    assert.equal(f86.projection.integrity.authorizationId, auth.authorizationId, "the F83 SEAM authorization provenance is preserved, never re-decided");
    assert.equal(f86.projection.integrity.outcomeHash, outcome.outcomeHash, "the outcome hash is REFERENCED, never recomputed (no second hash authority)");
    assert.equal(f86.projection.integrity.outcomeHash, computeExecutionOutcomeHash(outcome), "the referenced hash still reconstructs via the ONE existing authority");
    assert.equal(f86.projection.outcomeId, deriveExecutionOutcomeId(outcome), "the consumed id is the source content-addressed id");
    assert.equal(f86.projection.provenance.source, "F85.ExecutionOutcome", "the projection names its SINGLE source of truth");
    assert.equal(f86.projection.provenance.notASourceOfTruth, true, "the projection stays subordinate to the F85 outcome");

    // honest two-sided effect: consumption is a SEPARATE explicit act that persists NOTHING and re-runs nothing.
    const afterConsume = await svc.agent.store.counts();
    assert.deepEqual(afterConsume, closed, "consumption moves ZERO run/execution/event/approval rows (CLOSED != CONSUMED)");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "consumption adds ZERO gateway/LLM calls");
    const srcAfter = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(srcAfter.result, srcBefore.result, "the source outcome is byte-identical after consumption (single source of truth)");
    assert.equal(validateExecutionOutcome(srcAfter.result).ok, true, "the consumed source still validates (never corrupted by its consumer)");

    // STOP: the projection exposes no downstream continuation / objective / next-action surface.
    for (const banned of ["continuation", "objective", "nextAction", "proposal", "requiresApproval"]) {
      assert.ok(!(banned in f86.projection), `no ${banned} field escapes the projection (STOP — the frontier terminates here)`);
    }
    assert.equal(f86.projection.provenance.noNewObjective, true, "the projection asserts NO new objective (no F87 chain)");
  });

  // CLOSED != EXECUTED at the F86 door: a result merely EXECUTED by F84 (an AgentRun, never closed by F85) is NOT a
  // consumable outcome; a missing id is refused; a foreign tenant is refused. Each halt leaves the source untouched
  // and moves ZERO counters — an absent/unclosed/foreign outcome is never fabricated into a positive projection.
  it("F108-2 a merely-executed (unclosed) run, an unknown id and a foreign tenant are all refused fail-closed with ZERO movement", async () => {
    const { exec, closure } = await seamClosedOutcome("door");

    const before = await svc.agent.store.counts();

    // (a) the F84 AgentRun id itself was never closed through F85 — it is NOT an outcome and cannot be consumed.
    const notOutcome = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: exec.agentRunId, principal: principal(TEN), traceId: `f108-2-run-${randomUUID()}` });
    assert.equal(notOutcome.admitted, false, "a run that was never closed is not a consumable outcome");
    assert.equal(notOutcome.projection, null);
    assert.ok(notOutcome.errors.some((e) => /NOT_AN_OUTCOME|OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(notOutcome.errors));

    // (b) an unknown outcome id fails closed OUTCOME_NOT_FOUND.
    const missing = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: `nope-${randomUUID()}`, principal: principal(TEN), traceId: `f108-2-missing-${randomUUID()}` });
    assert.equal(missing.admitted, false);
    assert.ok(missing.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(missing.errors));

    // (c) a foreign tenant cannot read or project another tenant's closed outcome.
    const foreign = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: `f108-2-foreign-${randomUUID()}` });
    assert.equal(foreign.admitted, false, "a foreign principal never consumes another tenant's outcome");
    assert.equal(foreign.projection, null);
    assert.ok(foreign.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "every refusal at the F86 door moves ZERO counters and persists nothing");
  });

  // STOP structural guarantee: THIS frontier test file never imports nor invokes the downstream F87 continuation
  // proposal, F88 acceptance or F89 reasoning re-entry; and the F86 PRODUCTION source it audits never reaches them
  // either — consumption is the terminal step (frontier terminates at the projection).
  it("F108-3 the F108 frontier and the audited F86 source never import nor invoke the downstream continuation (STOP)", () => {
    // Detect an actual IMPORT (module path) or INVOCATION (open paren), so the scanning regex/comment text itself
    // is not mistaken for a use.
    const testSrc = fs.readFileSync(new URL(import.meta.url), "utf8");
    assert.ok(!/proposeContinuationFromOutcome\s*\(/.test(testSrc), "test never invokes the F87 continuation proposal");
    assert.ok(!/acceptContinuationProposal\s*\(/.test(testSrc), "test never invokes the F88 continuation acceptance");
    assert.ok(!/reenterAcceptedObjectiveForReasoning\s*\(/.test(testSrc), "test never invokes the F89 reasoning re-entry");
    assert.ok(!/from\s+"[^"\n]*continuation-proposal/.test(testSrc), "test never imports the F87 proposal module");
    assert.ok(!/from\s+"[^"\n]*continuation-acceptance/.test(testSrc), "test never imports the F88 acceptance module");

    // The audited F86 production seam must be inert downstream: no continuation proposal/acceptance/re-entry.
    const consumerSrc = fs.readFileSync("services/api/src/outcome-consumption.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/proposeContinuationFromOutcome/.test(consumerSrc), "F86 source names NO F87 proposal authority");
    assert.ok(!/acceptContinuationProposal/.test(consumerSrc), "F86 source names NO F88 acceptance authority");
    assert.ok(!/reenterAcceptedObjectiveForReasoning/.test(consumerSrc), "F86 source names NO F89 reasoning re-entry");
    assert.ok(!/closeVerifiedExecutionOutcome|projectExecutionOutcome|computeExecutionOutcomeHash|deriveExecutionOutcomeId/.test(consumerSrc), "F86 never re-closes / re-projects / re-hashes the F85 outcome (no second authority)");
  });
});

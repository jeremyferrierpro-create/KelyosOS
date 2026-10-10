// tests/unit/foundation-109-projection-to-continuation-proposal.test.mjs
// FOUNDATION-109 — Projection F86 -> EXPLICIT F87 invocation -> ContinuationProposal / controlled refusal -> STOP.
//
// F109 audits the frontier F86 outcome projection -> explicit proposeContinuationFromOutcome (F87) -> a DERIVED,
// read-only ContinuationProposal (or NO_CONTINUATION / a fail-closed CONSUMPTION_REFUSED) -> STOP. That frontier IS
// the existing F87 proposition seam: it admits its source ONLY by re-invoking the F86 consumer, then applies a pure
// deterministic policy. It is already covered by FOUNDATION-87 (F87 unit/integration/database) and FOUNDATION-98
// (unit A-P over a REAL production chain F82->F83-GATE->F84->F85->F86->F87) and guarded by architecture guards
// 14av (F87 internals) + 14bg (F86->F87 frontier LINK: F86-seam-only admission, integrity carried FORWARD VERBATIM,
// explicit-intent requirement, semantic floor, PROPOSED != ACCEPTED, NO auto-invoke of the F88 acceptance, single
// canonical F87 entry, no HTTP route). F109 creates NO new proposition authority and NO production change
// (decision = REUSE). It NEVER accepts (F88), never crosses F76, never re-enters reasoning (F89), never plans,
// never executes — the whole point is that the frontier STOPS at the proposal.
//
// This file adds ONLY the genuinely-missing increments the canonical suites never isolate:
//   (1) THE F108 -> F109 SEAM HANDOFF. F98/F87 build their closed outcome through the F83 GATE
//       (authorizeExecutionCandidate). NO test feeds an outcome produced through the real UNBOUND F83 SEAM
//       (authorizeCandidate, objectiveId/objectiveHash null — the F105->F106->F107->F108 branch) into the explicit
//       F87 proposal and asserts the null-objective provenance is carried into the proposal and STOPs.
//   (2) PROPOSED != ACCEPTED AS A COUNTER FACT + the explicit-intent AUTONOMY FLOOR at the boundary. A seam-closed
//       VERIFIED_SUCCESS outcome is CLOSED and CONSUMABLE, but proposing is a SEPARATE explicit act that persists
//       nothing and moves ZERO counters; WITHOUT an explicit caller intent it yields NO_CONTINUATION (F87 never
//       invents a continuation), and a NOT_VERIFIED source is never upgraded into a proposal founded on false success.
//   (3) A STOP structural scan on THIS frontier file AND on the audited F87 PRODUCTION source (never reaches F88/F76/F89).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  computeExecutionOutcomeHash,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f109-A-${SUFFIX}`;
const OTHER = `f109-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const CALLER_INTENT = { subject: "follow-up review", reason: "explicit human reason" };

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
    objective: `continuation proposal ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f109" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
    representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}
const roStep = (tool) => ({ stepId: `s_${tool}_${SUFFIX}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: tool, requiredCapabilities: TOOL_CAPS[tool] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" });

// REAL UNBOUND chain to a CLOSED F85 outcome through the F83 SEAM (authorizeCandidate, objectiveId null).
async function seamClosedOutcome(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const candidate = mat.candidate;
  const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
  assert.equal(auth.ok, true, JSON.stringify(auth.errors));
  assert.equal(auth.authorization.decision, "AUTHORIZED");
  assert.equal(auth.authorization.objectiveId, null, "precondition: the SEAM authorization carries the null objective identity");
  const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f109-${label}-exec-${randomUUID()}`, now: NOW });
  assert.equal(exec.status, "SUCCEEDED", JSON.stringify(exec.run && exec.run.error));
  assert.equal(exec.verification.verified, true);
  const closure = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: principal(TEN), traceId: `f109-${label}-close-${randomUUID()}`, authorization: auth.authorization, candidate, now: NOW });
  assert.equal(closure.ok, true, JSON.stringify(closure.errors));
  assert.equal(closure.state, "VERIFIED_SUCCESS");
  return { exec, auth: auth.authorization, candidate, closure, outcome: closure.outcome };
}

// A SEAM-produced NOT_VERIFIED outcome: clone a real seam run, strip verification, reclose through F85 (semantic floor).
async function seamNotVerifiedOutcome(label) {
  const s = await seamClosedOutcome(`${label}-src`);
  const rec = structuredClone(s.exec.run);
  rec.agentRunId = `f109-nv-${randomUUID().slice(0, 8)}`;
  rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } };
  const ctx = { tenantId: TEN, traceId: "f109-seed" };
  await svc.agent.runs.create(ctx, { taskClass: "L0_DIRECT", actorId: "ops", runId: rec.agentRunId });
  await svc.agent.store.updateRun(ctx, rec.agentRunId, { result: rec });
  const closure = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: rec.agentRunId, principal: principal(TEN), traceId: `f109-${label}-nv-close`, authorization: s.auth, candidate: s.candidate, now: NOW });
  assert.equal(closure.state, "NOT_VERIFIED", "the seam source closure is genuinely unverified");
  return closure;
}

let svc;

describe("FOUNDATION-109 — F86 projection -> explicit F87 proposal -> ContinuationProposal / refusal -> STOP (real seam sources)", () => {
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

  // (1) THE F108 -> F109 SEAM HANDOFF + (2) PROPOSED != ACCEPTED: an EXPLICIT F87 proposal on a seam-produced,
  //     F85-closed VERIFIED_SUCCESS outcome WITH a caller intent yields a DERIVED read-only proposal that carries the
  //     F86 projection identity + the null unbound-seam objective provenance FORWARD VERBATIM, moves ZERO counters
  //     (a distinct explicit act that persists nothing and never accepts), and STOPs (no F88/F76/F89 surface escapes).
  it("F109-1 an explicit F87 proposal on a real SEAM-closed VERIFIED_SUCCESS outcome proposes verbatim, moves ZERO counters (PROPOSED != ACCEPTED), and STOPs", async () => {
    const { exec, closure, outcome } = await seamClosedOutcome("handoff");

    // The projection exists (F86) before proposing; capture the post-closure baseline (source is CLOSED, not yet PROPOSED).
    const before = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const srcBefore = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.ok(srcBefore && srcBefore.result.representation === "EXECUTION_OUTCOME", "the closed outcome is the durable frontier carrier");

    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-1-consume-${randomUUID()}` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));

    // THE audited explicit F87 invocation (WITH a caller-supplied intent).
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-1-${randomUUID()}`, intent: CALLER_INTENT });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.admitted, true);
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    assert.ok(f87.proposal, "a proposal is produced");
    assert.equal(f87.proposal.representation, "CONTINUATION_PROPOSAL");
    assert.equal(f87.executionCalls, 0, "F87 opens NO execution door");
    assert.equal(f87.plannerCalls, 0, "F87 calls NO planner");
    assert.equal(f87.llmCalls, 0, "F87 makes ZERO LLM calls");
    assert.equal(f87.agentRuns, 0, "F87 creates NO AgentRun");
    assert.equal(f87.toolExecutions, 0);
    assert.equal(f87.outcomeDelta, 0, "F87 emits NO new outcome (it does not re-close)");

    // frontier link: the proposal rests on the SAME F86 projection — references carried FORWARD VERBATIM, never re-derived.
    assert.equal(f87.proposal.sourceOutcomeId, f86.projection.outcomeId);
    assert.equal(f87.proposal.sourceOutcomeId, closure.outcomeId);
    assert.equal(f87.proposal.sourceAgentRunId, exec.agentRunId, "the exact SEAM F84 run id is preserved through F85->F86->F87");
    assert.equal(f87.proposal.sourceState, "VERIFIED_SUCCESS", "the source state is mirrored VERBATIM, never upgraded");
    assert.equal(f87.proposal.proofLevel, "VERIFIED", "proofLevel derives from projection.verified, never higher (§20 floor)");
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, f86.projection.integrity.outcomeHash, "the outcome hash is REUSED from F86, never recomputed (no second hash authority)");
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, computeExecutionOutcomeHash(outcome), "the referenced hash still reconstructs via the ONE existing authority");
    // SEAM HANDOFF specificity: the UNBOUND branch null-objective provenance is carried into the proposal.
    assert.equal(f87.proposal.integrity.objectiveHash, f86.projection.integrity.objectiveHash, "objective identity is carried FORWARD from the projection, never re-derived");
    assert.ok(!f87.proposal.integrity.objectiveHash, "the unbound SEAM branch keeps NO governed objective identity (null/empty) — F105->F108 null-objective provenance preserved");

    // PROPOSED != ACCEPTED: the proposal is a DISTINCT object, never an accepted objective / never executable.
    assert.equal(f87.proposal.proposalState, "PROPOSED");
    assert.equal(f87.proposal.accepted, false);
    assert.equal(f87.proposal.executable, false);
    assert.equal(f87.proposal.authorizing, false);
    assert.equal(f87.proposal.provenance.notAccepted, true);
    assert.equal(f87.proposal.provenance.noNewObjective, true, "no CognitiveObjective is created (F76 never crossed)");
    const tail = closure.outcomeId.replace(/^execution_outcome_/, "");
    assert.equal(f87.proposal.proposalId, `continuation_${tail}`, "proposalId DERIVES from the content-addressed outcomeId (no new hash)");
    for (const banned of ["objectiveId", "acceptedObjective", "authorizationId", "candidateId"]) {
      assert.ok(!(banned in f87.proposal), `the proposal exposes no ${banned} identity (a proposal != an accepted objective)`);
    }

    // honest two-sided effect: proposing is a SEPARATE explicit act that persists NOTHING and re-runs nothing.
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "the proposal moves ZERO run/execution/event/approval rows (PROPOSED != ACCEPTED, no F88)");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "the proposal adds ZERO gateway/LLM calls");
    const srcAfter = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(srcAfter.result, srcBefore.result, "the source outcome is byte-identical after proposing (single source of truth)");
  });

  // (2) AUTONOMY FLOOR + fail-closed at the F87 door: a seam-closed VERIFIED_SUCCESS WITHOUT intent (or with a
  //     malformed intent) => NO_CONTINUATION (F87 never invents a continuation); a NOT_VERIFIED seam source is never
  //     upgraded into a proposal; a non-outcome run id and a foreign tenant are refused via F86. Every halt moves ZERO.
  it("F109-2 no/malformed intent, a NOT_VERIFIED source and a foreign/non-outcome input all halt with ZERO movement (autonomy floor)", async () => {
    const { exec, closure } = await seamClosedOutcome("floor");
    // Seed the NOT_VERIFIED fixture FIRST so the counter delta below isolates the F87 halts, not fixture creation.
    const nv = await seamNotVerifiedOutcome("nv");
    const before = await svc.agent.store.counts();

    // (a) VERIFIED_SUCCESS WITHOUT an explicit intent => NO_CONTINUATION (source admissible, F87 does not self-decide).
    const noIntent = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-2-no-intent-${randomUUID()}` });
    assert.equal(noIntent.ok, true, JSON.stringify(noIntent.errors));
    assert.equal(noIntent.admitted, true, "the source stays admissible");
    assert.equal(noIntent.proposalState, "NO_CONTINUATION");
    assert.equal(noIntent.proposal, null);
    assert.equal(noIntent.reason, "NO_CONTINUATION_INTENT", "F87 never fabricates a continuation without a caller intent");

    // (b) malformed / empty intents are treated as NO intent.
    for (const bad of [{ subject: "" }, { subject: "   " }, { subject: 123 }, {}]) {
      const p = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-2-bad-${randomUUID()}`, intent: bad });
      assert.equal(p.admitted, true, `intent ${JSON.stringify(bad)} keeps the source admissible`);
      assert.equal(p.proposalState, "NO_CONTINUATION", `intent ${JSON.stringify(bad)} must not propose`);
      assert.equal(p.proposal, null);
    }

    // (c) a NOT_VERIFIED SEAM source is never upgraded into a proposal founded on a false success (semantic floor).
    const notVerified = await proposeContinuationFromOutcome(svc.agent, { outcomeId: nv.outcomeId, principal: principal(TEN), traceId: `f109-2-nv-${randomUUID()}`, intent: CALLER_INTENT });
    assert.equal(notVerified.ok, true, JSON.stringify(notVerified.errors));
    assert.equal(notVerified.admitted, true, "the NOT_VERIFIED outcome is genuine and consumable");
    assert.equal(notVerified.proposalState, "NO_CONTINUATION");
    assert.equal(notVerified.proposal, null);
    assert.equal(notVerified.reason, "SOURCE_NOT_VERIFIED_SUCCESS", "the semantic floor is never raised by a proposal");

    // (d) a non-outcome run id (an AgentRun never closed) is refused via the F86 admission gate.
    const notOutcome = await proposeContinuationFromOutcome(svc.agent, { outcomeId: exec.agentRunId, principal: principal(TEN), traceId: `f109-2-notoutcome-${randomUUID()}`, intent: CALLER_INTENT });
    assert.equal(notOutcome.admitted, false, "a run never closed is not a proposable outcome");
    assert.equal(notOutcome.proposal, null);
    assert.ok([notOutcome.reason, ...notOutcome.errors].join("|").match(/NOT_AN_OUTCOME|OUTCOME_NOT_FOUND|CONSUMPTION_REFUSED/), JSON.stringify(notOutcome.errors));

    // (e) a foreign tenant cannot propose from another tenant's closed outcome.
    const foreign = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: `f109-2-foreign-${randomUUID()}`, intent: CALLER_INTENT });
    assert.equal(foreign.admitted, false);
    assert.equal(foreign.proposal, null);
    assert.ok(foreign.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "every halt at the F87 door moves ZERO counters and persists nothing (no unauthorized downstream effect)");
  });

  // (3) STOP structural guarantee: THIS frontier file never imports nor invokes the downstream F88 acceptance, F76
  //     objective-acceptance or F89 reasoning re-entry, and the audited F87 PRODUCTION source never reaches them
  //     either — the frontier terminates at the proposal.
  it("F109-3 the F109 frontier and the audited F87 source never import nor invoke the downstream acceptance/re-entry (STOP)", () => {
    // Detect an actual IMPORT (module path) or INVOCATION (open paren) so the scanning text itself is not a false positive.
    const testSrc = fs.readFileSync(new URL(import.meta.url), "utf8");
    assert.ok(!/acceptContinuationProposal\s*\(/.test(testSrc), "test never invokes the F88 continuation acceptance");
    assert.ok(!/acceptObjectiveProposal\s*\(/.test(testSrc), "test never invokes the F76 objective acceptance");
    assert.ok(!/acceptCognitiveObjective\s*\(/.test(testSrc), "test never invokes a cognitive objective acceptance");
    assert.ok(!/reenterAcceptedObjectiveForReasoning\s*\(/.test(testSrc), "test never invokes the F89 reasoning re-entry");
    assert.ok(!/from\s+"[^"\n]*continuation-acceptance/.test(testSrc), "test never imports the F88 acceptance module");
    assert.ok(!/from\s+"[^"\n]*reasoning-reentry/.test(testSrc), "test never imports the F89 re-entry module");

    // The audited F87 production seam must be inert downstream: no acceptance, no F76 crossing, no re-entry, no re-close.
    const src = fs.readFileSync("services/api/src/continuation-proposal.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/acceptContinuationProposal/.test(src), "F87 source names NO F88 acceptance authority");
    assert.ok(!/continuation-acceptance/.test(src), "F87 source never imports the F88 acceptance module");
    assert.ok(!/acceptObjectiveProposal|acceptCognitiveObjective|proposeCognitiveObjective/.test(src), "F87 source never crosses F76");
    assert.ok(!/reenterAcceptedObjectiveForReasoning|reasoning-reentry/.test(src), "F87 source never reaches the F89 re-entry");
    assert.ok(!/closeVerifiedExecutionOutcome|projectExecutionOutcome|buildExecutionProof/.test(src), "F87 source never re-closes / re-projects the F85 outcome (it CONSUMES via F86, never re-closes)");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(/.test(src), "F87 source introduces NO new hash authority");
  });
});

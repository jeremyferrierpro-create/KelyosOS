// tests/integration/foundation-109-projection-to-continuation-proposal.test.mjs
// FOUNDATION-109 — LIVE RUNTIME frontier F86 projection -> EXPLICIT F87 proposal -> ContinuationProposal / refusal -> STOP.
//
// Boots the REAL runtime service and drives the audited frontier against production functions end-to-end:
//   F83 SEAM authorizeCandidate (UNBOUND) -> F84 executeAuthorizedExecution -> explicit F85
//   closeVerifiedExecutionOutcome -> F86 consumeVerifiedExecutionOutcome (the projection F87 rests on) -> EXPLICIT F87
//   proposeContinuationFromOutcome -> DERIVED read-only proposal (or NO_CONTINUATION / CONSUMPTION_REFUSED) -> STOP.
// It adds NO new authority (decision = REUSE); its increment over the F98 GATE-authorized live suite is the
// F108->F109 SEAM handoff + the honest two-sided PROPOSED != ACCEPTED counter fact at the phase boundary + the
// explicit STOP / F88-F76-F89-never-engaged structural scan. It NEVER imports nor invokes F88/F76/F89.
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
const TEN = `f109-int-A-${SUFFIX}`;
const OTHER = `f109-int-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const CALLER_INTENT = { subject: "follow-up review", reason: "explicit human reason" };

let TOOL_CAPS = {};
let TOOL_PERMS = [];
let SOURCE;
let svc;
const provider = { id: "ollama", capabilities: ["chat", "plan"], captured: [], async infer() { provider.captured.push("INFER"); return { ok: true, outputRef: "x", text: "{}", usage: null }; } };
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
    objective: `live continuation proposal ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f109" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
    representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}
const roStep = (tool) => ({ stepId: `s_${tool}_${SUFFIX}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: tool, requiredCapabilities: TOOL_CAPS[tool] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" });

// REAL seam chain to a closed F85 outcome (F83 SEAM -> F84 -> explicit F85), returning every link.
async function seamClosedOutcome(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const candidate = mat.candidate;
  const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
  assert.equal(auth.ok, true, JSON.stringify(auth.errors));
  assert.equal(auth.authorization.decision, "AUTHORIZED");
  assert.equal(auth.authorization.objectiveId, null, "the seam authorization is UNBOUND (F105->...->F108 branch)");
  const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f109-${label}-exec-${randomUUID()}`, now: NOW });
  assert.equal(exec.status, "SUCCEEDED", JSON.stringify(exec.run && exec.run.error));
  assert.equal(exec.verification.verified, true);
  const closure = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: principal(TEN), traceId: `f109-${label}-close-${randomUUID()}`, authorization: auth.authorization, candidate, now: NOW });
  assert.equal(closure.ok, true, JSON.stringify(closure.errors));
  assert.equal(closure.state, "VERIFIED_SUCCESS");
  return { exec, auth: auth.authorization, candidate, closure, outcome: closure.outcome };
}

describe("FOUNDATION-109 — F86 projection -> explicit F87 proposal -> ContinuationProposal / refusal -> STOP (real runtime chain)", () => {
  before(async () => {
    svc = await startService(0, { env: {}, provider });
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

  // I1 — the full REAL seam chain to an F85 closure + F86 projection, then the EXPLICIT F87 proposal with honest
  //      two-sided deltas: proposing persists NOTHING, re-runs nothing, never accepts (no F88); STOP at the proposal.
  it("I1 the real chain F83 seam -> F84 -> F85 closure -> F86 projection is proposed by an explicit F87 call into a VERBATIM proposal with ZERO execution/run/approval/gateway/LLM delta and STOPs", async () => {
    const { exec, closure, outcome } = await seamClosedOutcome("i1");

    // The F86 projection is the frontier F87 rests on; snapshot AFTER closure+projection to isolate the F87 proposal.
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-i1-consume-${randomUUID()}` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));

    const before = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const llmBefore = provider.captured.length;

    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-i1-${randomUUID()}`, intent: CALLER_INTENT });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.admitted, true);
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    assert.ok(f87.proposal, "a proposal is produced");
    // FRONTIER LINK: the proposal rests on the SAME F86 projection, references carried FORWARD VERBATIM.
    assert.equal(f87.proposal.sourceOutcomeId, f86.projection.outcomeId);
    assert.equal(f87.proposal.sourceAgentRunId, exec.agentRunId, "the exact SEAM F84 run id links through F85->F86->F87");
    assert.equal(f87.proposal.sourceState, "VERIFIED_SUCCESS", "the source state is mirrored VERBATIM, never upgraded");
    assert.equal(f87.proposal.proofLevel, "VERIFIED", "proofLevel never exceeds the source");
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, f86.projection.integrity.outcomeHash, "the outcome hash is REUSED from F86, never recomputed");
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, computeExecutionOutcomeHash(outcome), "the referenced hash still reconstructs via the ONE existing authority");
    assert.ok(!f87.proposal.integrity.objectiveHash, "the UNBOUND SEAM keeps no governed objective identity in the proposal");
    // PROPOSED != ACCEPTED.
    assert.equal(f87.proposal.proposalState, "PROPOSED");
    assert.equal(f87.proposal.accepted, false);
    assert.equal(f87.proposal.executable, false);
    assert.equal(f87.proposal.authorizing, false);

    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F87 adds ZERO run rows (PROPOSED != ACCEPTED — proposing persists nothing)");
    assert.equal(after.executions, before.executions, "F87 adds ZERO tool executions");
    assert.equal(after.approvals, before.approvals, "F87 creates ZERO approvals (it never reaches F88/F83)");
    assert.equal(after.events, before.events, "F87 appends ZERO events");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "F87 makes ZERO gateway calls");
    assert.equal(provider.captured.length, llmBefore, "F87 makes ZERO LLM calls");
    assert.equal(f87.executionCalls, 0);
    assert.equal(f87.plannerCalls, 0);
    assert.equal(f87.agentRuns, 0);
    assert.equal(f87.outcomeDelta, 0, "F87 emits NO new outcome (never re-closes)");

    // STOP structural: this file never imports/invokes the downstream F88 acceptance / F76 objective / F89 re-entry.
    const fileSrc = fs.readFileSync(new URL(import.meta.url), "utf8");
    assert.ok(!/acceptContinuationProposal\s*\(/.test(fileSrc), "F88 continuation acceptance never invoked");
    assert.ok(!/acceptObjectiveProposal\s*\(/.test(fileSrc), "F76 objective acceptance never invoked");
    assert.ok(!/reenterAcceptedObjectiveForReasoning\s*\(/.test(fileSrc), "F89 reasoning re-entry never invoked");
    assert.ok(!/from\s+"[^"\n]*continuation-acceptance/.test(fileSrc), "F88 acceptance module never imported");
    assert.ok(!/from\s+"[^"\n]*reasoning-reentry/.test(fileSrc), "F89 re-entry module never imported");
  });

  // I2 — refusals at the F87 door move ZERO counters: a seam-closed VERIFIED_SUCCESS WITHOUT a caller intent yields
  //      NO_CONTINUATION (F87 never invents a continuation), a foreign tenant is refused via F86; nothing is persisted.
  it("I2 no caller intent and a foreign tenant halt at the F87 door with ZERO counter movement (autonomy floor + tenant isolation)", async () => {
    const { closure } = await seamClosedOutcome("i2");
    const before = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;

    const noIntent = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f109-i2-no-intent-${randomUUID()}` });
    assert.equal(noIntent.ok, true, JSON.stringify(noIntent.errors));
    assert.equal(noIntent.admitted, true, "the source stays admissible");
    assert.equal(noIntent.proposalState, "NO_CONTINUATION");
    assert.equal(noIntent.proposal, null);
    assert.equal(noIntent.reason, "NO_CONTINUATION_INTENT");

    const foreign = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: `f109-i2-foreign-${randomUUID()}`, intent: CALLER_INTENT });
    assert.equal(foreign.admitted, false, "a foreign tenant never proposes from another tenant's outcome");
    assert.equal(foreign.proposal, null);
    assert.ok(foreign.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "the halts add ZERO run rows");
    assert.equal(after.approvals, before.approvals, "the halts create ZERO approvals");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "the halts make ZERO gateway calls");
  });
});

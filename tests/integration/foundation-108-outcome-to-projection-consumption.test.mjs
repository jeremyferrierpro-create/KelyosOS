// tests/integration/foundation-108-outcome-to-projection-consumption.test.mjs
// FOUNDATION-108 — LIVE RUNTIME frontier F85 outcome -> EXPLICIT F86 consumption -> projection / refusal -> STOP.
//
// Boots the REAL runtime service and drives the audited frontier against production functions end-to-end:
//   F83 SEAM authorizeCandidate (UNBOUND) -> F84 executeAuthorizedExecution -> explicit F85
//   closeVerifiedExecutionOutcome -> EXPLICIT F86 consumeVerifiedExecutionOutcome -> DERIVED read-only projection
//   -> STOP. It adds NO new authority (decision = REUSE); its increment over the F97 GATE-authorized live suite is
//   the F107->F108 SEAM handoff + the honest two-sided CLOSED != CONSUMED counter fact + the explicit STOP/F87-never
//   -engaged structural scan at the phase boundary. It NEVER imports nor invokes F87/F88/F89.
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
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f108-int-A-${SUFFIX}`;
const OTHER = `f108-int-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };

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
    objective: `live projection ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f108" })),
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
  assert.equal(auth.authorization.objectiveId, null, "the seam authorization is UNBOUND (F105->F106->F107 branch)");
  const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f108-${label}-exec-${randomUUID()}`, now: NOW });
  assert.equal(exec.status, "SUCCEEDED", JSON.stringify(exec.run && exec.run.error));
  assert.equal(exec.verification.verified, true);
  const closure = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: principal(TEN), traceId: `f108-${label}-close-${randomUUID()}`, authorization: auth.authorization, candidate, now: NOW });
  assert.equal(closure.ok, true, JSON.stringify(closure.errors));
  assert.equal(closure.state, "VERIFIED_SUCCESS");
  return { exec, auth: auth.authorization, candidate, closure, outcome: closure.outcome };
}

describe("FOUNDATION-108 — F85 outcome -> explicit F86 consumption -> projection / refusal -> STOP (real runtime chain)", () => {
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

  // I1 — the full REAL seam chain to an F85 closure, then the EXPLICIT F86 consumption with honest two-sided
  //      deltas: consumption persists NOTHING and re-runs nothing; the projection carries the seam provenance; STOP.
  it("I1 the real chain F83 seam -> F84 -> F85 closure is consumed by an explicit F86 call into a VERBATIM projection with ZERO execution/run/approval/gateway/LLM delta and STOPs", async () => {
    const { exec, auth, closure, outcome } = await seamClosedOutcome("i1");

    // snapshot AFTER the legitimate F84 execution + F85 closure; measure F86 consumption ONLY (CLOSED != CONSUMED).
    const closed = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const llmBefore = provider.captured.length;

    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f108-i1-${randomUUID()}` });
    assert.equal(f86.ok, true, JSON.stringify(f86.errors));
    assert.equal(f86.consumed, true);
    assert.equal(f86.state, "VERIFIED_SUCCESS", "the projection mirrors the canonical state VERBATIM, never upgraded");
    assert.equal(f86.projection.provenance.source, "F85.ExecutionOutcome");
    assert.equal(f86.projection.integrity.authorizationId, auth.authorizationId, "the F83 SEAM authorization provenance passes through F85 into the F86 view");
    assert.equal(f86.projection.agentRunId, exec.agentRunId, "the exact F84 run id links through");
    assert.equal(f86.projection.integrity.proofRunId, exec.executionProof.runId, "the F84 proof runId is carried forward VERBATIM");
    assert.equal(f86.projection.integrity.outcomeHash, outcome.outcomeHash, "the outcome hash is REFERENCED, never recomputed");
    assert.equal(f86.projection.integrity.outcomeHash, computeExecutionOutcomeHash(outcome), "the referenced hash still reconstructs via the ONE existing authority");

    const after = await svc.agent.store.counts();
    assert.equal(after.runs, closed.runs, "F86 adds ZERO run rows (CLOSED != CONSUMED — consumption persists nothing)");
    assert.equal(after.executions, closed.executions, "F86 adds ZERO tool executions");
    assert.equal(after.approvals, closed.approvals, "F86 creates ZERO approvals");
    assert.equal(after.events, closed.events, "F86 appends ZERO events");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "F86 makes ZERO gateway calls");
    assert.equal(provider.captured.length, llmBefore, "F86 makes ZERO LLM calls");
    assert.equal(f86.executionCalls, 0);
    assert.equal(f86.newAgentRuns, 0);
    assert.equal(f86.llmCalls, 0);

    // STOP: no continuation / objective / next-action surface escapes; source outcome unchanged; validates.
    for (const banned of ["continuation", "objective", "nextAction", "proposal", "requiresApproval"]) {
      assert.ok(!(banned in f86.projection), `no ${banned} field escapes the projection (STOP)`);
    }
    const src = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.equal(validateExecutionOutcome(src.result).ok, true, "the consumed source outcome is unchanged and still validates");

    // STOP structural: this file never imports/invokes F87/F88/F89.
    const fileSrc = fs.readFileSync(new URL(import.meta.url), "utf8");
    assert.ok(!/from\s+"[^"\n]*outcome-consumption[^"\n]*continuation/.test(fileSrc), "no continuation module imported");
    assert.ok(!/proposeContinuationFromOutcome\s*\(/.test(fileSrc), "F87 continuation proposal never invoked");
    assert.ok(!/acceptContinuationProposal\s*\(/.test(fileSrc), "F88 continuation acceptance never invoked");
    assert.ok(!/reenterAcceptedObjectiveForReasoning\s*\(/.test(fileSrc), "F89 reasoning re-entry never invoked");
  });

  // I2 — refusals at the F86 door move ZERO counters: a merely-executed (never-closed) run id is not a consumable
  //      outcome; a foreign tenant is refused; the source is never fabricated into a positive projection.
  it("I2 an unclosed run id and a foreign tenant are refused fail-closed at the F86 door with ZERO counter movement", async () => {
    const { exec, closure } = await seamClosedOutcome("i2");
    const before = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;

    const notOutcome = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: exec.agentRunId, principal: principal(TEN), traceId: `f108-i2-run-${randomUUID()}` });
    assert.equal(notOutcome.admitted, false, "a run never closed by F85 is not a consumable outcome");
    assert.ok(notOutcome.errors.some((e) => /NOT_AN_OUTCOME|OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(notOutcome.errors));

    const foreign = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: `f108-i2-foreign-${randomUUID()}` });
    assert.equal(foreign.admitted, false, "a foreign tenant never reads/projects another tenant's outcome");
    assert.equal(foreign.projection, null);
    assert.ok(foreign.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "every refusal moves ZERO run/execution/event/approval counters");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "a refusal costs ZERO gateway calls");
  });
});

// tests/integration/foundation-107-execution-to-outcome-closure.test.mjs
// FOUNDATION-107 — F84 execution result -> EXPLICIT F85 closure -> ExecutionOutcome / refusal -> STOP (REAL RUNTIME).
//
// Frontier: a REAL F83 SEAM authorizeCandidate -> EXPLICIT executeAuthorizedExecution (F84) -> a verified run ->
// EXPLICIT closeVerifiedExecutionOutcome (F85) -> one inert ExecutionOutcome -> STOP. That frontier IS the existing
// F85 seam, already covered by FOUNDATION-85 / FOUNDATION-96 integration chains. F107 adds NO authority; it
// measures the REAL runtime across the FULL seam->execution->closure production handoff (the F106->F107 chain),
// proving the closure is EXPLICIT (zero outcome movement until called), LINKS the exact run/proof/authorization,
// persists exactly one outcome while leaving tool-executions / approvals / LLM / gateway flat, and STOPS — the
// downstream consumption (F86) / continuation (F87-F89) authority is NEVER imported or invoked.
//
// DETERMINISTIC: a labelled RECORDING provider stands ONLY for the (unused) upstream; F83/F84/F85 are model-free.
// A skip is never a PASS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f107-A-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };

let TOOL_CAPS = {};
let TOOL_PERMS = [];
let SOURCE;
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run", ...TOOL_PERMS], role: "operator", expiresAt: Date.now() + 120_000 });

const provider = { id: "ollama", capabilities: ["chat", "plan"], captured: [], async infer() { provider.captured.push("INFER"); return { ok: true, outputRef: "x", text: "{}", usage: null }; } };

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
    objective: `outcome closure ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f107" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
    representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}
const roStep = (tool) => ({ stepId: `s_${tool}_${SUFFIX}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: tool, requiredCapabilities: TOOL_CAPS[tool] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" });

function unboundCandidate(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return mat.candidate;
}

let svc;

describe("FOUNDATION-107 — F84 executed result -> explicit F85 closure -> ExecutionOutcome -> STOP (real runtime)", () => {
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

  it("I1 the full REAL chain F83 seam -> F84 execution -> explicit F85 closure yields one VERIFIED_SUCCESS outcome linked to the run, with honest two-sided deltas and STOP (F86/continuation never engaged)", async () => {
    const candidate = unboundCandidate("chain");
    const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
    assert.equal(auth.authorization.decision, "AUTHORIZED");
    assert.equal(auth.authorization.objectiveId, null, "precondition: the seam authorization is UNBOUND (F105->F106 branch)");

    // F84 EXPLICIT execution.
    const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f107-i1-exec-${randomUUID()}`, now: NOW });
    assert.equal(exec.executionCalls, 1);
    assert.equal(exec.status, "SUCCEEDED", JSON.stringify(exec.run && exec.run.error));
    assert.equal(exec.verification.verified, true);

    // EXECUTED != CLOSED — snapshot the durable verified run; nothing is closed until the explicit F85 call.
    const executed = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const llmBefore = provider.captured.length;

    // F85 EXPLICIT closure.
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: principal(TEN), traceId: `f107-i1-close-${randomUUID()}`, authorization: auth.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.equal(c.verified, true);
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
    assert.equal(c.outcome.agentRunId, exec.agentRunId, "the outcome references the exact F84 run");
    assert.equal(c.outcome.proofRunId, exec.executionProof.runId, "the outcome links the exact F84 proof run");
    assert.equal(c.outcome.authorizationId, auth.authorization.authorizationId, "provenance preserved, never re-decided");
    assert.equal(c.outcome.representation, "EXECUTION_OUTCOME");
    assert.equal(validateExecutionOutcome(c.outcome).ok, true);

    // honest deltas: the closure persists exactly ONE outcome run and adds ZERO executions / approvals / LLM / gateway.
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, executed.runs + 1, "one executionOutcome run persisted by the explicit closure");
    assert.equal(after.executions, executed.executions, "closure adds ZERO tool executions");
    assert.equal(after.approvals, executed.approvals, "closure manufactures NO approval");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "closure adds ZERO gateway calls");
    assert.equal(provider.captured.length, llmBefore, "closure adds ZERO LLM calls");
    const row = await svc.agent.store.findRun(TEN, c.outcomeId);
    assert.ok(row && row.result.representation === "EXECUTION_OUTCOME", "the persisted row is the inert outcome");

    // STOP: no downstream surface escapes the closure; F86/F87/F88/F89 are NEVER imported or invoked in this file.
    for (const banned of ["projection", "consumed", "continuation", "nextOutcome", "requiresApproval"]) {
      assert.ok(!(banned in c), `no ${banned} field escapes the closure (STOP)`);
    }
    const src = fs.readFileSync(new URL(import.meta.url), "utf8");
    assert.ok(!/from\s+"[^"\n]*outcome-consumption/.test(src) && !/consumeVerifiedExecutionOutcome\s*\(/.test(src), "F86 consumption never imported/invoked");
    assert.ok(!/proposeContinuationFromOutcome\s*\(/.test(src) && !/acceptContinuationProposal\s*\(/.test(src), "F87/F88 continuation never invoked");
  });

  it("I2 a refusal at the F85 door (absent proof / foreign principal) yields no closure and ZERO store movement", async () => {
    const candidate = unboundCandidate("refusal");
    const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
    const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f107-i2-exec-${randomUUID()}`, now: NOW });
    assert.equal(exec.status, "SUCCEEDED");

    const before = await svc.agent.store.counts();

    // Absent proof on a mutated clone -> technical halt PROOF_MISSING (no outcome persisted).
    const id = `f107-variant-${randomUUID().slice(0, 8)}`;
    const rec = structuredClone(exec.run);
    rec.agentRunId = id;
    rec.executionProof = null;
    const ctx = { tenantId: TEN, traceId: "f107-i2" };
    await svc.agent.runs.create(ctx, { taskClass: "L0_DIRECT", actorId: "ops", runId: id });
    await svc.agent.store.updateRun(ctx, id, { result: rec });
    const halt = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: id, principal: principal(TEN), traceId: `f107-i2-halt-${randomUUID()}`, authorization: auth.authorization, candidate, now: NOW });
    assert.equal(halt.admitted, false);
    assert.ok(halt.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(halt.errors));

    // Foreign tenant cannot close this principal's run.
    const foreign = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: { ...principal(`f107-B-${SUFFIX}`) }, traceId: `f107-i2-foreign-${randomUUID()}`, now: NOW });
    assert.equal(foreign.admitted, false);
    assert.ok(foreign.errors.some((e) => /AGENT_RUN_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "a refused closure adds ZERO executions");
    assert.equal(after.approvals, before.approvals, "a refused closure adds ZERO approvals");
  });
});

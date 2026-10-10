// tests/integration/foundation-106-authorization-to-execution.test.mjs
// FOUNDATION-106 — ExecutionAuthorization (F83) -> EXPLICIT F84 invocation -> result -> STOP (REAL RUNTIME).
//
// Frontier: F83 ExecutionAuthorization (REAL seam authorizeCandidate) -> explicit executeAuthorizedExecution
// (F84) -> ONE real execution result -> STOP. This frontier IS the existing F84 compositor, already covered
// by FOUNDATION-84/95 integration chains. F106 adds NO authority; it measures the REAL runtime to prove the
// F105->F106 UNBOUND handoff (an authorization from the F83 SEAM WITHOUT an acceptedPlan, objectiveId null)
// executes EXACTLY once, moves the honest run/execution/event counters while leaving LLM/gateway/approvals
// flat, and STOPs — F85 (closeVerifiedExecutionOutcome) / F86 / any continuation is NEVER imported or invoked.
//
// DETERMINISTIC: a labelled RECORDING provider stands ONLY for the (unused) upstream; F83 and F84 take no
// gateway/provider argument and are model-free. A skip is never a PASS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f106-A-${SUFFIX}`;
const OTHER = `f106-B-${SUFFIX}`;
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

// F82 candidate from a REAL unbound accepted plan.
function unboundCandidate(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return { plan, candidate: mat.candidate };
}

let svc;

describe("FOUNDATION-106 — F83 seam authorization -> explicit F84 execution -> result -> STOP (real runtime)", () => {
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

  it("B1 a REAL UNBOUND seam AUTHORIZED authorization (no acceptedPlan) executes EXACTLY once through F84 with honest deltas and STOPs (F85 never engaged)", async () => {
    const { candidate } = unboundCandidate("authorized");
    assert.equal(candidate.objectiveId, null, "precondition: the candidate is unbound (F105 branch)");

    const before = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const llmBefore = provider.captured.length;

    // THE audited chain: F83 SEAM authorization WITHOUT an acceptedPlan -> explicit F84 invocation.
    const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
    assert.equal(auth.ok, true, JSON.stringify(auth.errors));
    assert.equal(auth.authorization.decision, "AUTHORIZED");
    assert.equal(auth.authorization.objectiveId, null, "the seam authorization carries the null objective identity");

    const r = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f106-b1-${randomUUID()}`, now: NOW });
    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 1, "one authorization => one execution");
    assert.equal(r.authorizationId, auth.authorization.authorizationId, "the executed authorization really came from the F83 seam");
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.run.profileId, `f83-authorized-${auth.authorization.authorizationId}`, "run bound to the reused authorization identity");
    assert.equal(r.run.tenantId, TEN);
    assert.equal(r.executionProof.tenantId, TEN);
    assert.equal(r.executionProof.status, "COMPLETED");
    assert.equal(r.verification.verified, true, "the EXISTING verification, never fabricated");

    // honest deltas: LLM/gateway flat; the authorized run really moves runs/executions/events; approvals flat.
    assert.equal(svc.runtime.gateway.calls, gwBefore, "planner/gateway_calls_delta = 0 in F84");
    assert.equal(provider.captured.length, llmBefore, "provider_calls_delta = 0 in F84");
    const after = await svc.agent.store.counts();
    assert.ok(after.runs >= before.runs + 1, "the AgentRun persisted (an authorized execution is not zero-effect)");
    assert.ok(after.executions > before.executions, "tool executions recorded");
    assert.ok(after.events > before.events, "execution events recorded");
    assert.equal(after.approvals, before.approvals, "the read-only authorized path manufactures no approval");

    // STOP: F84 exposes no outcome/continuation; F85/F86 are NEVER imported or invoked in this file.
    for (const banned of ["outcome", "outcomeId", "continuation", "nextAuthorization", "requiresApproval"]) {
      assert.ok(!(banned in r), `no ${banned} field escapes F84 (STOP — F85/F86 never engaged)`);
    }
  });

  it("B2 a refusal at the F84 door (swap onto another candidate / foreign principal) yields executionCalls 0 and ZERO counter movement", async () => {
    const { candidate } = unboundCandidate("refusal");
    const { candidate: other } = unboundCandidate("refusal2");
    const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
    assert.equal(auth.authorization.decision, "AUTHORIZED");

    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;

    const swap = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate: other, principal: principal(TEN), traceId: `f106-b2-swap-${randomUUID()}`, now: NOW });
    assert.equal(swap.executionCalls, 0);
    assert.ok(swap.errors.some((e) => /AUTHORIZATION_CANDIDATE_BINDING_MISMATCH/.test(e)), JSON.stringify(swap.errors));

    const foreign = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(OTHER), traceId: `f106-b2-foreign-${randomUUID()}`, now: NOW });
    assert.equal(foreign.executionCalls, 0);
    assert.ok(foreign.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const missing = await executeAuthorizedExecution(svc.agent, { authorization: null, candidate, principal: principal(TEN), traceId: `f106-b2-missing-${randomUUID()}`, now: NOW });
    assert.equal(missing.executionCalls, 0);
    assert.ok(missing.errors.some((e) => /NO_AUTHORIZATION/.test(e)), JSON.stringify(missing.errors));

    assert.equal(provider.captured.length, llmBefore, "refusals make ZERO LLM calls");
    assert.deepEqual(await svc.agent.store.counts(), before, "every F84 refusal costs ZERO store movement");
  });
});

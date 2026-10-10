// tests/unit/foundation-107-execution-to-outcome-closure.test.mjs
// FOUNDATION-107 — Execution result (F84) -> EXPLICIT F85 closure -> ExecutionOutcome / safe refusal -> STOP.
//
// F107 audits the frontier F84 AuthorizedExecutionResult -> explicit closeVerifiedExecutionOutcome (F85)
// -> one inert ExecutionOutcome (or a fail-closed refusal) -> STOP. That frontier IS the existing F85 seam,
// already covered by FOUNDATION-85 (unit §F85-A..L, real F84-seeded runs) and FOUNDATION-96 (unit A-P over a
// REAL production chain F82->F83-GATE->F84->F85) and guarded by architecture guards 14at (F85 internals) +
// 14be (F84->F85 frontier link, incl. "F85 NEVER auto-invokes the F86 consumer / continuation", "exactly ONE
// closure seam", "F84 NEVER auto-closes", "no production module auto-invokes F85"). F107 creates NO new
// closure authority and NO production change (decision = REUSE). It NEVER calls the downstream consumption /
// projection authority (F86) nor any continuation (F87-F89) — the whole point is that the frontier STOPS at
// the outcome.
//
// This file adds ONLY the genuinely-missing increments that the canonical suites never isolate:
//   (1) THE F106 -> F107 SEAM HANDOFF. F96 authorizes through the F83 GATE (authorizeExecutionCandidate).
//       FOUNDATION-106 established the F83 SEAM (authorizeCandidate) -> real F84 execution. NO test then feeds
//       that REAL, UNBOUND (seam, no acceptedPlan, objectiveId null) executed result through the explicit F85
//       closure and asserts the outcome links the exact run + proof + authorization (provenance preserved, never
//       re-decided) and STOPS.
//   (2) EXECUTED != CLOSED AS A COUNTER FACT. F85/F96 measure the closure's two-sided effect, but no unit
//       measures that a completed, VERIFIED F84 run sitting UNCLOSED moves ZERO run rows — only the EXPLICIT F85
//       call persists exactly one outcome run; a fail-closed halt persists ZERO.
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
  EXECUTION_OUTCOME_VERSION,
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

// REAL UNBOUND chain: F81 unbound plan -> F82 candidate (no acceptedPlan bound) -> F83 SEAM authorization.
async function seamAuthorizedRun(label) {
  const plan = buildUnboundPlan(label, [roStep("clock.now"), roStep("system.health")]);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: capRefs(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const candidate = mat.candidate;
  const auth = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
  assert.equal(auth.ok, true, JSON.stringify(auth.errors));
  assert.equal(auth.authorization.decision, "AUTHORIZED");
  assert.equal(auth.authorization.objectiveId, null, "precondition: the SEAM authorization carries the null objective identity (F105->F106 branch)");
  const exec = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, principal: principal(TEN), traceId: `f107-${label}-${randomUUID()}`, now: NOW });
  assert.equal(exec.admitted, true, JSON.stringify(exec.errors));
  assert.equal(exec.executionCalls, 1);
  assert.equal(exec.status, "SUCCEEDED", JSON.stringify(exec.run && exec.run.error));
  assert.equal(exec.verification.verified, true);
  assert.equal(exec.executionProof.status, "COMPLETED");
  return { exec, auth: auth.authorization, candidate };
}

async function insertRunVariant(baseRun, mutate, tenant = TEN) {
  const id = `f107-variant-${randomUUID().slice(0, 8)}`;
  const rec = structuredClone(baseRun);
  rec.agentRunId = id;
  mutate(rec);
  const ctx = { tenantId: tenant, traceId: "f107-seed" };
  await svc.agent.runs.create(ctx, { taskClass: "L0_DIRECT", actorId: baseRun.actorId ?? "ops", runId: id });
  await svc.agent.store.updateRun(ctx, id, { result: rec });
  return id;
}

let svc;

describe("FOUNDATION-107 — F84 execution result -> explicit F85 closure -> ExecutionOutcome / refusal -> STOP (real seam authorizations)", () => {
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

  // (1) THE SEAM HANDOFF + (2) EXECUTED != CLOSED: a REAL F83 SEAM authorization -> F84 verified run sits
  //     UNCLOED (zero outcome movement); the EXPLICIT F85 call closes it to VERIFIED_SUCCESS, linking the exact
  //     run + proof + authorization, persisting exactly one outcome run, adding ZERO execution/approval/LLM,
  //     and STOPs (no downstream consumption / continuation surface escapes).
  it("F107-1 an explicit F85 closure of a real UNBOUND SEAM executed result yields VERIFIED_SUCCESS linked to the exact run+proof+authorization, moves ZERO until invoked, persists exactly one outcome and STOPs", async () => {
    const { exec, auth, candidate } = await seamAuthorizedRun("handoff");

    // EXECUTED != CLOSED: the completed, verified run sitting uninvoked moves NOTHING (no implicit closure).
    const executed = await svc.agent.store.counts();
    await Promise.resolve();
    const held = await svc.agent.store.counts();
    assert.equal(held.runs, executed.runs, "an executed+verified run is NOT auto-closed — a verified result is not an outcome yet");

    // THE audited explicit F85 invocation -> inert ExecutionOutcome.
    const gwBefore = svc.runtime.gateway.calls;
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: exec.agentRunId, principal: principal(TEN), traceId: `f107-1-${randomUUID()}`, authorization: auth, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.equal(c.verified, true, "the EXISTING verification, mirrored, never manufactured");
    assert.equal(c.executionCalls, 0, "F85 never re-executes");
    assert.equal(c.newAgentRuns, 0, "F85 never creates a 2nd AgentRun");
    // frontier link: the outcome REFERENCES the exact F84 run + its proof + the reused authorization identity.
    assert.equal(c.outcome.agentRunId, exec.agentRunId, "the outcome references the exact F84 run");
    assert.equal(c.outcome.proofRunId, exec.executionProof.runId, "the outcome carries the F84 proof run id (execution<->result link)");
    assert.equal(c.outcome.authorizationId, auth.authorizationId, "the authorization provenance is preserved, never re-decided");
    assert.equal(c.outcome.tenantId, TEN);
    assert.equal(c.outcome.representation, "EXECUTION_OUTCOME");
    assert.equal(c.outcome.version, EXECUTION_OUTCOME_VERSION);
    assert.ok(c.outcome.verified && c.outcome.finalized && c.outcome.statusCompleted && c.outcome.allStepsCompleted, "the semantic floor is genuinely all-true (§6.2)");
    assert.equal(validateExecutionOutcome(c.outcome).ok, true, "validated by the EXISTING F85 authority");
    assert.equal(c.outcome.outcomeHash, computeExecutionOutcomeHash(c.outcome), "identity reconstructs via the ONE existing hash authority");
    assert.equal(c.outcome.outcomeId, deriveExecutionOutcomeId(c.outcome));

    // honest two-sided effect: exactly ONE outcome run persisted; ZERO execution / approval / LLM/gateway added.
    const afterClose = await svc.agent.store.counts();
    assert.equal(afterClose.runs, held.runs + 1, "the explicit closure persists exactly one executionOutcome run");
    assert.equal(afterClose.executions, executed.executions, "the closure adds ZERO tool executions");
    assert.equal(afterClose.approvals, executed.approvals, "the closure manufactures NO approval");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "the closure adds ZERO LLM/gateway calls");
    const row = await svc.agent.store.findRun(TEN, c.outcomeId);
    assert.ok(row && row.result.representation === "EXECUTION_OUTCOME", "the persisted row is the inert outcome");

    // STOP: the closure result exposes no downstream consumption / projection / continuation surface.
    for (const banned of ["projection", "consumed", "continuation", "nextOutcome", "requiresApproval"]) {
      assert.ok(!(banned in c), `no ${banned} field escapes the closure (STOP — the frontier terminates here)`);
    }
  });

  // A fail-closed halt (no ExecutionProof) persists ZERO and never fabricates a success — distinct from a
  // NOT_VERIFIED closure. (Re-checks the frontier's three-way DISJOINTness from the executed side.)
  it("F107-2 a halt (absent proof) on a real executed run is refused without persisting an outcome (halt != closure != promotion)", async () => {
    const { exec, auth, candidate } = await seamAuthorizedRun("halt");
    const id = await insertRunVariant(exec.run, (rec) => { rec.executionProof = null; });
    const before = await svc.agent.store.counts();
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: id, principal: principal(TEN), traceId: `f107-2-${randomUUID()}`, authorization: auth, candidate, now: NOW });
    assert.equal(c.admitted, false, JSON.stringify(c.errors));
    assert.equal(c.outcome, null);
    assert.ok(c.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "a fail-closed halt persists NO outcome run");
    assert.equal(after.executions, before.executions, "a halt adds ZERO executions");
  });

  // STOP structural guarantee: THIS frontier file never imports nor invokes the downstream consumption /
  // projection authority (F86) or any continuation (F87-F89) — closure is the terminal step.
  it("F107-3 the F107 frontier never imports nor invokes the downstream consumption/continuation authority (STOP)", () => {
    const src = fs.readFileSync(new URL(import.meta.url), "utf8");
    // Detect an actual IMPORT (module path) or INVOCATION (open paren), so the scanning regex/comment text
    // itself is not mistaken for a use.
    assert.ok(!/from\s+"[^"\n]*outcome-consumption/.test(src), "no import of the F86 consumption seam");
    assert.ok(!/consumeVerifiedExecutionOutcome\s*\(/.test(src), "no invocation of the F86 consumer");
    assert.ok(!/proposeContinuationFromOutcome\s*\(/.test(src), "no invocation of the F87 continuation proposal");
    assert.ok(!/acceptContinuationProposal\s*\(/.test(src), "no invocation of the F88 continuation acceptance");
    assert.ok(!/reenterAcceptedObjectiveForReasoning\s*\(/.test(src), "no invocation of the F89 reasoning re-entry");
  });
});

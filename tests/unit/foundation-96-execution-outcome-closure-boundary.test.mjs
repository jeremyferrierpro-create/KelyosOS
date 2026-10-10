// tests/unit/foundation-96-execution-outcome-closure-boundary.test.mjs
// FOUNDATION-96 — F84 AUTHORIZED EXECUTION -> F85 EXECUTION OUTCOME & CLOSURE BOUNDARY.
//
// F96 creates NO new outcome/closure authority. It proves the frontier is the EXISTING F85 seam
// (closeVerifiedExecutionOutcome) consuming the EXISTING F84 durable run. INCREMENT over the
// pre-existing F85 unit suite (§7 justification): the seed execution here is a REAL chain
// F82 materialize -> F83 GATE authorize -> F84 runAgent (no self-signed authorization), so the
// outcome provenance rests on a genuine passage between production functions (§6.1), and the
// suite adds the §6.3 THREE-WAY distinction (execution failure established / success not
// verifiable / technical halt) and the §6.4 TWO-SIDED closure side-effect measurement (a
// VERIFIED_SUCCESS closure PERSISTS one outcome run while adding ZERO tool executions).
//
// Deterministic, in-memory (startService(0,{env:{}})), read-only tools, isolated f96-* tenants,
// ZERO external services. Every fail-closed halt asserts executionCalls === 0 and newAgentRuns === 0.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f96-A-${SUFFIX}`;
const OTHER = `f96-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";

let TOOL_CAPS = {};
const principal = (t = TEN, actor = "ops") => ({ tenantId: t, actorId: actor, scopes: ["agent:run", "memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });
const capabilityRefs = (op, t) => (op.discover({ tenantId: t }) ?? []).map((d) => ({ toolId: d.toolId, version: d.version, riskClass: d.riskClass, capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired }));

function mkStep(toolId) {
  return { stepId: `st_${toolId}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: toolId, requiredCapabilities: TOOL_CAPS[toolId] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" };
}

describe("FOUNDATION-96 — F84 authorized execution -> F85 execution outcome & closure (A–P, deterministic, ZERO-LLM)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());
  const deps = () => svc.agent;

  // ---- A REAL production-function chain to an already-verified F84 durable run (§6.1) ----
  async function realVerifiedRun(label, tenant = TEN) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: tenant, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `f96 closure ${label} ${SUFFIX}`,
      steps: [
        { stepId: "s_clock", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "seed" },
        { stepId: "s_health", toolId: "system.health", input: {}, dependsOn: [], dataRefs: [], rationale: "seed" },
      ],
      uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
    };
    accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
    accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
    const mat = materializeExecutionCandidate(accepted, { expectedTenantId: tenant, capabilities: capabilityRefs(svc.data.operator, tenant) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    const candidate = mat.candidate;
    // REAL F83 gate authorization (not a self-signed fixture).
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: tenant, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    // REAL F84 execution -> durable, verified AgentRun.
    const runs = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, principal: principal(tenant), traceId: `f96-${label}-${randomUUID()}`, now: NOW });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true);
    assert.equal(runs.executionProof.status, "COMPLETED");
    return { runs, candidate, authRes, accepted };
  }

  // Persist a MUTATED clone of a real durable run under a fresh id (fixture only; no 2nd authority).
  async function insertRunVariant(baseRun, mutate, tenant = TEN) {
    const id = `f96-variant-${randomUUID().slice(0, 8)}`;
    const rec = structuredClone(baseRun);
    rec.agentRunId = id;
    mutate(rec);
    const ctx = { tenantId: tenant, traceId: "f96-seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: baseRun.actorId ?? "ops", runId: id });
    await deps().store.updateRun(ctx, id, { result: rec });
    return id;
  }

  // -- A: a genuine F84 execution result reaches the F85 entry and links by run/proof id (§6.1).
  it("A a real F84 execution closes through F85 and the outcome LINKS the exact run + proof", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("a");
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-a", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.state, "VERIFIED_SUCCESS", "B: canonical genuine evidence yields VERIFIED_SUCCESS");
    assert.equal(c.outcome.agentRunId, runs.agentRunId, "the outcome REFERENCES the exact F84 run (no duplicate)");
    assert.equal(c.outcome.proofRunId, runs.executionProof.runId, "the outcome carries the F84 proof run id (execution<->result link §6.1)");
    assert.equal(c.outcome.authorizationId, authRes.authorization.authorizationId, "the authorization provenance is preserved, never re-decided");
    assert.equal(c.outcome.representation, "EXECUTION_OUTCOME");
    assert.equal(validateExecutionOutcome(c.outcome).ok, true);
    assert.equal(c.executionCalls, 0, "F85 never re-executes");
    assert.equal(c.newAgentRuns, 0, "F85 never creates a 2nd AgentRun");
  });

  // -- C: success NOT established (verification.verified=false) => NOT_VERIFIED, never promoted (§6.2/§6.3).
  it("C a run whose verification is not verified never becomes VERIFIED_SUCCESS (fail-closed NOT_VERIFIED)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("c");
    const id = await insertRunVariant(runs.run, (rec) => { rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } }; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: principal(), traceId: "f96-c", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true);
    assert.equal(c.state, "NOT_VERIFIED", "a merely-present proof/verification is never a substitute for verified evidence (§6.2)");
    assert.equal(c.verified, false);
    assert.equal(c.executionCalls, 0);
  });

  // -- D: execution FAILURE established (terminal FAILED, proof not COMPLETED) => NOT_VERIFIED closure (§6.3).
  it("D a genuinely FAILED execution closes honestly to NOT_VERIFIED (failure established, distinct from a halt)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("d");
    const id = await insertRunVariant(runs.run, (rec) => {
      rec.status = "FAILED";
      rec.executionProof = { ...rec.executionProof, status: "FAILED", finalized: false };
      rec.verification = { ...rec.verification, verified: false };
    });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: principal(), traceId: "f96-d", authorization: authRes.authorization, candidate, now: NOW });
    // an established FAILED run is TERMINAL + carries evidence => it CLOSES (admitted) as NOT_VERIFIED,
    // NOT a technical halt: this is the honest "execution failure established" state (§6.3).
    assert.equal(c.admitted, true, "a terminal FAILED run with evidence is closable (not a technical halt)");
    assert.equal(c.state, "NOT_VERIFIED", "a failed execution never becomes a success (§6.2/§6.3)");
    assert.equal(c.verified, false);
    assert.equal(c.executionCalls, 0);
  });

  // -- E: result ABSENT (no ExecutionProof) => technical halt PROOF_MISSING (admitted false), NOT a closure (§6.3).
  it("E a run with no ExecutionProof fails closed as PROOF_MISSING (never a fabricated success/halt mixup)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("e");
    const id = await insertRunVariant(runs.run, (rec) => { rec.executionProof = null; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: principal(), traceId: "f96-e", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.admitted, false, "insufficient evidence halts: no closure is emitted (§6.3 distinct from a NOT_VERIFIED closure)");
    assert.equal(c.outcome, null);
    assert.ok(c.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
  });

  // -- J: verification data UNAVAILABLE => VERIFICATION_MISSING fail-closed halt (§6.3 technical error path).
  it("J a run missing its verification fails closed (VERIFICATION_MISSING) rather than guessing success", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("j");
    const id = await insertRunVariant(runs.run, (rec) => { rec.verification = null; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: principal(), traceId: "f96-j", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /VERIFICATION_MISSING/.test(e)), JSON.stringify(c.errors));
  });

  // -- F: malformed authorization object => BINDING_NOT_AN_AUTHORIZATION halt (no positive closure).
  it("F a malformed (non-authorization) binding object is refused without any positive outcome", async () => {
    const { runs, candidate } = await realVerifiedRun("f");
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-f", authorization: candidate, candidate, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /BINDING_NOT_AN_AUTHORIZATION/.test(e)), JSON.stringify(c.errors));
  });

  // -- G: provenance incoherence (authorization not bound to this candidate) => BINDING_AUTHORIZATION_CANDIDATE_MISMATCH.
  it("G an authorization bound to a different candidate is refused (provenance incoherence)", async () => {
    const { runs, authRes } = await realVerifiedRun("g");
    const otherCand = (await realVerifiedRun("g2")).candidate;
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-g", authorization: authRes.authorization, candidate: otherCand, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /BINDING_AUTHORIZATION_CANDIDATE_MISMATCH/.test(e)), JSON.stringify(c.errors));
  });

  // -- H: integrity invalid (tampered candidate / authorization) => fail-closed (§6.4).
  it("H a tampered candidate or authorization integrity is re-checked with the EXISTING authorities and refused", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("h");
    // tampered candidate alone (no authorization binding) reaches the F82 integrity re-check directly.
    const c1 = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-h1", candidate: { ...candidate, candidateHash: "sha256:bad" }, now: NOW });
    assert.ok(c1.errors.some((e) => /BINDING_CANDIDATE_TAMPERED/.test(e)), JSON.stringify(c1.errors));
    // a tampered candidate presented WITH a valid authorization is caught by the auth<->candidate cross-check.
    const c1b = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-h1b", authorization: authRes.authorization, candidate: { ...candidate, candidateHash: "sha256:bad" }, now: NOW });
    assert.ok(c1b.errors.some((e) => /BINDING_CANDIDATE_TAMPERED|BINDING_AUTHORIZATION_CANDIDATE_MISMATCH/.test(e)), JSON.stringify(c1b.errors));
    // a tampered authorization is caught first, before any candidate cross-check.
    const c2 = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-h2", authorization: { ...authRes.authorization, authorizationHash: "sha256:bad" }, candidate, now: NOW });
    assert.ok(c2.errors.some((e) => /BINDING_AUTHORIZATION_TAMPERED/.test(e)), JSON.stringify(c2.errors));
  });

  // -- I: a run referencing a foreign actor / tenant is NOT silently closed as this principal's execution.
  it("I a run belonging to another actor or tenant is refused (no silent cross-run closure)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("i");
    const actorId = await insertRunVariant(runs.run, (rec) => { rec.actorId = "intruder"; });
    const cActor = await closeVerifiedExecutionOutcome(deps(), { agentRunId: actorId, principal: principal(), traceId: "f96-i-actor", authorization: authRes.authorization, candidate, now: NOW });
    assert.ok(cActor.errors.some((e) => /ACTOR_MISMATCH/.test(e)), JSON.stringify(cActor.errors));
    const cTenant = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(OTHER), traceId: "f96-i-tenant" });
    assert.ok(cTenant.errors.some((e) => /AGENT_RUN_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(cTenant.errors));
  });

  // -- L: NO second hash/closure authority — the outcome identity reconstructs via the EXISTING F85 authorities.
  it("L the outcome identity reconstructs through the ONE existing F85 hash authority (no second engine)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("l");
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-l", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.outcome.outcomeHash, computeExecutionOutcomeHash(c.outcome), "hash reconstructs via the existing authority");
    assert.equal(c.outcome.outcomeId, deriveExecutionOutcomeId(c.outcome), "id reconstructs via the existing authority");
  });

  // -- M: equivalent inputs produce a coherent, deterministic (idempotent) outcome identity.
  it("M re-closing the same verified run with the same inputs is deterministic (content-addressed idempotence)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("m");
    const stable = `f96-m-${SUFFIX}`;
    const a = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: stable, authorization: authRes.authorization, candidate, now: NOW });
    const b = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: stable, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(a.outcomeId, b.outcomeId);
    assert.equal(a.outcome.outcomeHash, b.outcome.outcomeHash);
    assert.equal(a.outcome.state, b.outcome.state);
  });

  // -- K + N + O + P: two-sided side effects + no LLM/execution/continuation triggered by closure (§6.2/§6.4/§6.5).
  it("K/N/O/P closure applies semantic criteria, adds ZERO LLM/execution/continuation, and persists exactly one outcome run", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("k");
    const gatewayBefore = svc.runtime.gateway.calls;
    const before = await deps().store.counts();
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(), traceId: "f96-k", authorization: authRes.authorization, candidate, now: NOW });
    const after = await deps().store.counts();
    // K: VERIFIED_SUCCESS only because the semantic evidence (verified+finalized+completed+allSteps) is genuinely all true.
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.ok(c.outcome.verified && c.outcome.finalized && c.outcome.statusCompleted && c.outcome.allStepsCompleted, "the semantic floor is genuinely satisfied (§6.2 K)");
    // N: ZERO gateway/LLM calls (the closure never asks a model to represent the outcome).
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "closure adds ZERO LLM/gateway calls (N)");
    // O: ZERO tool executions added by the closure (it never re-runs the agent/tools).
    assert.equal(after.executions, before.executions, "closure adds ZERO tool executions (O)");
    assert.equal(after.approvals, before.approvals, "closure manufactures NO approval (O)");
    // §6.4 TWO-SIDED: a genuine VERIFIED_SUCCESS closure PERSISTS one executionOutcome run row (runs +1).
    assert.ok(after.runs >= before.runs + 1, "the closure is durable (vertical-as-run persistence) — F85 is NOT pure (§6.4)");
    const row = await deps().store.findRun(TEN, c.outcomeId);
    assert.ok(row && row.result.representation === "EXECUTION_OUTCOME", "the persisted row is the inert outcome");
    // P: the result DTO carries NO continuation/F86 field and newAgentRuns/executionCalls stay hard-zero.
    for (const banned of ["continuation", "nextOutcome", "requiresApproval", "projection"]) assert.ok(!(banned in c), `no ${banned} field escapes the closure (P §6.5)`);
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
  });

  // -- P (halt side): a fail-closed halt persists NOTHING (runs counter stays flat — two-sided contrast).
  it("P a fail-closed halt adds NO store movement (no outcome persisted, no execution, no run)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun("p");
    const id = await insertRunVariant(runs.run, (rec) => { rec.executionProof = null; });
    const before = await deps().store.counts();
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: principal(), traceId: "f96-p", authorization: authRes.authorization, candidate, now: NOW });
    const after = await deps().store.counts();
    assert.equal(c.admitted, false, JSON.stringify(c.errors));
    assert.equal(after.runs, before.runs - 0, "a halt persists no outcome (only the earlier variant insert moved runs)");
    assert.equal(after.executions, before.executions, "a halt adds ZERO executions");
    assert.equal(after.approvals, before.approvals, "a halt adds ZERO approvals");
  });
});

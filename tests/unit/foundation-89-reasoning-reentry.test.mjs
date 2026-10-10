// tests/unit/foundation-89-reasoning-reentry.test.mjs
// FOUNDATION-89 — ACCEPTED OBJECTIVE -> REASONING RE-ENTRY BOUNDARY (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION).
// Proves the §18 matrix (A accepted objective -> ReasoningRequest / B tampered objective -> rejected /
// C foreign tenant -> rejected / D missing principal -> AUTH_REQUIRED / E provenance preserved /
// F deterministic replay / G no planner / H no LLM / I no execution / J no automatic continuation / never recalls F87/F88).
// F89 RE-ENTERS a REAL F88 ACCEPTED CognitiveObjective THROUGH the EXISTING, generic F78 toReasoningRequest — producing
// ONLY a ReasoningRequest and NEVER a ReasoningInput / PlanProposal / candidate / authorization. Every path shows
// LLM / planner / execution / agent-run / tool / outcome deltas === 0, no downstream stage created, and NOTHING persisted.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  computeExecutionCandidateHash,
  deriveExecutionCandidateId,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
  validateCognitiveObjective,
  deriveReasoningRequestId,
  computeReasoningRequestHash,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";
import { reenterAcceptedObjectiveForReasoning } from "../../services/api/dist/reasoning-reentry.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f89-A-${SUFFIX}`;
const OTHER = `f89-B-${SUFFIX}`;
const NOW = "2026-10-08T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMISSIONS = [];

function mkStep(toolId, caps, over = {}) {
  return {
    stepId: over.stepId ?? `st_${toolId}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: toolId,
    requiredCapabilities: over.requiredCapabilities ?? [...caps], inputs: over.inputs ?? {},
    dependencies: over.dependencies ?? [], dataRefs: over.dataRefs ?? [], riskClass: over.riskClass ?? "L0",
    mutationPotential: over.mutationPotential ?? "READ_ONLY", materializationStatus: over.materializationStatus ?? "READY",
  };
}

function mkCandidate(tenantId, steps, over = {}) {
  const base = {
    candidateId: "", version: "f82.1", tenantId,
    acceptedPlanId: over.acceptedPlanId ?? `ap_${SUFFIX}`, acceptedPlanHash: over.acceptedPlanHash ?? `aph_${SUFFIX}`,
    proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`, contextHash: `ctx_${SUFFIX}`,
    objectiveId: over.objectiveId ?? null, objectiveHash: over.objectiveHash ?? null, reasoningInputId: null, requestId: null,
    objective: over.objective ?? `reasoning reentry ${SUFFIX}`, steps, readiness: over.readiness ?? "READY", blockers: over.blockers ?? [],
    representation: "EXECUTION_CANDIDATE", candidateHash: "",
  };
  base.candidateHash = computeExecutionCandidateHash(base);
  base.candidateId = deriveExecutionCandidateId(base);
  return base;
}

function mkAuthorization(tenantId, candidate, decision, over = {}) {
  const base = {
    authorizationId: "", version: "f83.1", tenantId, decision,
    reasons: over.reasons ?? (decision === "AUTHORIZED" ? [] : ["TEST_SEED"]),
    candidateId: candidate.candidateId, candidateHash: candidate.candidateHash,
    acceptedPlanId: candidate.acceptedPlanId, acceptedPlanHash: candidate.acceptedPlanHash,
    objectiveId: candidate.objectiveId ?? null, objectiveHash: candidate.objectiveHash ?? null,
    riskCeiling: over.riskCeiling ?? "L0", approvalAboveRisk: over.approvalAboveRisk ?? null,
    provenance: { actorId: over.actorId ?? "ops", decidedBy: "F83.AuthorizationPolicyGate", basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy" },
    representation: "EXECUTION_AUTHORIZATION", authorizationHash: "",
  };
  base.authorizationHash = computeExecutionAuthorizationHash(base);
  base.authorizationId = deriveExecutionAuthorizationId(base);
  return base;
}

function mkPrincipal(over = {}) {
  return {
    tenantId: over.tenantId ?? TEN, actorId: over.actorId ?? "ops",
    scopes: over.scopes ?? ["agent:run", ...TOOL_PERMISSIONS], role: "member", expiresAt: Date.now() + 120_000,
  };
}

describe("FOUNDATION-89 — Accepted Objective -> Reasoning Re-entry (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION)", () => {
  let svc;

  before(async () => {
    svc = await startService(0, { env: {} });
    const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
    TOOL_CAPS = {};
    TOOL_PERMISSIONS = [];
    for (const d of descriptors) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") {
        TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
        for (const p of d.requiredPermissions ?? []) if (!TOOL_PERMISSIONS.includes(p)) TOOL_PERMISSIONS.push(p);
      }
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  const deps = () => svc.agent;
  const ctx = (tenant = TEN) => ({ tenantId: tenant, traceId: "f89-seed", actorId: "ops" });
  const intent = () => ({ subject: "follow-up review", reason: "optional human reason" });
  const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

  async function seedVerifiedRun(tenant = TEN) {
    const cand = mkCandidate(tenant, [mkStep("clock.now", TOOL_CAPS["clock.now"]), mkStep("system.health", TOOL_CAPS["system.health"])]);
    const auth = mkAuthorization(tenant, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal({ tenantId: tenant }), traceId: `seed-${randomUUID()}` });
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.verification.verified, true);
    return { r, auth, cand };
  }

  async function seedClosedOutcome(tenant = TEN) {
    const s = await seedVerifiedRun(tenant);
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: s.r.agentRunId, principal: mkPrincipal({ tenantId: tenant }), traceId: `close-${randomUUID()}`, authorization: s.auth, candidate: s.cand, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    return { ...s, closure: c, outcomeId: c.outcomeId, outcome: c.outcome };
  }

  // Real F85 -> F87 -> F88 chain => a genuine, EXPLICITLY-ACCEPTED governed CognitiveObjective (post-F76).
  async function acceptedObjective(tenant = TEN) {
    const s = await seedClosedOutcome(tenant);
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: s.outcomeId, principal: mkPrincipal({ tenantId: tenant }), traceId: "t-propose", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p.errors));
    const a = await acceptContinuationProposal(deps(), { proposal: p.proposal, principal: mkPrincipal({ tenantId: tenant }), traceId: "t-accept", decision: "ACCEPT", objectiveDraft: draft(p.proposal) });
    assert.equal(a.decision, "ACCEPTED", JSON.stringify(a.errors));
    return { objective: a.objective, provenance: a.acquisition.provenance, proposal: p.proposal, acceptance: a };
  }

  const runCount = async (tenant = TEN) => (await deps().store.listRuns(ctx(tenant))).length;
  const gw = () => svc.runtime?.gateway?.calls ?? 0;

  // -- §18 A HAPPY PATH: accepted F88 objective -> F89 -> real ReasoningRequest (F78 authority reused).
  it("F89-A an F88 ACCEPTED objective re-enters through the EXISTING F78 into a governed ReasoningRequest (zero deltas, no writes)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const beforeRuns = await runCount();
    const beforeGw = gw();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-a", provenance, readiness: "READY" });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.outcome, "REENTERED");
    assert.equal(r.reentered, true);
    assert.ok(r.request, "a ReasoningRequest is produced");
    // F78 request integrity: the request identity reconstructs from its own core (single hashContent §15).
    const { requestId: _rid, requestHash: _rh, ...reqCore } = r.request;
    assert.equal(deriveReasoningRequestId(reqCore), r.request.requestId, "the request id reconstructs (F78 identity, no second hash)");
    assert.equal(computeReasoningRequestHash(reqCore), r.request.requestHash, "the request hash reconstructs (F78 fingerprint)");
    assert.equal(r.request.tenantId, TEN, "the request tenant comes from the authenticated principal (§13)");
    assert.equal(r.request.objectiveId, objective.objectiveId, "the request binds the accepted objective identity (no rebuild §12)");
    assert.equal(r.objectiveId, r.request.objectiveId);
    assert.equal(r.objectiveHash, r.request.objectiveHash, "the objective hash is the EXISTING F74 fingerprint (no second hash §15)");
    assert.ok(r.requestId === r.request.requestId && typeof r.request.requestHash === "string" && r.request.requestHash.length > 0, "F78 produces the request identity via the ONE hashContent");
    // §7 RE-ENTRY != PLANNING — no downstream stage is created.
    assert.equal(r.reasoningInputCreated, false);
    assert.equal(r.planProposalCreated, false);
    assert.equal(r.executionCandidateCreated, false);
    assert.equal(r.executionAuthorizationCreated, false);
    // §8/§9/§10 inertness observable.
    assert.equal(r.llmCalls, 0);
    assert.equal(r.plannerCalls, 0);
    assert.equal(r.executionCalls, 0);
    assert.equal(r.agentRuns, 0);
    assert.equal(r.toolExecutions, 0);
    assert.equal(r.outcomeDelta, 0);
    // §17 nothing persisted; §8 no LLM/gateway movement.
    assert.equal(await runCount(), beforeRuns, "F89 persists nothing (no new run row)");
    assert.equal(gw(), beforeGw, "F89 makes ZERO LLM/gateway calls");
    assert.ok(r.provenance.notASourceOfTruth && r.provenance.f78Canonical && r.provenance.reentryNotPlanning && r.provenance.neverCallsF79F80);
  });

  // -- §18 B TAMPERED OBJECTIVE: a modified objective is refused by F78 (which re-derives the F74 id).
  it("F89-B a tampered accepted objective is REJECTED (objective integrity via the existing F74 authority §12)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const tampered = { ...objective, subject: objective.subject + " (tampered)" }; // objectiveId no longer matches core
    assert.equal(validateCognitiveObjective(tampered, TEN).ok, false, "sanity: the tampered objective fails F74");
    const r = reenterAcceptedObjectiveForReasoning({ objective: tampered, principal: mkPrincipal(), traceId: "t-b", provenance });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null, "a tampered objective NEVER fabricates a ReasoningRequest");
    assert.equal(r.reason, "OBJECTIVE_ID_MISMATCH", JSON.stringify(r.errors));
  });

  // -- §18 C FOREIGN TENANT: a foreign principal cannot re-enter another tenant's objective.
  it("F89-C a foreign-tenant principal is REJECTED (tenant isolation §13, enforced by F78)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal({ tenantId: OTHER }), traceId: "t-c", provenance });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null);
    assert.equal(r.reason, "OBJECTIVE_TENANT_MISMATCH", JSON.stringify(r.errors));
  });

  // -- §18 D MISSING PRINCIPAL: fails closed before any re-entry.
  it("F89-D a missing principal fails closed (AUTH_REQUIRED §13)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: null, traceId: "t-d", provenance });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null);
    assert.equal(r.reason, "AUTH_REQUIRED", JSON.stringify(r.errors));
  });

  // -- §18 E PROVENANCE PRESERVED: the continuation provenance carried by the F88 acquisition survives re-entry.
  it("F89-E the F88 continuation provenance is PRESERVED on the ReasoningRequest (§14, no silent destruction)", async () => {
    const { objective, provenance, proposal } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-e", provenance, readiness: "READY" });
    assert.equal(r.outcome, "REENTERED", JSON.stringify(r.errors));
    assert.ok(r.request.provenance, "the request carries the preserved provenance");
    assert.equal(r.request.provenance.sourceRef, proposal.proposalId, "the continuation link (sourceRef = proposalId) is preserved (§14)");
    assert.equal(r.request.provenance.tenantId, TEN, "the provenance tenant is intact");
  });

  // -- §18 F DETERMINISTIC REPLAY: same objective + principal + provenance + readiness => identical ReasoningRequest.
  it("F89-F deterministic replay: same input yields an identical ReasoningRequest and writes nothing", async () => {
    const { objective, provenance } = await acceptedObjective();
    const beforeRuns = await runCount();
    const a = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-f", provenance, readiness: "READY" });
    const b = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-f", provenance, readiness: "READY" });
    assert.equal(a.outcome, "REENTERED", JSON.stringify(a.errors));
    assert.equal(b.outcome, "REENTERED", JSON.stringify(b.errors));
    assert.equal(a.requestId, b.requestId, "the request identity is content-bound and stable (§16)");
    assert.deepEqual(a.request, b.request, "same input => identical ReasoningRequest (pure F78 projection)");
    assert.equal(await runCount(), beforeRuns, "double re-entry writes nothing (no store, no loop)");
  });

  // -- §18 G/H/I NO PLANNER / NO LLM / NO EXECUTION aggregate: every path reports zero counters, no gateway movement.
  it("F89 G/H/I aggregate: every F89 path (reentered + rejected) reports zero LLM / planner / execution / agent-run / tool / outcome", async () => {
    const { objective, provenance } = await acceptedObjective();
    const beforeGw = gw();
    const cases = [
      reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "agg-a", provenance }),
      reenterAcceptedObjectiveForReasoning({ objective, principal: null, traceId: "agg-np", provenance }),
      reenterAcceptedObjectiveForReasoning({ objective: null, principal: mkPrincipal(), traceId: "agg-no" }),
      reenterAcceptedObjectiveForReasoning({ objective: { ...objective, tenantId: OTHER }, principal: mkPrincipal({ tenantId: OTHER }), traceId: "agg-fgn" }),
    ];
    for (const r of cases) {
      assert.equal(r.llmCalls, 0);
      assert.equal(r.plannerCalls, 0);
      assert.equal(r.executionCalls, 0);
      assert.equal(r.agentRuns, 0);
      assert.equal(r.toolExecutions, 0);
      assert.equal(r.outcomeDelta, 0);
      assert.equal(r.reasoningInputCreated, false);
      assert.equal(r.planProposalCreated, false);
    }
    assert.equal(gw(), beforeGw, "F89 triggers ZERO gateway/LLM calls across all paths");
  });

  // -- §18 J NO AUTOMATIC CONTINUATION: F89 STOPs at the ReasoningRequest — never recalls F87/F88, never feeds F79/F80.
  it("F89-J no automatic continuation: re-entry STOPs at the ReasoningRequest — no run/planner/gateway/authorization downstream (F79+ = 0 calls)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const beforeRuns = await runCount();
    const beforeGw = gw();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-j", provenance, readiness: "READY" });
    assert.equal(r.outcome, "REENTERED", JSON.stringify(r.errors));
    assert.equal(await runCount(), beforeRuns, "re-entry created no run / execution / loop downstream");
    assert.equal(gw(), beforeGw, "re-entry triggered ZERO LLM/gateway calls (no F79/F80 planner re-entry)");
    assert.equal(r.plannerCalls, 0);
    assert.equal(r.executionCalls, 0);
    assert.equal(r.provenance.neverCallsF79F80, true);
  });

  // -- §4 boundary integrity: a NON-accepted shape (a raw proposal / candidate) is refused — reentry never bypasses F76.
  it("F89-extra a non-accepted objective shape is REJECTED (only a post-F76 accepted objective may re-enter §4/§12)", async () => {
    const { proposal } = await acceptedObjective();
    // A F87 continuation proposal is NOT an accepted objective (carries proposalId, no objectiveId).
    const r = reenterAcceptedObjectiveForReasoning({ objective: proposal, principal: mkPrincipal(), traceId: "t-x" });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null);
    assert.equal(r.reason, "OBJECTIVE_NOT_ACCEPTED", JSON.stringify(r.errors));
  });
});

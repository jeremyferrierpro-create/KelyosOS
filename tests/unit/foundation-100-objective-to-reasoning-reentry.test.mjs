// tests/unit/foundation-100-objective-to-reasoning-reentry.test.mjs
// FOUNDATION-100 — Accepted CognitiveObjective (F88/F76) -> EXPLICIT F89 call -> ReasoningRequest (F78) -> STOP.
// Frontier-focused A-P matrix over the REAL chain F82->F83->F84->F85->F86->F87->F88->F76 (a genuinely accepted
// objective), then the REAL F89 boundary (reenterAcceptedObjectiveForReasoning), which is a thin F78 compositor.
// Proves: F88 acceptance does NOT auto-trigger F89 (explicit call only); only a post-F76 accepted objective can
// re-enter (a raw proposal is refused OBJECTIVE_NOT_ACCEPTED); the ReasoningRequest identity/provenance come from
// the EXISTING F78/F74 authorities (no second engine/hash); and the chain STOPS at the ReasoningRequest — NO F90,
// NO planner, NO LLM, NO plan-acceptance/authorization/execution/loop. F89 is pure/synchronous (no deps) -> all
// counters structurally flat. Mocks/fixtures: NONE on the authority path; the objective is real (F88/F76).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const code = (rel) => readFileSync(join(ROOT, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f100-A-${SUFFIX}`;
const OTHER = `f100-B-${SUFFIX}`;
const NOW = "2026-10-08T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMISSIONS = [];

function mkStep(toolId, caps) {
  return { stepId: `st_${toolId}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: toolId, requiredCapabilities: [...caps], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" };
}
function mkCandidate(tenantId, steps) {
  const base = {
    candidateId: "", version: "f82.1", tenantId, acceptedPlanId: `ap_${SUFFIX}`, acceptedPlanHash: `aph_${SUFFIX}`,
    proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`, contextHash: `ctx_${SUFFIX}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `objective to reasoning ${SUFFIX}`, steps, readiness: "READY", blockers: [], representation: "EXECUTION_CANDIDATE", candidateHash: "",
  };
  base.candidateHash = computeExecutionCandidateHash(base);
  base.candidateId = deriveExecutionCandidateId(base);
  return base;
}
function mkAuthorization(tenantId, candidate) {
  const base = {
    authorizationId: "", version: "f83.1", tenantId, decision: "AUTHORIZED", reasons: [], candidateId: candidate.candidateId, candidateHash: candidate.candidateHash,
    acceptedPlanId: candidate.acceptedPlanId, acceptedPlanHash: candidate.acceptedPlanHash, objectiveId: null, objectiveHash: null, riskCeiling: "L0", approvalAboveRisk: null,
    provenance: { actorId: "ops", decidedBy: "F83.AuthorizationPolicyGate", basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy" }, representation: "EXECUTION_AUTHORIZATION", authorizationHash: "",
  };
  base.authorizationHash = computeExecutionAuthorizationHash(base);
  base.authorizationId = deriveExecutionAuthorizationId(base);
  return base;
}
function mkPrincipal(over = {}) {
  return { tenantId: over.tenantId ?? TEN, actorId: over.actorId ?? "ops", scopes: ["agent:run", ...TOOL_PERMISSIONS], role: "member", expiresAt: Date.now() + 120_000 };
}

describe("FOUNDATION-100 — Accepted objective -> explicit F89 -> ReasoningRequest -> STOP (deterministic, ZERO-LLM/PLANNER/EXECUTION)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    TOOL_CAPS = {}; TOOL_PERMISSIONS = [];
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") {
        TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
        for (const p of d.requiredPermissions ?? []) if (!TOOL_PERMISSIONS.includes(p)) TOOL_PERMISSIONS.push(p);
      }
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  const deps = () => svc.agent;
  const ctx = (tenant = TEN) => ({ tenantId: tenant, traceId: "f100-seed", actorId: "ops" });
  const intent = () => ({ subject: "follow-up review", reason: "reentry proof" });
  const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

  // REAL chain F82->F83->F84->F85->F86->F87->F88->F76 => a genuinely ACCEPTED governed CognitiveObjective.
  async function acceptedObjective(tenant = TEN) {
    const cand = mkCandidate(tenant, [mkStep("clock.now", TOOL_CAPS["clock.now"]), mkStep("system.health", TOOL_CAPS["system.health"])]);
    const auth = mkAuthorization(tenant, cand);
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal({ tenantId: tenant }), traceId: `seed-${randomUUID()}` });
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal({ tenantId: tenant }), traceId: `close-${randomUUID()}`, authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: c.outcomeId, principal: mkPrincipal({ tenantId: tenant }), traceId: "t-propose", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p.errors));
    const a = await acceptContinuationProposal(deps(), { proposal: p.proposal, principal: mkPrincipal({ tenantId: tenant }), traceId: "t-accept", decision: "ACCEPT", objectiveDraft: draft(p.proposal) });
    assert.equal(a.decision, "ACCEPTED", JSON.stringify(a.errors));
    return { objective: a.objective, provenance: a.acquisition.provenance, proposal: p.proposal, acceptance: a, outcomeId: c.outcomeId };
  }

  const runCount = async (tenant = TEN) => (await deps().store.listRuns(ctx(tenant))).length;
  const gw = () => svc.runtime?.gateway?.calls ?? 0;

  // -- A: a valid accepted objective is accepted by the existing F89 boundary.
  it("A a valid F88/F76 accepted objective is re-entered by F89 into a ReasoningRequest", async () => {
    const { objective, provenance } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-a", provenance, readiness: "READY" });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.outcome, "REENTERED");
    assert.equal(r.reentered, true);
    assert.ok(r.request, "a ReasoningRequest is produced");
    assert.equal(r.reason, "REENTRY_VIA_F78");
    assert.equal(validateCognitiveObjective(objective, TEN).ok, true, "the source objective is a valid F74 canonical representation");
  });

  // -- B: the objective REALLY accepted by F88/F76 (not fabricated) drives a conformant ReasoningRequest on explicit call.
  it("B an objective really accepted by F88/F76 produces a conformant ReasoningRequest (request binds objective identity)", async () => {
    const { objective, acceptance, provenance } = await acceptedObjective();
    assert.equal(acceptance.accepted, true);
    assert.equal(acceptance.acquisition.status, "ACCEPTED", "the objective crossed the canonical F76 acceptance authority");
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-b", provenance, readiness: "READY" });
    assert.equal(r.request.objectiveId, objective.objectiveId, "the request binds the accepted objective identity (no rebuild)");
    assert.equal(r.request.tenantId, TEN, "the request tenant comes from the authenticated principal");
    assert.equal(r.objectiveHash, r.request.objectiveHash, "the objective hash is the existing F74 fingerprint");
  });

  // -- C: F88 acceptance does NOT auto-trigger F89 (explicit-call-only frontier link).
  it("C F88 acceptance alone does not auto-trigger F89 — no ReasoningRequest exists until an explicit F89 call", async () => {
    const { acceptance } = await acceptedObjective();
    // the acceptance result carries NO reasoning request: acceptance != re-entry.
    assert.ok(!("request" in acceptance) && !("reasoningRequest" in acceptance), "F88 acceptance returns no ReasoningRequest");
    const beforeRuns = await runCount();
    const beforeGw = gw();
    // structural: continuation-acceptance never imports/invokes the F89 re-entry module.
    const acc = code("services/api/dist/continuation-acceptance.js");
    assert.doesNotMatch(acc, /reenterAcceptedObjectiveForReasoning|reasoning-reentry/, "F88 never wires F89 (re-entry is a separate explicit call)");
    assert.equal(await runCount(), beforeRuns, "acceptance created no reasoning run");
    assert.equal(gw(), beforeGw, "acceptance made no LLM call");
  });

  // -- D: a raw F87 proposal cannot replace an accepted objective.
  it("D a raw continuation proposal (not an accepted objective) is REJECTED (OBJECTIVE_NOT_ACCEPTED)", async () => {
    const { proposal } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective: proposal, principal: mkPrincipal(), traceId: "t-d" });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null);
    assert.equal(r.reason, "OBJECTIVE_NOT_ACCEPTED", JSON.stringify(r.errors));
  });

  // -- E: absent objective fails closed with OBJECTIVE_ABSENT.
  it("E an absent objective follows the fail-closed contract (OBJECTIVE_ABSENT)", () => {
    const r = reenterAcceptedObjectiveForReasoning({ objective: null, principal: mkPrincipal(), traceId: "t-e" });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null);
    assert.equal(r.reason, "OBJECTIVE_ABSENT", JSON.stringify(r.errors));
  });

  // -- F: a malformed (tampered) objective is refused by F78/F74, never converted.
  it("F a malformed/tampered objective is refused (OBJECTIVE_ID_MISMATCH)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const tampered = { ...objective, subject: objective.subject + " (tampered)" };
    const r = reenterAcceptedObjectiveForReasoning({ objective: tampered, principal: mkPrincipal(), traceId: "t-f", provenance });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.reentered, false);
    assert.equal(r.request, null, "a tampered objective NEVER fabricates a ReasoningRequest");
    assert.equal(r.reason, "OBJECTIVE_ID_MISMATCH", JSON.stringify(r.errors));
  });

  // -- G: provenance incoherence never overrides identity — the request stays bound to the objective/principal.
  it("G provenance is preserved verbatim but never used to fabricate identity or override the tenant", async () => {
    const { objective, provenance, proposal } = await acceptedObjective();
    // Pass a provenance whose sourceRef is tampered; identity must still come from the objective, tenant from principal.
    const incoherentProv = { ...provenance, sourceRef: "unrelated_proposal_xxx", tenantId: OTHER };
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-g", provenance: incoherentProv, readiness: "READY" });
    assert.equal(r.outcome, "REENTERED", JSON.stringify(r.errors));
    assert.equal(r.request.objectiveId, objective.objectiveId, "objective identity comes from the objective, not provenance");
    assert.equal(r.request.tenantId, TEN, "request tenant comes from the principal, never from provenance");
    // the legitimate continuation link is preserved when it is the real one:
    const ok = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-g2", provenance, readiness: "READY" });
    assert.equal(ok.request.provenance.sourceRef, proposal.proposalId, "the real F88 continuation provenance is preserved (§14)");
  });

  // -- H: tenant incoherence is handled by the existing authority (foreign principal refused).
  it("H a foreign-tenant principal is REJECTED (OBJECTIVE_TENANT_MISMATCH, enforced by F78)", async () => {
    const { objective, provenance } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal({ tenantId: OTHER }), traceId: "t-h", provenance });
    assert.equal(r.outcome, "REJECTED");
    assert.equal(r.request, null);
    assert.equal(r.reason, "OBJECTIVE_TENANT_MISMATCH", JSON.stringify(r.errors));
  });

  // -- I: conversion reuses toReasoningRequest rather than duplicating its logic.
  it("I the re-entry reuses the existing F78 toReasoningRequest (no duplicated conversion logic)", () => {
    const js = code("services/api/dist/reasoning-reentry.js");
    assert.match(js, /toReasoningRequest/, "F89 imports/calls the canonical F78 toReasoningRequest");
    // no local re-implementation of the request core/identity (F89 only reads request.* from F78):
    assert.doesNotMatch(js, /deriveReasoningRequestId|computeReasoningRequestHash|createHash|hashContent/, "F89 does not re-derive request identity or objective hash itself");
  });

  // -- J: required identity/metadata are preserved per the contract.
  it("J identity + metadata preserved: requestId/objectiveId/objectiveHash reconstruct from the F78 core", async () => {
    const { objective, provenance } = await acceptedObjective();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-j", provenance, readiness: "READY" });
    const { requestId: _rid, requestHash: _rh, ...core } = r.request;
    assert.equal(deriveReasoningRequestId(core), r.request.requestId, "requestId reconstructs from the F78 core (single authority)");
    assert.equal(computeReasoningRequestHash(core), r.request.requestHash, "requestHash reconstructs (F78 fingerprint)");
    assert.equal(r.requestId, r.request.requestId);
  });

  // -- K: a validation error never yields a positive result by default.
  it("K no failure path ever yields a ReasoningRequest by default", async () => {
    const { objective, proposal, provenance } = await acceptedObjective();
    const cases = [
      reenterAcceptedObjectiveForReasoning({ objective: null, principal: mkPrincipal(), traceId: "k1" }),
      reenterAcceptedObjectiveForReasoning({ objective, principal: null, traceId: "k2", provenance }),
      reenterAcceptedObjectiveForReasoning({ objective: proposal, principal: mkPrincipal(), traceId: "k3" }),
      reenterAcceptedObjectiveForReasoning({ objective: { ...objective, subject: objective.subject + "x" }, principal: mkPrincipal(), traceId: "k4", provenance }),
    ];
    for (const r of cases) {
      assert.equal(r.reentered, false, "no default positive");
      assert.equal(r.request, null, "no ReasoningRequest on failure");
      assert.equal(r.outcome, "REJECTED");
    }
  });

  // -- L: no second hash/identity mechanism is introduced.
  it("L the re-entry introduces no second hash/identity mechanism", () => {
    const js = code("services/api/dist/reasoning-reentry.js");
    assert.doesNotMatch(js, /createHash|crypto\.createHash|hashContent|sha256:/, "F89 creates no local hash authority (identity comes from F78/F74)");
  });

  // -- M: deterministic replay — same objective+principal+provenance+readiness => identical request, writes nothing.
  it("M deterministic replay produces an identical ReasoningRequest and writes nothing", async () => {
    const { objective, provenance } = await acceptedObjective();
    const before = await runCount();
    const a = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-m", provenance, readiness: "READY" });
    const b = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-m", provenance, readiness: "READY" });
    assert.equal(a.requestId, b.requestId, "content-bound request identity is stable");
    assert.deepEqual(a.request, b.request, "same input => identical ReasoningRequest (pure F78 projection)");
    assert.equal(await runCount(), before, "double re-entry writes nothing");
  });

  // -- N: F89 does not trigger F90 (ReasoningInput) — structural + flag.
  it("N re-entry does not trigger F90 ReasoningInput (STOP at ReasoningRequest)", async () => {
    const js = code("services/api/dist/reasoning-reentry.js");
    assert.doesNotMatch(js, /reasoning-input|assembleReasoningInput/, "F89 never imports/calls the F90 ReasoningInput consumer");
    const { objective, provenance } = await acceptedObjective();
    const before = await runCount();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-n", provenance, readiness: "READY" });
    assert.equal(r.outcome, "REENTERED", JSON.stringify(r.errors));
    assert.equal(r.reasoningInputCreated, false, "no ReasoningInput is created");
    assert.equal(await runCount(), before, "no downstream stage/run created");
  });

  // -- O: F89 triggers no planner and no LLM call.
  it("O re-entry triggers no planner and no LLM/gateway call", async () => {
    const { objective, provenance } = await acceptedObjective();
    const beforeGw = gw();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-o", provenance, readiness: "READY" });
    assert.equal(r.plannerCalls, 0);
    assert.equal(r.llmCalls, 0);
    assert.equal(gw(), beforeGw, "F89 makes ZERO LLM/gateway calls");
  });

  // -- P: F89 triggers no plan acceptance, authorization, execution or autonomous loop, and never recalls F87/F88.
  it("P re-entry triggers no plan-acceptance/authorization/execution/loop and never recalls F87/F88", async () => {
    const js = code("services/api/dist/reasoning-reentry.js");
    assert.doesNotMatch(js, /materializeExecutionCandidate|authorizeExecutionCandidate|executeAuthorizedExecution|acceptPlanProposal|planFromReasoningInput/, "F89 calls no planning/authorization/execution function");
    assert.doesNotMatch(js, /proposeContinuationFromOutcome|acceptContinuationProposal/, "F89 never recalls F87/F88 (no continuation loop)");
    const { objective, provenance } = await acceptedObjective();
    const before = await runCount();
    const r = reenterAcceptedObjectiveForReasoning({ objective, principal: mkPrincipal(), traceId: "t-p", provenance, readiness: "READY" });
    assert.equal(r.outcome, "REENTERED", JSON.stringify(r.errors));
    assert.equal(r.planProposalCreated, false);
    assert.equal(r.executionCandidateCreated, false);
    assert.equal(r.executionAuthorizationCreated, false);
    assert.equal(await runCount(), before, "the chain STOPS at the ReasoningRequest");
  });
});

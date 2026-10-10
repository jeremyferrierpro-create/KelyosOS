// tests/unit/foundation-88-continuation-acceptance.test.mjs
// FOUNDATION-88 — CONTINUATION PROPOSAL ACCEPTANCE BOUNDARY (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION).
// Proves the §22 matrix (A valid proposal + explicit ACCEPT -> ACCEPTED CognitiveObjective / B valid + no acceptance ->
// REJECTED / C invalid proposal -> REJECTED / D tampered source outcome -> REJECTED / E foreign tenant -> REJECTED /
// F missing auth -> AUTH_REQUIRED / G NOT_VERIFIED never upgraded -> REJECTED / H deterministic replay -> same objective /
// I no planner / J no execution / K no LLM / L no automatic loop). F88 CONSOMMES a real F87 proposal, re-verifies the
// source outcome THROUGH the real F86 seam, and accepts ONLY through the EXISTING canonical F76 authority
// (proposeCognitiveObjective + acceptObjectiveProposal) producing a governed F74 CognitiveObjective. Every path shows
// execution / planner / LLM / agent-run / tool / outcome deltas === 0 and writes NOTHING (no store, no loop).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  computeExecutionCandidateHash,
  deriveExecutionCandidateId,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
  validateCognitiveObjective,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f88-A-${SUFFIX}`;
const OTHER = `f88-B-${SUFFIX}`;
const NOW = "2026-10-08T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMISSIONS = [];

function mkStep(toolId, caps, over = {}) {
  return {
    stepId: over.stepId ?? `st_${toolId}`,
    stepType: "COGNITIVE_PLAN_STEP",
    requiredTool: toolId,
    requiredCapabilities: over.requiredCapabilities ?? [...caps],
    inputs: over.inputs ?? {},
    dependencies: over.dependencies ?? [],
    dataRefs: over.dataRefs ?? [],
    riskClass: over.riskClass ?? "L0",
    mutationPotential: over.mutationPotential ?? "READ_ONLY",
    materializationStatus: over.materializationStatus ?? "READY",
  };
}

function mkCandidate(tenantId, steps, over = {}) {
  const base = {
    candidateId: "", version: "f82.1", tenantId,
    acceptedPlanId: over.acceptedPlanId ?? `ap_${SUFFIX}`,
    acceptedPlanHash: over.acceptedPlanHash ?? `aph_${SUFFIX}`,
    proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`, contextHash: `ctx_${SUFFIX}`,
    objectiveId: over.objectiveId ?? null, objectiveHash: over.objectiveHash ?? null,
    reasoningInputId: null, requestId: null,
    objective: over.objective ?? `continuation acceptance ${SUFFIX}`,
    steps, readiness: over.readiness ?? "READY", blockers: over.blockers ?? [],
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
    provenance: {
      actorId: over.actorId ?? "ops", decidedBy: "F83.AuthorizationPolicyGate",
      basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy",
    },
    representation: "EXECUTION_AUTHORIZATION", authorizationHash: "",
  };
  base.authorizationHash = computeExecutionAuthorizationHash(base);
  base.authorizationId = deriveExecutionAuthorizationId(base);
  return base;
}

function mkPrincipal(over = {}) {
  return {
    tenantId: over.tenantId ?? TEN, actorId: over.actorId ?? "ops",
    scopes: over.scopes ?? ["agent:run", ...TOOL_PERMISSIONS], role: "member",
    expiresAt: Date.now() + 120_000,
  };
}

describe("FOUNDATION-88 — Continuation Proposal Acceptance (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION)", () => {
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
  const ctx = (tenant = TEN) => ({ tenantId: tenant, traceId: "f88-seed", actorId: "ops" });
  const intent = () => ({ subject: "follow-up review", reason: "optional human reason" });
  const draft = (p) => ({
    taskType: "follow_up",
    subject: p.proposedSubject,
    slots: [{ subject: p.proposedSubject, property: "next_action" }],
    scopeIsExhaustive: false,
  });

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

  // Produce a genuinely NOT_VERIFIED durable outcome (un-verify the run, then close).
  async function seedNotVerifiedOutcome() {
    const s = await seedVerifiedRun();
    const rec = structuredClone(s.r.run);
    rec.agentRunId = `run-nv-${randomUUID().slice(0, 8)}`;
    rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } };
    await deps().runs.create(ctx(), { taskClass: "L0_DIRECT", actorId: "ops", runId: rec.agentRunId });
    await deps().store.updateRun(ctx(), rec.agentRunId, { result: rec });
    const close = await closeVerifiedExecutionOutcome(deps(), { agentRunId: rec.agentRunId, principal: mkPrincipal(), traceId: "t-nv-close", authorization: s.auth, candidate: s.cand, now: NOW });
    assert.equal(close.state, "NOT_VERIFIED", "the source closure is genuinely unverified");
    return { outcomeId: close.outcomeId, outcome: close.outcome };
  }

  // Real F85 -> F86 -> F87 chain => a genuine, PROPOSED continuation proposal.
  async function seedProposal(tenant = TEN) {
    const s = await seedClosedOutcome(tenant);
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: s.outcomeId, principal: mkPrincipal({ tenantId: tenant }), traceId: "t-propose", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p.errors));
    return { ...s, proposal: p.proposal };
  }

  const runCount = async (tenant = TEN) => (await deps().store.listRuns(ctx(tenant))).length;

  // -- §22 A HAPPY PATH: valid PROPOSED + explicit ACCEPT + structured draft => ACCEPTED CognitiveObjective.
  it("F88-A valid proposal + explicit ACCEPT produces a governed CognitiveObjective through the F76 authority (zero deltas, no writes)", async () => {
    const { proposal } = await seedProposal();
    const before = await runCount();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-a", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.admissible, true);
    assert.equal(r.decision, "ACCEPTED");
    assert.equal(r.accepted, true);
    assert.ok(r.objective, "an accepted objective is produced");
    // F74 invariants hold on the canonical objective.
    assert.equal(validateCognitiveObjective(r.objective, TEN).ok, true, "the accepted objective satisfies F74 invariants (§8.11)");
    assert.equal(r.objective.tenantId, TEN, "the objective tenant comes from the authenticated principal (§13)");
    assert.equal(r.objectiveId, r.objective.objectiveId);
    // F76 is the canonical acceptance authority (origin PROPOSED, provenance carried §11).
    assert.equal(r.acquisition.status, "ACCEPTED", "acceptance ran through the existing F76 authority (§5/§10)");
    assert.equal(r.acquisition.origin, "PROPOSED", "the objective origin is PROPOSED (F76 proposal acceptance)");
    assert.equal(r.acquisition.provenance.source, "PROPOSAL", "the existing F76 PROPOSAL provenance vocabulary is reused (no new provenance system §11)");
    assert.equal(r.acquisition.provenance.sourceRef, proposal.proposalId, "provenance links back to the F87 continuation proposal");
    assert.equal(r.acquisition.provenance.actorId, "ops");
    assert.equal(r.proposalId, proposal.proposalId);
    // §16/§17/§18 inertness is observable.
    assert.equal(r.executionCalls, 0);
    assert.equal(r.plannerCalls, 0);
    assert.equal(r.llmCalls, 0);
    assert.equal(r.agentRuns, 0);
    assert.equal(r.toolExecutions, 0);
    assert.equal(r.outcomeDelta, 0);
    // §20/§24/§21 nothing is persisted by F88.
    assert.equal(await runCount(), before, "F88 persists nothing (no new run row)");
    assert.ok(r.provenance.notASourceOfTruth && r.provenance.f76Canonical && r.provenance.noNewObjectiveAuthority);
  });

  // -- §22 B NO ACCEPTANCE: a valid proposal WITHOUT an explicit ACCEPT decision stays REJECTED (never auto-accepted).
  it("F88-B a valid proposal without an explicit ACCEPT decision is REJECTED (PROPOSAL VALIDITY != ACCEPTANCE DECISION §9)", async () => {
    const { proposal } = await seedProposal();
    const before = await runCount();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-b", decision: "REJECT", objectiveDraft: draft(proposal) });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "NO_EXPLICIT_ACCEPTANCE", "a valid proposal is only admissible, never accepted implicitly (§9)");
    assert.equal(await runCount(), before, "a rejection creates no objective and writes nothing");
  });

  // -- §22 C INVALID PROPOSAL: a malformed proposal is refused before any F76 acceptance.
  it("F88-C an invalid proposal is REJECTED (fail-closed structural validation §8.5)", async () => {
    const { proposal } = await seedProposal();
    const bad = { ...proposal, proposalState: "ACCEPTED" }; // a proposal is ALWAYS PROPOSED; ACCEPTED is invalid
    const r = await acceptContinuationProposal(deps(), { proposal: bad, principal: mkPrincipal(), traceId: "t-c", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "PROPOSAL_INVALID", JSON.stringify(r.errors));
    assert.ok(r.errors.some((e) => /PROPOSAL_INVALID/.test(e)), JSON.stringify(r.errors));
  });

  // -- §22 D TAMPERED SOURCE: a tampered durable outcome blocks acceptance (F86 integrity re-check §14).
  it("F88-D a tampered source outcome is REJECTED (integrity re-verified via F86 §14)", async () => {
    const { proposal, outcomeId, outcome } = await seedProposal();
    // Mutate the DURABLE outcome content without re-hashing => validateExecutionOutcome now fails.
    const tampered = structuredClone(outcome);
    tampered.objectiveHash = "sha256:swapped-objective";
    await deps().store.updateRun(ctx(TEN), outcomeId, { result: tampered });
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-d", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null, "a tampered outcome NEVER becomes an accepted objective");
    assert.equal(r.reason, "SOURCE_INTEGRITY_FAILED", JSON.stringify(r.errors));
  });

  // -- §22 E FOREIGN TENANT: a foreign principal cannot accept another tenant's continuation.
  it("F88-E a foreign-tenant principal is REJECTED (tenant isolation §13)", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal({ tenantId: OTHER }), traceId: "t-e", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "TENANT_MISMATCH", JSON.stringify(r.errors));
  });

  // -- §22 F MISSING AUTH: fails closed before any acceptance.
  it("F88-F a missing principal fails closed (AUTH_REQUIRED)", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: null, traceId: "t-f", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "AUTH_REQUIRED", JSON.stringify(r.errors));
  });

  // -- §22 G NOT_VERIFIED: a continuation over a NOT_VERIFIED source is never upgraded to an accepted objective.
  it("F88-G a NOT_VERIFIED continuation is REJECTED (never silently upgraded §15/§20)", async () => {
    const { outcomeId, outcome } = await seedNotVerifiedOutcome();
    // Build a proposal-shaped object over the NOT_VERIFIED outcome (proofLevel carried verbatim = NOT_VERIFIED).
    const nvProposal = {
      representation: "CONTINUATION_PROPOSAL", version: "f87.1",
      proposalId: `continuation_${outcomeId.replace(/^execution_outcome_/, "")}`,
      tenantId: TEN, sourceOutcomeId: outcomeId, sourceAgentRunId: outcome.agentRunId,
      sourceState: "NOT_VERIFIED", proofLevel: "NOT_VERIFIED", proposalState: "PROPOSED",
      accepted: false, executable: false, authorizing: false,
      proposedSubject: "follow-up after unverified run", proposedReason: null, policyReason: "X",
      integrity: { sourceOutcomeHash: outcome.outcomeHash, objectiveHash: outcome.objectiveHash ?? "" },
      provenance: {
        derivedFrom: "F85.ExecutionOutcome via F86 consumption", noLlmUsed: true, noPlannerUsed: true,
        noNewAgentRun: true, noNewObjective: true, noNewAuthorization: true, noExecution: true,
        notAccepted: true, notASourceOfTruth: true,
      },
    };
    const r = await acceptContinuationProposal(deps(), { proposal: nvProposal, principal: mkPrincipal(), traceId: "t-g", decision: "ACCEPT", objectiveDraft: draft(nvProposal) });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null, "the proof level is never raised to fabricate an accepted objective");
    assert.equal(r.reason, "SOURCE_NOT_VERIFIED_SUCCESS", JSON.stringify(r.errors));
  });

  // -- §22 H DETERMINISTIC REPLAY: same proposal + same ACCEPT + same draft => identical objective, writes nothing.
  it("F88-H deterministic replay: same input yields an identical accepted objective and writes nothing", async () => {
    const { proposal } = await seedProposal();
    const before = await runCount();
    const a = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-h", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    const b = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-h", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(a.decision, "ACCEPTED", JSON.stringify(a.errors));
    assert.equal(b.decision, "ACCEPTED", JSON.stringify(b.errors));
    assert.equal(a.objectiveId, b.objectiveId, "the objective identity is content-bound and stable (§12)");
    assert.deepEqual(a.objective, b.objective, "same input => identical objective (pure F76 acceptance)");
    assert.equal(await runCount(), before, "double acceptance writes nothing (no store, no loop)");
  });

  // -- §22 I/J/K NO PLANNER / NO EXECUTION / NO LLM aggregate: every path reports zero counters.
  it("F88 I/J/K aggregate: every F88 path (accepted + rejected cases) reports zero execution / planner / LLM / agent-run / tool / outcome", async () => {
    const { proposal } = await seedProposal();
    const cases = [
      await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "agg-a", decision: "ACCEPT", objectiveDraft: draft(proposal) }),
      await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "agg-rej", decision: "REJECT", objectiveDraft: draft(proposal) }),
      await acceptContinuationProposal(deps(), { proposal, principal: null, traceId: "agg-nop", decision: "ACCEPT", objectiveDraft: draft(proposal) }),
      await acceptContinuationProposal(deps(), { proposal: null, principal: mkPrincipal(), traceId: "agg-nopro", decision: "ACCEPT" }),
      await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "agg-nodraft", decision: "ACCEPT" }),
    ];
    for (const r of cases) {
      assert.equal(r.executionCalls, 0);
      assert.equal(r.plannerCalls, 0);
      assert.equal(r.llmCalls, 0);
      assert.equal(r.agentRuns, 0);
      assert.equal(r.toolExecutions, 0);
      assert.equal(r.outcomeDelta, 0);
    }
  });

  // -- §22 ACCEPT without a structured draft is refused (a proposal does not carry a full objective §6).
  it("F88-draft ACCEPT without a structured objective draft is REJECTED (the proposal is not forced into F76 §6)", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-draft", decision: "ACCEPT" });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "OBJECTIVE_DRAFT_REQUIRED", JSON.stringify(r.errors));
  });

  // -- §22 L NO AUTOMATIC LOOP: after acceptance the chain STOPS — the objective is never re-fed to F78->F84.
  it("F88-L no automatic loop: acceptance STOPs at the objective — no run/planner/execution/authorization side effect (F78+ = 0 calls)", async () => {
    const { proposal } = await seedProposal();
    const beforeRuns = await runCount();
    const gwBefore = svc.runtime?.gateway?.calls ?? 0;
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-l", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "ACCEPTED", JSON.stringify(r.errors));
    // No new run row, no gateway/LLM call, no plan/candidate/authorization created downstream.
    assert.equal(await runCount(), beforeRuns, "acceptance created no run / execution / loop downstream");
    assert.equal(svc.runtime?.gateway?.calls ?? 0, gwBefore, "acceptance triggered ZERO LLM/gateway calls (no F78+ re-entry)");
    assert.equal(r.executionCalls, 0);
    assert.equal(r.plannerCalls, 0);
  });
});

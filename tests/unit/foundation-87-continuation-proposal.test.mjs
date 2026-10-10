// tests/unit/foundation-87-continuation-proposal.test.mjs
// FOUNDATION-87 — OUTCOME → CONTINUATION PROPOSAL BOUNDARY (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION).
// Proves the §21 test matrix (A happy PROPOSED / B NO_CONTINUATION / C NOT_VERIFIED never upgraded / D tamper /
// E foreign tenant / F missing principal / G deterministic replay / H no execution / I no planner / J no LLM /
// K no acceptance) against the EXISTING governed runtime. F87 CONSOMMES a real closed F85 outcome THROUGH the real
// F86 consumption seam and returns a DERIVED, non-persisted continuation PROPOSAL. Every path asserts execution /
// planner / LLM / AgentRun / tool / outcome deltas === 0 and that NO new durable row is written. Fail-closed halts
// prove §19 tenant isolation + §20 semantic floor (NOT_VERIFIED is never turned into a success/proof). §14/§9 prove
// a proposal is ALWAYS PROPOSED and NEVER becomes an accepted objective.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  computeExecutionCandidateHash,
  deriveExecutionCandidateId,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
  validateExecutionOutcome,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f87-A-${SUFFIX}`;
const OTHER = `f87-B-${SUFFIX}`;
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
    objective: over.objective ?? `continuation proposal ${SUFFIX}`,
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

describe("FOUNDATION-87 — Outcome → Continuation Proposal (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION)", () => {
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
  const ctx = (tenant = TEN) => ({ tenantId: tenant, traceId: "f87-seed", actorId: "ops" });

  // Seed a REAL, ALREADY-VERIFIED F84 execution.
  async function seedVerifiedRun(tenant = TEN) {
    const cand = mkCandidate(tenant, [mkStep("clock.now", TOOL_CAPS["clock.now"]), mkStep("system.health", TOOL_CAPS["system.health"])]);
    const auth = mkAuthorization(tenant, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal({ tenantId: tenant }), traceId: `seed-${randomUUID()}` });
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.verification.verified, true);
    return { r, auth, cand };
  }

  // Close a real verified run through F85 => a durable, valid ExecutionOutcome (the F87 source of truth).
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

  async function insertRecord(resultObj, tenant = TEN, id = `rec-${randomUUID().slice(0, 8)}`) {
    await deps().runs.create(ctx(tenant), { taskClass: "L0_DIRECT", actorId: "ops", runId: id });
    await deps().store.updateRun(ctx(tenant), id, { result: resultObj });
    return id;
  }

  async function insertOutcomeVariant(base, mutate, { rehash = false, tenant = TEN } = {}) {
    const rec = structuredClone(base);
    mutate(rec);
    if (rehash) {
      rec.outcomeHash = computeExecutionOutcomeHash(rec);
      rec.outcomeId = deriveExecutionOutcomeId(rec);
    }
    return insertRecord(rec, tenant);
  }

  const runCount = async (tenant = TEN) => (await deps().store.listRuns(ctx(tenant))).length;
  const intent = () => ({ subject: "follow-up review", reason: "optional human reason" });

  // -- §21 A HAPPY PATH: a VERIFIED_SUCCESS outcome WITH an explicit intent => PROPOSED_CONTINUATION.
  it("F87-A VERIFIED_SUCCESS + explicit intent yields a PROPOSED_CONTINUATION (never accepted, zero deltas, no writes)", async () => {
    const { outcomeId, outcome } = await seedClosedOutcome();
    const before = await runCount();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-a", intent: intent() });
    assert.equal(p.ok, true, JSON.stringify(p.errors));
    assert.equal(p.admitted, true);
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION");
    assert.ok(p.proposal, "a proposal is produced");
    assert.equal(p.proposal.representation, "CONTINUATION_PROPOSAL");
    assert.equal(p.proposal.proposalState, "PROPOSED", "the proposal state is PROPOSED, never ACCEPTED (§14)");
    assert.equal(p.proposal.accepted, false);
    assert.equal(p.proposal.executable, false);
    assert.equal(p.proposal.authorizing, false);
    assert.equal(p.proposal.sourceState, "VERIFIED_SUCCESS", "source state carried verbatim (§20)");
    assert.equal(p.proposal.proofLevel, "VERIFIED", "proof level derived from the verified source, never higher (§20)");
    assert.equal(p.proposal.tenantId, TEN, "tenant bound from the authenticated principal");
    assert.equal(p.proposal.sourceOutcomeId, outcomeId);
    assert.equal(p.proposal.integrity.sourceOutcomeHash, outcome.outcomeHash, "reuses the EXISTING outcome hash (no 2nd hash authority §18)");
    assert.ok(p.proposal.provenance.notASourceOfTruth && p.proposal.provenance.notAccepted);
    // §10/§11/§15/§22 invariants observable.
    assert.equal(p.executionCalls, 0);
    assert.equal(p.plannerCalls, 0);
    assert.equal(p.llmCalls, 0);
    assert.equal(p.agentRuns, 0);
    assert.equal(p.toolExecutions, 0);
    assert.equal(p.outcomeDelta, 0);
    // §17 F87 persists nothing.
    assert.equal(await runCount(), before, "F87 persists nothing (no new run row)");
  });

  // -- §21 B NO CONTINUATION: a VERIFIED_SUCCESS outcome WITHOUT an intent => NO_CONTINUATION (F87 never invents).
  it("F87-B VERIFIED_SUCCESS without an explicit intent => NO_CONTINUATION (no self-generated continuation §13)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-b" });
    assert.equal(p.ok, true, JSON.stringify(p.errors));
    assert.equal(p.admitted, true);
    assert.equal(p.proposalState, "NO_CONTINUATION");
    assert.equal(p.proposal, null);
    assert.equal(p.reason, "NO_CONTINUATION_INTENT", "F87 never fabricates a continuation intent");
    assert.equal(p.executionCalls, 0);
    assert.equal(p.plannerCalls, 0);
    assert.equal(p.llmCalls, 0);
  });

  // -- §21 C NOT_VERIFIED: never upgraded — a NOT_VERIFIED outcome yields NO_CONTINUATION (no proposal, no proof raise).
  it("F87-C NOT_VERIFIED outcome is never upgraded to a success/proof (NO_CONTINUATION, fail-closed §20)", async () => {
    const { outcomeId } = await seedNotVerifiedOutcome();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-c", intent: intent() });
    assert.equal(p.ok, true, JSON.stringify(p.errors));
    assert.equal(p.admitted, true, "the outcome is genuine and consumable");
    assert.equal(p.proposalState, "NO_CONTINUATION");
    assert.equal(p.proposal, null);
    assert.equal(p.reason, "SOURCE_NOT_VERIFIED_SUCCESS", "a proposal is only ever considered from a VERIFIED_SUCCESS source");
    assert.equal(p.proposal, null, "no proposal object is emitted for an unverified source (proof is never raised §20)");
  });

  // -- §21 D TAMPERING: a tampered outcome is refused via the F86 consumption integrity gate.
  it("F87-D a tampered outcome (content changed, stale hash) is refused (integrity fail-closed)", async () => {
    const { outcome } = await seedClosedOutcome();
    const tamperedId = await insertOutcomeVariant(outcome, (o) => { o.objectiveHash = "sha256:swapped-objective"; }, { rehash: false });
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: tamperedId, principal: mkPrincipal(), traceId: "t-d", intent: intent() });
    assert.equal(p.admitted, false);
    assert.equal(p.proposalState, "NO_CONTINUATION");
    assert.equal(p.proposal, null);
    assert.ok(p.errors.some((e) => /OUTCOME_INTEGRITY_FAILED/.test(e)), JSON.stringify(p.errors));
  });

  // -- §21 E FOREIGN TENANT: a foreign principal cannot propose from another tenant's outcome.
  it("F87-E a foreign-tenant principal is refused (tenant isolation via F86 read)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal({ tenantId: OTHER }), traceId: "t-e", intent: intent() });
    assert.equal(p.admitted, false);
    assert.equal(p.proposal, null);
    assert.ok(p.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(p.errors));
  });

  // -- §21 F MISSING PRINCIPAL: fails closed before any proposal.
  it("F87-F a missing principal fails closed (AUTH_REQUIRED)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: null, traceId: "t-f", intent: intent() });
    assert.equal(p.admitted, false);
    assert.equal(p.proposal, null);
    assert.ok(p.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(p.errors));
  });

  // -- §21 G DETERMINISTIC REPLAY: same outcome + principal + intent => byte-identical proposal, writes nothing.
  it("F87-G deterministic replay: same input yields an identical proposal and writes nothing", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const before = await runCount();
    const a = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-g", intent: intent() });
    const b = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-g", intent: intent() });
    assert.equal(a.ok, true, JSON.stringify(a.errors));
    assert.deepEqual(a.proposal, b.proposal, "same input => identical proposal (pure deterministic derivation)");
    assert.equal(a.proposal.proposalId, b.proposal.proposalId, "proposal identity is stable (derived from canonical outcomeId)");
    assert.equal(await runCount(), before, "double proposal writes nothing (idempotent, non-persisted)");
  });

  // -- §21 H/I/J NO EXECUTION / NO PLANNER / NO LLM aggregate: every path reports zero counters.
  it("§21 H/I/J aggregate: every F87 path (proposed + no-continuation + refused) reports zero execution / planner / LLM / agent-run / tool / outcome", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const { nvId } = { nvId: (await seedNotVerifiedOutcome()).outcomeId };
    const cases = [
      await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "agg-a", intent: intent() }),
      await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "agg-no-intent" }),
      await proposeContinuationFromOutcome(deps(), { outcomeId: nvId, principal: mkPrincipal(), traceId: "agg-nv", intent: intent() }),
      await proposeContinuationFromOutcome(deps(), { outcomeId: "", principal: mkPrincipal(), traceId: "agg-noid", intent: intent() }),
      await proposeContinuationFromOutcome(deps(), { outcomeId, principal: null, traceId: "agg-nop", intent: intent() }),
    ];
    for (const p of cases) {
      assert.equal(p.executionCalls, 0);
      assert.equal(p.plannerCalls, 0);
      assert.equal(p.llmCalls, 0);
      assert.equal(p.agentRuns, 0);
      assert.equal(p.toolExecutions, 0);
      assert.equal(p.outcomeDelta, 0);
    }
  });

  // -- §21 K NO ACCEPTANCE: a proposal NEVER crosses F76 — it is not an accepted objective and the source still validates.
  it("F87-K a proposal never becomes an accepted objective (no F76 crossing, single source of truth preserved)", async () => {
    const { outcomeId, outcome } = await seedClosedOutcome();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-k", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION");
    assert.equal(p.proposal.proposalState, "PROPOSED");
    assert.equal(p.proposal.accepted, false);
    // the proposal carries NO objective/plan/authorization fields — it is a proposition, not an objective.
    assert.ok(!("objectiveId" in p.proposal) && !("acceptedObjective" in p.proposal) && !("authorizationId" in p.proposal), "the proposal exposes no objective/authorization identity");
    // the source outcome remains the single source of truth and still validates after proposing.
    assert.ok(validateExecutionOutcome(outcome).ok, "the source outcome is unchanged and still valid (§16)");
    assert.equal(outcome.outcomeHash, computeExecutionOutcomeHash(outcome));
  });

  // -- §18 NO NEW HASH: the proposal identity is a deterministic derivation of the existing content-addressed outcomeId.
  it("F87-hash the proposal identity derives from the existing outcomeId (no new hash authority)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-hash", intent: intent() });
    const tail = outcomeId.replace(/^execution_outcome_/, "");
    assert.equal(p.proposal.proposalId, `continuation_${tail}`, "proposalId is a deterministic prefix of the canonical outcomeId");
    assert.ok(p.proposal.proposalId.startsWith("continuation_"));
  });
});

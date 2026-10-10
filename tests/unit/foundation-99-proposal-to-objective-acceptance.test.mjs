// tests/unit/foundation-99-proposal-to-objective-acceptance.test.mjs
// FOUNDATION-99 — ContinuationProposal (F87) -> Explicit Acceptance (F88) -> Accepted CognitiveObjective (F76) -> STOP.
// Frontier-focused A-P matrix. Exercises the REAL production functions over the REAL F85->F86->F87 chain, then the
// REAL F88 acceptance authority that reuses the canonical F76 (proposeCognitiveObjective + acceptObjectiveProposal).
// Every path shows ZERO execution / planner / LLM / agent-run / tool / outcome deltas and asserts the chain STOPS at
// the accepted objective: no automatic reasoning re-entry (F78/F89), no materialization/authorization/execution, no
// second identity/hash authority, no implicit acceptance. Mocks/fixtures: NONE for the authority path — the proposal
// comes from real F87; only the objective DRAFT is a caller-supplied structured fixture (per the documented F88 §6).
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
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f99-A-${SUFFIX}`;
const OTHER = `f99-B-${SUFFIX}`;
const NOW = "2026-10-08T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMISSIONS = [];

function mkStep(toolId, caps) {
  return {
    stepId: `st_${toolId}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: toolId,
    requiredCapabilities: [...caps], inputs: {}, dependencies: [], dataRefs: [],
    riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY",
  };
}

function mkCandidate(tenantId, steps) {
  const base = {
    candidateId: "", version: "f82.1", tenantId,
    acceptedPlanId: `ap_${SUFFIX}`, acceptedPlanHash: `aph_${SUFFIX}`,
    proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`, contextHash: `ctx_${SUFFIX}`,
    objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `continuation acceptance ${SUFFIX}`, steps, readiness: "READY", blockers: [],
    representation: "EXECUTION_CANDIDATE", candidateHash: "",
  };
  base.candidateHash = computeExecutionCandidateHash(base);
  base.candidateId = deriveExecutionCandidateId(base);
  return base;
}

function mkAuthorization(tenantId, candidate) {
  const base = {
    authorizationId: "", version: "f83.1", tenantId, decision: "AUTHORIZED", reasons: [],
    candidateId: candidate.candidateId, candidateHash: candidate.candidateHash,
    acceptedPlanId: candidate.acceptedPlanId, acceptedPlanHash: candidate.acceptedPlanHash,
    objectiveId: null, objectiveHash: null, riskCeiling: "L0", approvalAboveRisk: null,
    provenance: { actorId: "ops", decidedBy: "F83.AuthorizationPolicyGate", basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy" },
    representation: "EXECUTION_AUTHORIZATION", authorizationHash: "",
  };
  base.authorizationHash = computeExecutionAuthorizationHash(base);
  base.authorizationId = deriveExecutionAuthorizationId(base);
  return base;
}

function mkPrincipal(over = {}) {
  return {
    tenantId: over.tenantId ?? TEN, actorId: over.actorId ?? "ops",
    scopes: ["agent:run", ...TOOL_PERMISSIONS], role: "member", expiresAt: Date.now() + 120_000,
  };
}

describe("FOUNDATION-99 — Proposal -> Explicit Acceptance -> Accepted Objective -> STOP (deterministic, ZERO-LLM/PLANNER/EXECUTION)", () => {
  let svc;

  before(async () => {
    svc = await startService(0, { env: {} });
    const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
    TOOL_CAPS = {};
    TOOL_PERMISSIONS = [];
    for (const d of descriptors) {
      if (d.toolId === "clock.now") {
        TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
        for (const p of d.requiredPermissions ?? []) if (!TOOL_PERMISSIONS.includes(p)) TOOL_PERMISSIONS.push(p);
      }
    }
    assert.ok(TOOL_CAPS["clock.now"], "the read-only execution tool must be discoverable");
  });
  after(() => svc?.server?.close?.());

  const deps = () => svc.agent;
  const ctx = (tenant = TEN) => ({ tenantId: tenant, traceId: "f99-seed", actorId: "ops" });
  const intent = () => ({ subject: "follow-up review", reason: "optional human reason" });
  const draft = (p) => ({
    taskType: "follow_up",
    subject: p.proposedSubject,
    slots: [{ subject: p.proposedSubject, property: "next_action" }],
    scopeIsExhaustive: false,
  });

  // REAL chain F82 -> F83 -> F84 -> F85 -> F86 (implicit via F87) -> F87 proposal.
  async function seedProposal(tenant = TEN) {
    const cand = mkCandidate(tenant, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const auth = mkAuthorization(tenant, cand);
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal({ tenantId: tenant }), traceId: `seed-${randomUUID()}` });
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal({ tenantId: tenant }), traceId: `close-${randomUUID()}`, authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: c.outcomeId, principal: mkPrincipal({ tenantId: tenant }), traceId: "t-propose", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p.errors));
    return { proposal: p.proposal, outcomeId: c.outcomeId, outcome: c.outcome };
  }

  const runCount = async (tenant = TEN) => (await deps().store.listRuns(ctx(tenant))).length;
  const counts = () => deps().store.counts ? deps().store.counts() : null;
  const gw = () => svc.runtime?.gateway?.calls ?? 0;

  // strip comments defensively (tsc already removes them from dist JS)
  const code = (rel) => readFileSync(join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  // -- A: a genuine F87 proposal (real chain) reaches the real F88 frontier and ACCEPTS via F76.
  it("A real F87 proposal reaches the real F88 frontier and produces an accepted objective", async () => {
    const { proposal } = await seedProposal();
    const before = await runCount();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-a", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.admissible, true);
    assert.equal(r.decision, "ACCEPTED");
    assert.equal(r.accepted, true);
    assert.ok(r.objective, "an accepted objective is produced");
    assert.equal(r.reason, "EXPLICIT_ACCEPTANCE_VIA_F76");
    assert.equal(r.objectiveId, r.objective.objectiveId);
    assert.equal(await runCount(), before, "F88 acceptance persists no new run");
  });

  // -- B: acceptance invokes the canonical F76 authority (reuses origin PROPOSED + provenance).
  it("B explicit acceptance runs through the canonical F76 authority (no second objective authority)", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-b", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.acquisition.status, "ACCEPTED", "acceptance ran through F76 acceptObjectiveProposal");
    assert.equal(r.acquisition.origin, "PROPOSED", "objective origin is the F76 PROPOSED vocabulary (reused, not recreated)");
    assert.equal(r.acquisition.provenance.source, "PROPOSAL", "F76 provenance vocabulary reused (no new provenance system)");
    assert.equal(r.acquisition.provenance.sourceRef, proposal.proposalId, "provenance links back to the real F87 proposal");
    assert.ok(r.provenance.f76Canonical && r.provenance.noNewObjectiveAuthority, "the result declares F76 canonical reuse");
  });

  // -- C: a valid proposal WITHOUT an explicit ACCEPT decision produces NO accepted objective.
  it("C valid proposal with no explicit acceptance decision yields no accepted objective", async () => {
    const { proposal } = await seedProposal();
    const before = await runCount();
    for (const decision of ["REJECT", undefined, "MAYBE"]) {
      const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-c", decision, objectiveDraft: draft(proposal) });
      assert.equal(r.decision, "REJECTED", `decision ${String(decision)} is never implicitly positive`);
      assert.equal(r.accepted, false);
      assert.equal(r.objective, null);
      assert.equal(r.reason, "NO_EXPLICIT_ACCEPTANCE");
    }
    assert.equal(await runCount(), before, "rejections write nothing");
  });

  // -- D: absent proposal -> fail-closed PROPOSAL_MISSING (distinct from invalid shape).
  it("D absent proposal returns the fail-closed PROPOSAL_MISSING", async () => {
    const r = await acceptContinuationProposal(deps(), { proposal: null, principal: mkPrincipal(), traceId: "t-d", decision: "ACCEPT" });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "PROPOSAL_MISSING", JSON.stringify(r.errors));
  });

  // -- E: absent structured objective draft -> OBJECTIVE_DRAFT_REQUIRED (proposal is never forced into F76).
  it("E ACCEPT without a structured objective draft is refused (OBJECTIVE_DRAFT_REQUIRED)", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-e", decision: "ACCEPT" });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "OBJECTIVE_DRAFT_REQUIRED", JSON.stringify(r.errors));
  });

  // -- F: malformed/incomplete draft (empty subject) never yields an accepted objective (F76 refuses).
  it("F a malformed/incomplete objective draft produces no accepted objective (F76 fail-closed)", async () => {
    const { proposal } = await seedProposal();
    const badDraft = { taskType: "follow_up", subject: "   ", slots: [], scopeIsExhaustive: false };
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-f", decision: "ACCEPT", objectiveDraft: badDraft });
    assert.equal(r.accepted, false);
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.objective, null, "an invalid draft never becomes a governed objective");
    assert.match(String(r.reason), /^F76_|PROPOSAL_WRAP_FAILED|OBJECTIVE_F74_INVALID/, JSON.stringify(r.errors));
  });

  // -- G: an altered proposal shape cannot bypass validation (proposalState/accepted tamper).
  it("G an altered proposal is rejected by shape validation, never bypassed", async () => {
    const { proposal } = await seedProposal();
    const altered = { ...proposal, proposalState: "ACCEPTED" };
    const r1 = await acceptContinuationProposal(deps(), { proposal: altered, principal: mkPrincipal(), traceId: "t-g1", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r1.reason, "PROPOSAL_INVALID", JSON.stringify(r1.errors));
    assert.equal(r1.accepted, false);
    assert.equal(r1.objective, null);
  });

  // -- H: proposal/source integrity incoherence (proposal claims a different outcome hash) is detected.
  it("H a proposal whose source hash no longer matches the durable outcome is rejected (SOURCE_HASH_MISMATCH)", async () => {
    const { proposal } = await seedProposal();
    const forged = { ...proposal, integrity: { ...proposal.integrity, sourceOutcomeHash: "sha256:" + "0".repeat(64) } };
    const r = await acceptContinuationProposal(deps(), { proposal: forged, principal: mkPrincipal(), traceId: "t-h", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "SOURCE_HASH_MISMATCH", JSON.stringify(r.errors));
  });

  // -- I: identity + tenant remain bound to the existing authorities (F76 objectiveId, principal tenant).
  it("I accepted objective identity + tenant stay bound to the existing F76/F74 authorities", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-i", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.objective.tenantId, TEN, "tenant comes from the authenticated principal, not invented");
    assert.equal(validateCognitiveObjective(r.objective, TEN).ok, true, "the objective satisfies the F74 canonical validator (reused)");
    assert.equal(r.objectiveId, r.objective.objectiveId, "identity is F76-derived (content-bound), not fabricated");
  });

  // -- J: an invalid/absent decision value is never treated as acceptance (already partly in C) + foreign tenant.
  it("J a foreign-tenant principal cannot accept another tenant's continuation (TENANT_MISMATCH)", async () => {
    const { proposal } = await seedProposal();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal({ tenantId: OTHER }), traceId: "t-j", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.accepted, false);
    assert.equal(r.objective, null);
    assert.equal(r.reason, "TENANT_MISMATCH", JSON.stringify(r.errors));
  });

  // -- K: validation errors never produce an objective by default (batch across invalid inputs).
  it("K no validation failure ever yields an accepted objective by default", async () => {
    const { proposal } = await seedProposal();
    const cases = [
      await acceptContinuationProposal(deps(), { proposal: null, principal: mkPrincipal(), traceId: "k1", decision: "ACCEPT" }),
      await acceptContinuationProposal(deps(), { proposal, principal: null, traceId: "k2", decision: "ACCEPT", objectiveDraft: draft(proposal) }),
      await acceptContinuationProposal(deps(), { proposal: { ...proposal, proposalState: "X" }, principal: mkPrincipal(), traceId: "k3", decision: "ACCEPT", objectiveDraft: draft(proposal) }),
      await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "k4", decision: "ACCEPT" }),
    ];
    for (const r of cases) {
      assert.equal(r.accepted, false, "no default acceptance");
      assert.equal(r.objective, null, "no objective is produced on failure");
    }
  });

  // -- L: no second identity/hash authority is introduced (F88 reuses F76; no local createHash).
  it("L the acceptance authority introduces no second identity/hash mechanism", () => {
    const js = code("services/api/dist/continuation-acceptance.js");
    assert.ok(/acceptObjectiveProposal/.test(js) && /proposeCognitiveObjective/.test(js), "F88 reuses the canonical F76 acceptance authority");
    assert.doesNotMatch(js, /createHash|crypto\.createHash|require\(["']crypto/, "no local crypto/hash authority is created");
  });

  // -- M: deterministic replay — same proposal + ACCEPT + draft yields an identical objective, writes nothing.
  it("M deterministic replay produces an identical accepted objective and writes nothing", async () => {
    const { proposal } = await seedProposal();
    const before = await runCount();
    const a = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-m", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    const b = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-m", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(a.decision, "ACCEPTED", JSON.stringify(a.errors));
    assert.equal(a.objectiveId, b.objectiveId, "content-bound identity is stable");
    assert.deepEqual(a.objective, b.objective, "same input => identical objective (pure F76 acceptance)");
    assert.equal(await runCount(), before, "double acceptance writes nothing");
  });

  // -- N: acceptance triggers no LLM / planner call (observable gateway + reported counters).
  it("N acceptance triggers no LLM or planner call", async () => {
    const { proposal } = await seedProposal();
    const gwBefore = gw();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-n", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "ACCEPTED", JSON.stringify(r.errors));
    assert.equal(gw(), gwBefore, "gateway/LLM call count is unchanged by acceptance");
    assert.equal(r.llmCalls, 0);
    assert.equal(r.plannerCalls, 0);
  });

  // -- O: acceptance does NOT auto-trigger reasoning re-entry (F78/F89) — structural + behavioral.
  it("O acceptance triggers no automatic reasoning re-entry (F78/F89)", async () => {
    const js = code("services/api/dist/continuation-acceptance.js");
    assert.doesNotMatch(js, /toReasoningRequest/, "F88 does not call F78 toReasoningRequest");
    assert.doesNotMatch(js, /ReasoningRequest|reasoning-|F89|F78/, "no reasoning re-entry symbol is referenced");
    const { proposal } = await seedProposal();
    const beforeRuns = await runCount();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-o", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "ACCEPTED", JSON.stringify(r.errors));
    assert.equal(await runCount(), beforeRuns, "the chain STOPS at the accepted objective — no reasoning run created");
  });

  // -- P: acceptance does NOT materialize/authorize/execute/loop — structural + behavioral inertness.
  it("P acceptance triggers no materialization, authorization, execution or continuation loop", async () => {
    const js = code("services/api/dist/continuation-acceptance.js");
    assert.doesNotMatch(js, /materializeExecutionCandidate|authorizeExecutionCandidate|executeAuthorizedExecution/, "no execution-boundary function is called");
    assert.doesNotMatch(js, /proposeContinuationFromOutcome/, "no new continuation proposal is auto-emitted (no loop)");
    const { proposal } = await seedProposal();
    const beforeRuns = await runCount();
    const c0 = counts();
    const r = await acceptContinuationProposal(deps(), { proposal, principal: mkPrincipal(), traceId: "t-p", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(r.decision, "ACCEPTED", JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 0);
    assert.equal(r.toolExecutions, 0);
    assert.equal(r.outcomeDelta, 0);
    assert.equal(await runCount(), beforeRuns, "no execution/run side effect");
    if (c0) assert.deepEqual(counts(), c0, "store counters unchanged across acceptance (no materialization)");
  });
});

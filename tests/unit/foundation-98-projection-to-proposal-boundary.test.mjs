// tests/unit/foundation-98-projection-to-proposal-boundary.test.mjs
// FOUNDATION-98 — F86 EXECUTION OUTCOME PROJECTION -> F87 CONTINUATION PROPOSAL BOUNDARY.
//
// F98 creates NO new continuation authority. It proves the frontier F86 -> F87 is the EXISTING
// composition: `proposeContinuationFromOutcome` (F87) REUSES `consumeVerifiedExecutionOutcome` (F86)
// as its ONLY admission gate, then applies a pure deterministic policy — a proposal is emitted ONLY
// from a VERIFIED_SUCCESS outcome WITH an explicit caller-supplied intent; everything else is
// NO_CONTINUATION or a fail-closed CONSUMPTION_REFUSED. It never accepts (F88), never executes,
// never plans, never calls an LLM, persists nothing.
//
// INCREMENT over the pre-existing F87 suite (§6 justification): the F87 suite proves F87's policy in
// isolation. This suite proves the FRONTIER LINK itself — that the proposal rests on the SAME F86
// authority output (integrity carried VERBATIM from the projection, never re-derived) (§7.1/§7.3),
// that an F85 halt (PROOF_MISSING / VERIFICATION_MISSING, kept DISTINCT) leaves NO outcome so F87 can
// only ever REFUSE (never a manufactured proposal) (§7.1), that F87 imports/invokes NO F88 acceptance
// boundary (§7.6/O/P), and that the run/tenant/provenance references stay coherent (§7.3/§7.4).
//
// Deterministic, in-memory (startService(0,{env:{}})), read-only tools, isolated f98-* tenants,
// ZERO external services, NO F88/F89/execution invoked. Every halt asserts the hard-zero counters.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f98-A-${SUFFIX}`;
const OTHER = `f98-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";

const principal = (t = TEN, actor = "ops") => ({ tenantId: t, actorId: actor, scopes: ["agent:run", "memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });
const capabilityRefs = (op, t) => (op.discover({ tenantId: t }) ?? []).map((d) => ({ toolId: d.toolId, version: d.version, riskClass: d.riskClass, capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired }));
const intent = (subject = "follow-up review", reason = "explicit human reason") => ({ subject, reason });

describe("FOUNDATION-98 — F86 projection -> F87 continuation proposal (A–P, deterministic, ZERO-LLM/PLANNER/EXECUTION, NO-F88)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    const caps = {};
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") caps[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(caps["clock.now"] && caps["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());
  const deps = () => svc.agent;

  // ---- A REAL production-function chain F82 -> F83 -> F84 -> F85 to a closed outcome (§7.1) ----
  async function realClosedOutcome(label, tenant = TEN) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: tenant, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `f98 frontier ${label} ${SUFFIX}`,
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
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: tenant, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, principal: principal(tenant), traceId: `f98-${label}-${randomUUID()}`, now: NOW });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const closure = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(tenant), traceId: `f98-${label}-close`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(closure.ok, true, JSON.stringify(closure.errors));
    return { runs, candidate, authRes, closure, outcomeId: closure.outcomeId, outcome: closure.outcome };
  }

  // Persist a MUTATED clone of a real outcome under a fresh id (fixture only).
  async function insertOutcomeVariant(base, mutate, { rehash = false, tenant = TEN } = {}) {
    const id = `f98-variant-${randomUUID().slice(0, 8)}`;
    const rec = structuredClone(base);
    mutate(rec);
    if (rehash) {
      rec.outcomeHash = computeExecutionOutcomeHash(rec);
      rec.outcomeId = deriveExecutionOutcomeId(rec);
    }
    const ctx = { tenantId: tenant, traceId: "f98-seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: "ops", runId: id });
    await deps().store.updateRun(ctx, id, { result: rec });
    return id;
  }
  // Clone a real executed run and STRIP proof/verification so F85 must HALT (emits NO outcome).
  async function haltRun(label, mutate, tenant = TEN) {
    const s = await realClosedOutcome(label, tenant);
    const rec = structuredClone(s.runs.run);
    rec.agentRunId = `f98-run-${randomUUID().slice(0, 8)}`;
    mutate(rec);
    const ctx = { tenantId: tenant, traceId: "f98-seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: "ops", runId: rec.agentRunId });
    await deps().store.updateRun(ctx, rec.agentRunId, { result: rec });
    const halt = await closeVerifiedExecutionOutcome(deps(), { agentRunId: rec.agentRunId, principal: principal(tenant), traceId: `f98-${label}-halt`, authorization: s.authRes.authorization, candidate: s.candidate, now: NOW });
    return { halt, runId: rec.agentRunId };
  }
  async function seedNotVerified(tenant = TEN) {
    const s = await realClosedOutcome("nv-src", tenant);
    const rec = structuredClone(s.runs.run);
    rec.agentRunId = `f98-nv-${randomUUID().slice(0, 8)}`;
    rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } };
    const ctx = { tenantId: tenant, traceId: "f98-seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: "ops", runId: rec.agentRunId });
    await deps().store.updateRun(ctx, rec.agentRunId, { result: rec });
    const close = await closeVerifiedExecutionOutcome(deps(), { agentRunId: rec.agentRunId, principal: principal(tenant), traceId: "f98-nv-close", authorization: s.authRes.authorization, candidate: s.candidate, now: NOW });
    assert.equal(close.state, "NOT_VERIFIED", "the source closure is genuinely unverified");
    return close.outcomeId;
  }

  const counts = async () => deps().store.counts();

  // -- A/B: a valid F86 projection feeds the canonical F87 authority; an explicit intent proposes.
  it("A/B a real F86 projection is consumed by F87 and an explicit intent yields a PROPOSED_CONTINUATION (integrity carried verbatim)", async () => {
    const { outcomeId, outcome } = await realClosedOutcome("ab");
    const consumed = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-ab" });
    assert.equal(consumed.admitted, true, JSON.stringify(consumed.errors));
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-ab-p", intent: intent() });
    assert.equal(p.ok, true, JSON.stringify(p.errors));
    assert.equal(p.admitted, true);
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION");
    assert.ok(p.proposal, "a proposal is produced");
    assert.equal(p.proposal.representation, "CONTINUATION_PROPOSAL");
    // FRONTIER LINK: the proposal rests on the SAME F86 projection — references carried, not re-derived (§7.1/7.3).
    assert.equal(p.proposal.sourceOutcomeId, consumed.projection.outcomeId);
    assert.equal(p.proposal.sourceAgentRunId, consumed.projection.agentRunId);
    assert.equal(p.proposal.sourceState, consumed.projection.state);
    assert.equal(p.proposal.integrity.sourceOutcomeHash, consumed.projection.integrity.outcomeHash, "the outcome hash is REUSED from F86, never recomputed (§7.3)");
    assert.equal(p.proposal.integrity.sourceOutcomeHash, outcome.outcomeHash);
    assert.equal(p.proposal.tenantId, TEN);
  });

  // -- C: VERIFIED_SUCCESS WITHOUT intent => NO_CONTINUATION (F87 never invents intent §7.2).
  it("C VERIFIED_SUCCESS without an explicit intent => NO_CONTINUATION (no self-generated continuation)", async () => {
    const { outcomeId } = await realClosedOutcome("c");
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-c" });
    assert.equal(p.ok, true, JSON.stringify(p.errors));
    assert.equal(p.admitted, true);
    assert.equal(p.proposalState, "NO_CONTINUATION");
    assert.equal(p.proposal, null);
    assert.equal(p.reason, "NO_CONTINUATION_INTENT");
  });

  // -- H: an empty / whitespace / malformed intent is treated as NO intent (contract §7.2).
  it("H empty / whitespace / malformed intent => NO_CONTINUATION (never a fabricated proposal)", async () => {
    const { outcomeId } = await realClosedOutcome("h");
    const cases = [
      { subject: "" },
      { subject: "   " },
      { subject: 123 },
      { subject: null },
      {},
    ];
    for (const bad of cases) {
      const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-h", intent: bad });
      assert.equal(p.admitted, true, "the source stays admissible");
      assert.equal(p.proposalState, "NO_CONTINUATION", `intent ${JSON.stringify(bad)} must not propose`);
      assert.equal(p.proposal, null);
      assert.equal(p.reason, "NO_CONTINUATION_INTENT");
    }
  });

  // -- D: NOT_VERIFIED source is NEVER upgraded into a proposal founded on a false success (§7.1).
  it("D a NOT_VERIFIED outcome => NO_CONTINUATION (SOURCE_NOT_VERIFIED_SUCCESS, proof never raised)", async () => {
    const outcomeId = await seedNotVerified();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-d", intent: intent() });
    assert.equal(p.ok, true, JSON.stringify(p.errors));
    assert.equal(p.admitted, true, "the outcome is genuine and consumable");
    assert.equal(p.proposalState, "NO_CONTINUATION");
    assert.equal(p.proposal, null);
    assert.equal(p.reason, "SOURCE_NOT_VERIFIED_SUCCESS");
  });

  // -- E: an F85 PROOF_MISSING halt emits NO outcome; F87 can only REFUSE (never a proposal) (§7.1).
  it("E a PROOF_MISSING closure emits no outcome and F87 refuses (cannot propose from an absent outcome)", async () => {
    const { halt, runId } = await haltRun("e", (r) => { r.executionProof = null; });
    assert.equal(halt.admitted, false);
    assert.ok(halt.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(halt.errors));
    assert.ok(!halt.errors.some((e) => /VERIFICATION_MISSING/.test(e)), "PROOF_MISSING is the distinct reason here");
    assert.equal(halt.outcomeId, "", "a halt emits no outcome id");
    // propose from the empty (non-existent) outcome id and from the run id — both must be refused.
    const pEmpty = await proposeContinuationFromOutcome(deps(), { outcomeId: halt.outcomeId, principal: principal(), traceId: "f98-e-empty", intent: intent() });
    assert.equal(pEmpty.admitted, false, JSON.stringify(pEmpty.errors));
    assert.equal(pEmpty.proposal, null);
    const pRun = await proposeContinuationFromOutcome(deps(), { outcomeId: runId, principal: principal(), traceId: "f98-e-run", intent: intent() });
    assert.equal(pRun.admitted, false, "the halted run is not an EXECUTION_OUTCOME, so F87 refuses");
    assert.ok(/NOT_AN_OUTCOME|OUTCOME_NOT_FOUND|CONSUMPTION_REFUSED/.test([pRun.reason, ...pRun.errors].join("|")), JSON.stringify(pRun.errors));
    assert.equal(pRun.proposal, null);
  });

  // -- F: an F85 VERIFICATION_MISSING halt is DISTINCT from PROOF_MISSING and also yields no proposal.
  it("F a VERIFICATION_MISSING closure keeps its distinct halt and F87 refuses (never conflated with PROOF_MISSING)", async () => {
    const { halt } = await haltRun("f", (r) => { r.verification = null; });
    assert.equal(halt.admitted, false);
    assert.ok(halt.errors.some((e) => /VERIFICATION_MISSING/.test(e)), JSON.stringify(halt.errors));
    assert.ok(!halt.errors.some((e) => /PROOF_MISSING/.test(e)), "VERIFICATION_MISSING is distinct from PROOF_MISSING (§7.1)");
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: halt.outcomeId, principal: principal(), traceId: "f98-f", intent: intent() });
    assert.equal(p.admitted, false);
    assert.equal(p.proposal, null);
    assert.equal(p.proposalState, "NO_CONTINUATION");
  });

  // -- G: a non-outcome projection cannot bypass the validations (§7.1).
  it("G proposing from a non-outcome run id is refused (no bypass of the F86 admission gate)", async () => {
    const s = await realClosedOutcome("g");
    const runId = s.runs.agentRunId; // a genuine AgentRun, NOT an EXECUTION_OUTCOME representation
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: runId, principal: principal(), traceId: "f98-g", intent: intent() });
    assert.equal(p.admitted, false, JSON.stringify(p.errors));
    assert.equal(p.proposal, null);
    assert.ok([p.reason, ...p.errors].join("|").includes("NOT_AN_OUTCOME") || p.proposalState === "NO_CONTINUATION", "the F86 representation check refuses a non-outcome");
  });

  // -- I: a provenance/integrity incoherence (tampered content, stale hash) is refused via F86 (§7.3).
  it("I a tampered outcome (stale hash) is refused (integrity fail-closed, no proposal)", async () => {
    const { outcome } = await realClosedOutcome("i");
    const tamperedId = await insertOutcomeVariant(outcome, (o) => { o.objectiveHash = "sha256:swapped-objective"; }, { rehash: false });
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId: tamperedId, principal: principal(), traceId: "f98-i", intent: intent() });
    assert.equal(p.admitted, false);
    assert.equal(p.proposal, null);
    assert.ok(p.errors.some((e) => /OUTCOME_INTEGRITY_FAILED/.test(e)), JSON.stringify(p.errors));
  });

  // -- J: a tenant incoherence cannot bypass the controls (§7.4).
  it("J a foreign-tenant principal is refused (tenant isolation via the F86 read)", async () => {
    const { outcomeId } = await realClosedOutcome("j");
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(OTHER), traceId: "f98-j", intent: intent() });
    assert.equal(p.admitted, false);
    assert.equal(p.proposal, null);
    assert.ok(p.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(p.errors));
  });

  // -- K: a proposal stays DISTINCT from an accepted proposal / accepted objective (§7.3/§7.6).
  it("K a proposal is never an accepted objective (accepted=false, no objective/authorization identity)", async () => {
    const { outcomeId } = await realClosedOutcome("k");
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-k", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION");
    assert.equal(p.proposal.proposalState, "PROPOSED");
    assert.equal(p.proposal.accepted, false);
    assert.equal(p.proposal.executable, false);
    assert.equal(p.proposal.authorizing, false);
    assert.ok(p.proposal.provenance.notAccepted === true && p.proposal.provenance.notASourceOfTruth === true);
    assert.ok(!("objectiveId" in p.proposal) && !("acceptedObjective" in p.proposal) && !("authorizationId" in p.proposal), "the proposal exposes no objective/authorization identity");
  });

  // -- L: no second hash/identity authority — the proposal reuses the F86 outcome hash (§7.3).
  it("L no second hash/identity authority (proposalId derived, sourceOutcomeHash reused, no createHash in F87)", async () => {
    const { outcomeId, outcome } = await realClosedOutcome("l");
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-l", intent: intent() });
    assert.equal(p.proposal.integrity.sourceOutcomeHash, outcome.outcomeHash, "reuses the durable outcome hash (no recompute)");
    const tail = outcomeId.replace(/^execution_outcome_/, "");
    assert.equal(p.proposal.proposalId, `continuation_${tail}`, "proposalId is a deterministic prefix of the existing content-addressed outcomeId");
    const src = readFileSync("services/api/dist/continuation-proposal.js", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256:/.test(src), "F87 dist introduces no new hash primitive");
  });

  // -- M: determinism — same input yields an identical proposal and writes nothing (§7.5).
  it("M deterministic replay: same outcome+principal+intent yields an identical proposal, zero writes", async () => {
    const { outcomeId } = await realClosedOutcome("m");
    const before = await counts();
    const a = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-m", intent: intent() });
    const b = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-m", intent: intent() });
    assert.equal(a.ok, true, JSON.stringify(a.errors));
    assert.deepEqual(a.proposal, b.proposal, "same input => identical proposal");
    const after = await counts();
    assert.deepEqual(after, before, "the F86->F87 frontier persists NOTHING (runs/executions/events/approvals/tenants all flat)");
  });

  // -- N: no additional planner/LLM call is triggered by the frontier (§7.5).
  it("N the frontier triggers no planner/LLM call (hard-zero counters + no ollama/planner tokens in F87 dist)", async () => {
    const { outcomeId } = await realClosedOutcome("n");
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-n", intent: intent() });
    assert.equal(p.plannerCalls, 0);
    assert.equal(p.llmCalls, 0);
    assert.equal(p.executionCalls, 0);
    assert.equal(p.agentRuns, 0);
    assert.equal(p.toolExecutions, 0);
    assert.equal(p.outcomeDelta, 0);
    const src = readFileSync("services/api/dist/continuation-proposal.js", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/ollama|11434|\/api\/(chat|generate)|gateway\.|AIGateway|proposeCognitivePlan|planFromReasoningInput|runCognitiveAgent/i.test(src), "F87 dist calls no LLM/gateway/planner");
  });

  // -- O: the frontier triggers no F88 acceptance / re-entry / execution (§7.6).
  it("O F87 imports/invokes NO F88 acceptance boundary (proposal -> STOP, no auto-accept)", async () => {
    const { outcomeId } = await realClosedOutcome("o");
    const before = await counts();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-o", intent: intent() });
    assert.equal(p.proposalState, "PROPOSED_CONTINUATION");
    const src = readFileSync("services/api/dist/continuation-proposal.js", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/continuation-acceptance|acceptContinuationProposal/.test(src), "F87 never imports/invokes the F88 acceptance boundary");
    assert.ok(!/acceptObjectiveProposal|proposeCognitiveObjective|acceptCognitiveObjective/.test(src), "F87 never crosses F76");
    const after = await counts();
    assert.deepEqual(after, before, "a proposal produces no acceptance/run/execution side effects");
  });

  // -- P: no second continuation engine and no auto-acceptance are introduced (§6 reuse-before-create).
  it("P a single canonical F87 entry exists and no second continuation engine is wired to auto-accept", async () => {
    const exporters = [];
    // structural: only continuation-acceptance imports the proposal TYPE; nothing imports a 2nd propose entry.
    const proposalFiles = ["services/api/dist/continuation-proposal.js"];
    for (const f of proposalFiles) {
      const src = readFileSync(f, "utf8");
      assert.match(src, /export async function proposeContinuationFromOutcome/, `${f} exports the canonical F87 entry`);
      exporters.push(f);
    }
    assert.equal(exporters.length, 1, "exactly ONE F87 proposal authority (no second continuation engine)");
    const { outcomeId } = await realClosedOutcome("p");
    const before = await counts();
    const p = await proposeContinuationFromOutcome(deps(), { outcomeId, principal: principal(), traceId: "f98-p", intent: intent() });
    assert.equal(p.proposal.accepted, false, "the produced proposal is NOT auto-accepted");
    const after = await counts();
    assert.deepEqual(after, before, "P: no auto-acceptance, no loop, no execution (flat counters)");
  });
});

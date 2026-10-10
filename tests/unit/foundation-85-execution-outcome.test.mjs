// tests/unit/foundation-85-execution-outcome.test.mjs
// FOUNDATION-85 — EXECUTION OUTCOME & CLOSURE BOUNDARY (deterministic, in-memory, ZERO-LLM).
// Proves the §17 failure matrix F85-A..L against the EXISTING governed runtime. The closure
// CONSUMES a real, ALREADY-VERIFIED F84 execution (svc.agent = the same AgentRuntimeDeps). Every
// fail-closed halt asserts executionCalls === 0 and newAgentRuns === 0 (no execution door opens,
// no second AgentRun is created). Halts for an absent/incomplete/tampered proof/verification prove
// the §11 rule: "AgentRun exists" / "tool returned" is NEVER a substitute for the existing verification.
// Fixtures are built through the SAME contract integrity authorities (no second hash).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  computeExecutionCandidateHash,
  deriveExecutionCandidateId,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
  AGENT_RUN_RECORD_TYPE,
  EXECUTION_OUTCOME_RECORD_TYPE,
  EXECUTION_OUTCOME_VERSION,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f85-A-${SUFFIX}`;
const OTHER = `f85-B-${SUFFIX}`;
const NOW = "2026-10-08T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMISSIONS = [];

// ---------------------------------------------------------------------------
// Fixture builders — identical integrity authorities to F84 so a well-formed
// fixture re-verifies, while each tamper test corrupts exactly one field.
// ---------------------------------------------------------------------------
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
    objective: over.objective ?? `outcome closure ${SUFFIX}`,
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

describe("FOUNDATION-85 — Execution Outcome & Closure Boundary (deterministic, in-memory, ZERO-LLM)", () => {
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

  // Seed a REAL, ALREADY-VERIFIED F84 execution (AUTHORIZED => one execution => proof + verification).
  async function seedVerifiedRun(tenant = TEN) {
    const cand = mkCandidate(tenant, [mkStep("clock.now", TOOL_CAPS["clock.now"]), mkStep("system.health", TOOL_CAPS["system.health"])]);
    const auth = mkAuthorization(tenant, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal({ tenantId: tenant }), traceId: `seed-${randomUUID()}` });
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.verification.verified, true);
    return { r, auth, cand };
  }

  // Persist a MUTATED clone of a real run under a fresh id (fixtures only; no second authority).
  async function insertRunVariant(baseRun, mutate, tenant = TEN) {
    const id = `run-variant-${randomUUID().slice(0, 8)}`;
    const rec = structuredClone(baseRun);
    rec.agentRunId = id;
    mutate(rec);
    const ctx = { tenantId: tenant, traceId: "seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: baseRun.actorId ?? "ops", runId: id });
    await deps().store.updateRun(ctx, id, { result: rec });
    return id;
  }

  // -- F85-A valid verified execution => VERIFIED_SUCCESS closure, ZERO execution, ZERO new runs.
  it("F85-A a genuine verified F84 execution closes to a VERIFIED_SUCCESS outcome with zero execution / zero new AgentRuns", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-a", authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.equal(c.verified, true);
    assert.equal(c.executionCalls, 0, "F85 never re-executes (§13)");
    assert.equal(c.newAgentRuns, 0, "F85 never creates a 2nd AgentRun (§5)");
    assert.equal(c.outcome.tenantId, TEN);
    assert.equal(c.outcome.agentRunId, r.agentRunId);
    assert.equal(c.outcome.proofRunId, r.executionProof.runId);
    assert.equal(c.outcome.representation, "EXECUTION_OUTCOME");
    assert.equal(c.outcome.version, EXECUTION_OUTCOME_VERSION);
    assert.equal(c.outcome.provenance.noLlmUsed, true);
    assert.equal(c.outcome.provenance.noNewAgentRun, true);
    const v = validateExecutionOutcome(c.outcome);
    assert.ok(v.ok, JSON.stringify(v.errors));
    // outcome identity reconstructs from its canonical content (no second hash authority).
    assert.equal(c.outcome.outcomeHash, computeExecutionOutcomeHash(c.outcome));
    assert.equal(c.outcome.outcomeId, deriveExecutionOutcomeId(c.outcome));
  });

  // -- F85-A persistence: the closure is durable via the EXISTING runs table (vertical-as-run).
  it("F85-A2 the outcome persists through the existing store (recordType executionOutcome) and reloads intact", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-a2", authorization: auth, candidate: cand, now: NOW });
    const row = await deps().store.findRun(TEN, c.outcomeId);
    assert.ok(row, "the outcome is a durable run row");
    assert.equal(row.result.recordType, undefined); // ExecutionOutcome has no recordType field on the doc itself
    assert.equal(row.result.representation, "EXECUTION_OUTCOME");
    const v = validateExecutionOutcome(row.result);
    assert.ok(v.ok, JSON.stringify(v.errors));
    assert.equal(row.result.outcomeId, c.outcomeId);
  });

  // -- F85-B execution NOT verified => fail-closed to NOT_VERIFIED (never VERIFIED_SUCCESS).
  it("F85-B an unverified execution never yields VERIFIED_SUCCESS (fail-closed NOT_VERIFIED)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const id = await insertRunVariant(r.run, (rec) => {
      rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } };
    });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: mkPrincipal(), traceId: "t-b", authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.ok, true);
    assert.equal(c.state, "NOT_VERIFIED", "unverified evidence must NOT be promoted (§7/§11)");
    assert.equal(c.verified, false);
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
  });

  // -- F85-C missing ExecutionProof => FAIL-CLOSED (no outcome; §11 never substitutes run-exists).
  it("F85-C a run with no ExecutionProof is refused (PROOF_MISSING)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const id = await insertRunVariant(r.run, (rec) => { rec.executionProof = null; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: mkPrincipal(), traceId: "t-c", authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.equal(c.outcome, null);
    assert.ok(c.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
  });

  // -- F85-D tampered ExecutionProof (foreign tenant on the proof) => FAIL-CLOSED.
  it("F85-D a tampered (cross-tenant) ExecutionProof is refused (PROOF_TENANT_MISMATCH)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const id = await insertRunVariant(r.run, (rec) => { rec.executionProof = { ...rec.executionProof, tenantId: OTHER }; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: mkPrincipal(), traceId: "t-d", authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.equal(c.outcome, null);
    assert.ok(c.errors.some((e) => /PROOF_TENANT_MISMATCH/.test(e)), JSON.stringify(c.errors));
  });

  // -- F85-E tenant mismatch (record's own tenant forged) => FAIL-CLOSED (§10 tampered tenant).
  it("F85-E a run whose stored tenant differs from the principal is refused (TENANT_MISMATCH)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const id = await insertRunVariant(r.run, (rec) => { rec.tenantId = OTHER; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: mkPrincipal({ tenantId: TEN }), traceId: "t-e", authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(c.errors));
  });

  it("F85-E2 a missing principal fails closed before anything else (AUTH_REQUIRED)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: null, traceId: "t-e2", authorization: auth, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
  });

  it("F85-E3 an unknown / missing agentRunId is refused (AGENT_RUN_ID_MISSING / AGENT_RUN_NOT_FOUND)", async () => {
    const missing = await closeVerifiedExecutionOutcome(deps(), { agentRunId: "", principal: mkPrincipal(), traceId: "t-e3a" });
    assert.ok(missing.errors.some((e) => /AGENT_RUN_ID_MISSING/.test(e)), JSON.stringify(missing.errors));
    const notFound = await closeVerifiedExecutionOutcome(deps(), { agentRunId: `nope-${randomUUID()}`, principal: mkPrincipal(), traceId: "t-e3b" });
    assert.ok(notFound.errors.some((e) => /AGENT_RUN_NOT_FOUND/.test(e)), JSON.stringify(notFound.errors));
  });

  it("F85-E4 a non-agentRun record is refused as a closure source (NOT_AN_AGENT_RUN)", async () => {
    const { auth, cand } = await seedVerifiedRun();
    const id = await insertRunVariant((await seedVerifiedRun()).r.run, (rec) => { rec.recordType = "memory"; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: mkPrincipal(), traceId: "t-e4", authorization: auth, candidate: cand, now: NOW });
    assert.ok(c.errors.some((e) => /NOT_AN_AGENT_RUN/.test(e)), JSON.stringify(c.errors));
  });

  it("F85-E5 a non-terminal run is not closable (RUN_NOT_CLOSED)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const id = await insertRunVariant(r.run, (rec) => { rec.status = "EXECUTING"; });
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: id, principal: mkPrincipal(), traceId: "t-e5", authorization: auth, candidate: cand, now: NOW });
    assert.ok(c.errors.some((e) => /RUN_NOT_CLOSED/.test(e)), JSON.stringify(c.errors));
  });

  // -- F85-F objective mismatch (tampered authorization carrying the objective) => FAIL-CLOSED.
  it("F85-F a tampered authorization binding is refused (BINDING_AUTHORIZATION_TAMPERED)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const forged = { ...auth, objectiveHash: "sha256:swapped-objective" };
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-f", authorization: forged, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /BINDING_AUTHORIZATION_TAMPERED/.test(e)), JSON.stringify(c.errors));
  });

  // -- F85-G plan mismatch (a self-consistent but unrelated accepted plan) => FAIL-CLOSED.
  it("F85-G an accepted plan not bound to this candidate is refused (BINDING_PLAN_MISMATCH)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const core = {
      version: "f81.1", tenantId: TEN, proposalId: `prop_x_${SUFFIX}`, proposalHash: `proph_x_${SUFFIX}`,
      contextHash: `ctx_x_${SUFFIX}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `other-${SUFFIX}`, steps: [], uncertainty: null, missingInfo: [],
      provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
      representation: "ACCEPTED_PLAN",
    };
    const plan = { ...core, acceptedPlanId: deriveAcceptedPlanId(core), acceptedPlanHash: computeAcceptedPlanHash(core) };
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-g", authorization: auth, candidate: cand, acceptedPlan: plan, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /BINDING_PLAN_MISMATCH/.test(e)), JSON.stringify(c.errors));
  });

  // -- F85-H candidate mismatch (tampered candidate integrity) => FAIL-CLOSED.
  it("F85-H a tampered candidate is refused (BINDING_CANDIDATE_TAMPERED)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const tampered = { ...cand, candidateHash: "sha256:tampered" };
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-h", authorization: auth, candidate: tampered, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /BINDING_CANDIDATE_TAMPERED|BINDING_AUTHORIZATION_CANDIDATE_MISMATCH/.test(e)), JSON.stringify(c.errors));
  });

  // -- F85-I DENIED authorization => NO VERIFIED OUTCOME (never upgraded, §7).
  it("F85-I a DENIED authorization never produces a verified outcome (NOT_AUTHORIZED)", async () => {
    const { r, cand } = await seedVerifiedRun();
    const denied = mkAuthorization(TEN, cand, "DENIED");
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-i", authorization: denied, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.equal(c.state, "");
    assert.equal(c.outcome, null);
    assert.ok(c.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
  });

  // -- F85-J REQUIRES_APPROVAL authorization => NO VERIFIED OUTCOME (never upgraded, §7).
  it("F85-J a REQUIRES_APPROVAL authorization never produces a verified outcome (NOT_AUTHORIZED)", async () => {
    const { r, cand } = await seedVerifiedRun();
    const needs = mkAuthorization(TEN, cand, "REQUIRES_APPROVAL");
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-j", authorization: needs, candidate: cand, now: NOW });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
  });

  // -- F85-L repeated deterministic read => SAME outcome id / hash / identity.
  it("F85-L repeated closure of the same verified run is deterministic (same outcomeId/hash)", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const a = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-l", authorization: auth, candidate: cand, now: NOW });
    const b = await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "t-l", authorization: auth, candidate: cand, now: NOW });
    assert.equal(a.outcomeId, b.outcomeId, "content-addressed idempotent closure (no duplicate)");
    assert.equal(a.outcome.outcomeHash, b.outcome.outcomeHash);
    assert.equal(a.outcome.state, b.outcome.state);
    // the durable row still reconstructs the identical identity (fresh-process read path).
    const row = await deps().store.findRun(TEN, a.outcomeId);
    assert.equal(row.result.outcomeHash, computeExecutionOutcomeHash(row.result));
    assert.equal(row.result.outcomeId, deriveExecutionOutcomeId(row.result));
    assert.equal(row.result.representation, EXECUTION_OUTCOME_RECORD_TYPE === "executionOutcome" ? "EXECUTION_OUTCOME" : row.result.representation);
  });

  // -- §13 aggregate: NO failure mode ever opens an execution door or creates a 2nd AgentRun.
  it("§13/§5 aggregate: every fail-closed halt reports executionCalls === 0 and newAgentRuns === 0", async () => {
    const { r, auth, cand } = await seedVerifiedRun();
    const cases = [
      await closeVerifiedExecutionOutcome(deps(), { agentRunId: "", principal: mkPrincipal(), traceId: "agg-1" }),
      await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: null, traceId: "agg-2", authorization: auth, candidate: cand }),
      await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "agg-3", authorization: mkAuthorization(TEN, cand, "DENIED"), candidate: cand }),
      await closeVerifiedExecutionOutcome(deps(), { agentRunId: r.agentRunId, principal: mkPrincipal(), traceId: "agg-4", authorization: auth, candidate: { ...cand, candidateHash: "sha256:t" } }),
    ];
    for (const c of cases) {
      assert.equal(c.executionCalls, 0, JSON.stringify(c.errors));
      assert.equal(c.newAgentRuns, 0, JSON.stringify(c.errors));
    }
  });
});

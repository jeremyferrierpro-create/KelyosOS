// tests/unit/foundation-84-authorized-execution.test.mjs
// FOUNDATION-84 — AUTHORIZED EXECUTION BOUNDARY (deterministic, in-memory, ZERO-LLM).
// Proves the §15 failure matrix A-L + §22 absence-of-implicit-authorization against the
// EXISTING governed runtime (svc.agent = the same AgentRuntimeDeps the verticals use).
// Halts (DENIED / REQUIRES_APPROVAL / missing / tampered / tenant / binding / readiness)
// assert executionCalls === 0 (the runtime is NEVER touched). The AUTHORIZED path runs
// the REAL runAgent over the in-memory backend and yields a REAL ExecutionProof. Unit
// fixtures are built through the SAME contract integrity authorities (no second hash).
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
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f84-A-${SUFFIX}`;
const OTHER = `f84-B-${SUFFIX}`;

// ---------------------------------------------------------------------------
// Fixture builders — they run the REAL integrity authorities so a well-formed
// fixture passes re-verification, while a tamper test corrupts exactly one field.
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
    candidateId: "",
    version: "f82.1",
    tenantId,
    acceptedPlanId: over.acceptedPlanId ?? `ap_${SUFFIX}`,
    acceptedPlanHash: over.acceptedPlanHash ?? `aph_${SUFFIX}`,
    proposalId: `prop_${SUFFIX}`,
    proposalHash: `proph_${SUFFIX}`,
    contextHash: `ctx_${SUFFIX}`,
    objectiveId: over.objectiveId ?? null,
    objectiveHash: over.objectiveHash ?? null,
    reasoningInputId: null,
    requestId: null,
    objective: over.objective ?? `authorized execution ${SUFFIX}`,
    steps,
    readiness: over.readiness ?? "READY",
    blockers: over.blockers ?? [],
    representation: "EXECUTION_CANDIDATE",
    candidateHash: "",
  };
  base.candidateHash = computeExecutionCandidateHash(base);
  base.candidateId = deriveExecutionCandidateId(base);
  return base;
}

function mkAuthorization(tenantId, candidate, decision, over = {}) {
  const base = {
    authorizationId: "",
    version: "f83.1",
    tenantId,
    decision,
    reasons: over.reasons ?? (decision === "AUTHORIZED" ? [] : ["TEST_SEED"]),
    candidateId: candidate.candidateId,
    candidateHash: candidate.candidateHash,
    acceptedPlanId: candidate.acceptedPlanId,
    acceptedPlanHash: candidate.acceptedPlanHash,
    objectiveId: candidate.objectiveId ?? null,
    objectiveHash: candidate.objectiveHash ?? null,
    riskCeiling: over.riskCeiling ?? "L0",
    approvalAboveRisk: over.approvalAboveRisk ?? null,
    provenance: {
      actorId: over.actorId ?? "ops",
      decidedBy: "F83.AuthorizationPolicyGate",
      basis: "ExecutionCandidate+AuthenticatedPrincipal+AgentRiskPolicy",
    },
    representation: "EXECUTION_AUTHORIZATION",
    authorizationHash: "",
  };
  base.authorizationHash = computeExecutionAuthorizationHash(base);
  base.authorizationId = deriveExecutionAuthorizationId(base);
  return base;
}

function mkPrincipal(over = {}) {
  return {
    tenantId: over.tenantId ?? TEN,
    actorId: over.actorId ?? "ops",
    scopes: over.scopes ?? ["agent:run", ...TOOL_PERMISSIONS],
    role: "member",
    expiresAt: Date.now() + 120_000,
  };
}

let TOOL_CAPS = {}; // toolId -> descriptor capabilities
let TOOL_PERMISSIONS = []; // union of required permissions for the read-only tools

describe("FOUNDATION-84 — Authorized Execution Boundary (deterministic, in-memory, ZERO-LLM)", () => {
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

  // -- §15 A DENIED => ZERO execution, runtime never touched.
  it("A DENIED authorization is refused with executionCalls === 0 (AUTHORIZED != EXECUTED)", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const auth = mkAuthorization(TEN, cand, "DENIED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-a" });
    assert.equal(r.admitted, false);
    assert.equal(r.executionCalls, 0, "DENIED must never invoke the runtime");
    assert.equal(r.agentRunId, "");
    assert.equal(r.run, null);
    assert.equal(r.executionProof, null);
    assert.ok(r.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15/§11 B REQUIRES_APPROVAL => ZERO execution (F84 never upgrades it, never becomes an ApprovalStore).
  it("B REQUIRES_APPROVAL is refused with executionCalls === 0 (never upgraded to AUTHORIZED)", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const auth = mkAuthorization(TEN, cand, "REQUIRES_APPROVAL");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-b" });
    assert.equal(r.admitted, false);
    assert.equal(r.executionCalls, 0, "REQUIRES_APPROVAL must never invoke the runtime");
    assert.equal(r.agentRunId, "");
    assert.ok(r.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15/§22 C AUTHORIZED => EXACTLY ONE real execution, real ExecutionProof, real verification.
  it("C AUTHORIZED executes EXACTLY once through the existing runtime and yields a real verified ExecutionProof", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"]), mkStep("system.health", TOOL_CAPS["system.health"])]);
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-c" });
    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 1, "one authorization => one execution");
    assert.equal(r.authorizationId, auth.authorizationId);
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.ok, true);
    assert.equal(r.error, null);
    // real steps COMPLETED through runOrchestration.
    assert.equal(r.run.steps.length, 2);
    assert.ok(r.run.steps.every((s) => s.state === "COMPLETED"), "each authorized step really executed");
    // EXISTING verification + proof surfaced, never fabricated.
    assert.equal(r.verification, r.run.verification);
    assert.equal(r.verification.verified, true, JSON.stringify(r.verification));
    assert.equal(r.executionProof, r.run.executionProof);
    assert.equal(r.executionProof.status, "COMPLETED");
    assert.equal(r.executionProof.tenantId, TEN);
    assert.equal(r.executionProof.finalized, true);
    assert.equal(r.run.provenance.noLlmUsed, true, "F84 execution is ZERO-LLM");
  });

  // -- §16 idempotence: the same authorization replays the SAME run (no re-execution, no duplicate).
  it("C2 idempotence — a second execution of the same authorization replays the same AgentRun", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const a = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-c2" });
    const b = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-c2" });
    assert.equal(a.agentRunId, b.agentRunId, "content-addressed + idempotencyKey = authorizationId => one run");
    assert.equal(b.status, "SUCCEEDED");
    assert.equal(b.executionCalls, 1, "the compositor invokes the runtime once per call; the runtime replays");
  });

  // -- §15 D tampered authorization => ZERO execution (integrity).
  it("D a tampered authorizationHash is refused with executionCalls === 0", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const auth = { ...mkAuthorization(TEN, cand, "AUTHORIZED"), authorizationHash: "sha256:tampered" };
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-d" });
    assert.equal(r.executionCalls, 0);
    assert.equal(r.admitted, false);
    assert.ok(r.errors.some((e) => /AUTHORIZATION_HASH_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15 E tampered candidate => ZERO execution (integrity).
  it("E a tampered candidateHash is refused with executionCalls === 0", async () => {
    const cand = { ...mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]), candidateHash: "sha256:tampered" };
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED"); // authorization points at the tampered hash
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-e" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /CANDIDATE_INTEGRITY_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15 F cross-tenant / forged tenant => ZERO execution.
  it("F a candidate from another tenant is refused with executionCalls === 0 (tenant integrity)", async () => {
    const foreign = mkCandidate(OTHER, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    // an authorization legitimately bound to the foreign candidate, but held by the local tenant.
    const auth = mkAuthorization(TEN, foreign, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: foreign, principal: mkPrincipal({ tenantId: TEN }), traceId: "t-f" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15/§18 G authorization bound to a DIFFERENT candidate (F83-bypass / replay) => ZERO.
  it("G an authorization that does not bind this candidate is refused with executionCalls === 0", async () => {
    const c1 = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])], { objective: `obj-1-${SUFFIX}` });
    const c2 = mkCandidate(TEN, [mkStep("system.health", TOOL_CAPS["system.health"])], { objective: `obj-2-${SUFFIX}` });
    const authForC1 = mkAuthorization(TEN, c1, "AUTHORIZED");
    // swap: present the c1 authorization against c2 — a bypass attempt.
    const r = await executeAuthorizedExecution(deps(), { authorization: authForC1, candidate: c2, principal: mkPrincipal(), traceId: "t-g" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /AUTHORIZATION_CANDIDATE_BINDING_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15/§6 H forged accepted-plan binding => ZERO (only when a plan is supplied).
  it("H a supplied accepted plan that does not match the candidate binding is refused (executionCalls === 0)", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])], { acceptedPlanId: `ap_real_${SUFFIX}`, acceptedPlanHash: `aph_real_${SUFFIX}` });
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    // a self-consistent but DIFFERENT accepted plan (forged binding).
    const core = {
      version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${SUFFIX}`, objectiveId: cand.objectiveId, objectiveHash: cand.objectiveHash,
      reasoningInputId: null, requestId: null, objective: cand.objective, steps: [], uncertainty: null,
      missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
      representation: "ACCEPTED_PLAN",
    };
    const plan = { ...core, acceptedPlanId: deriveAcceptedPlanId(core), acceptedPlanHash: computeAcceptedPlanHash(core) };
    assert.notEqual(plan.acceptedPlanId, cand.acceptedPlanId, "fixture: a different accepted-plan identity");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, acceptedPlan: plan, principal: mkPrincipal(), traceId: "t-h" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /BINDING_PLAN_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  it("H2 a forged (tampered-hash) accepted plan is refused at integrity (executionCalls === 0)", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])], { acceptedPlanId: `ap_real_${SUFFIX}`, acceptedPlanHash: `aph_real_${SUFFIX}` });
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const core = {
      version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${SUFFIX}`, objectiveId: cand.objectiveId, objectiveHash: cand.objectiveHash,
      reasoningInputId: null, requestId: null, objective: cand.objective, steps: [], uncertainty: null,
      missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
      representation: "ACCEPTED_PLAN",
    };
    const forged = { ...core, acceptedPlanId: deriveAcceptedPlanId(core), acceptedPlanHash: "sha256:forged", };
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, acceptedPlan: forged, principal: mkPrincipal(), traceId: "t-h2" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /BINDING_PLAN_INTEGRITY_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // -- §15/§5 I missing authorization => ZERO (a missing authorization is never ignorable).
  it("I a missing authorization is refused with executionCalls === 0 (never ignorable)", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const r = await executeAuthorizedExecution(deps(), { authorization: null, candidate: cand, principal: mkPrincipal(), traceId: "t-i" });
    assert.equal(r.executionCalls, 0);
    assert.equal(r.admitted, false);
    assert.ok(r.errors.some((e) => /NO_AUTHORIZATION/.test(e)), JSON.stringify(r.errors));
  });

  it("I2 a missing principal is refused before anything else (executionCalls === 0)", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: null, traceId: "t-i2" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(r.errors));
  });

  // -- §12/§15 J a step whose tool is not available => runAgent IS invoked (executionCalls 1) but
  //    the EXISTING governance fail-closes (BLOCKED), and NO execution proof is claimed.
  it("J an executable-but-unavailable tool passes the boundary yet is fail-closed by the existing runtime (never a fake success)", async () => {
    const cand = mkCandidate(TEN, [mkStep("ghost.tool", [], { stepId: "st_ghost" })]);
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-j" });
    assert.equal(r.admitted, true, "the boundary admits an AUTHORIZED, READY candidate; governance decides executability");
    assert.equal(r.executionCalls, 1);
    assert.equal(r.status, "BLOCKED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.ok, false, "a BLOCKED governance outcome is never surfaced as success");
    assert.equal(r.executionProof, null, "no execution proof is fabricated for a non-executed run");
    assert.equal(r.verification?.verified ?? false, false, "verification is never forced true");
  });

  // -- §15/§12 a non-READY candidate / step => ZERO execution (F84 never executes a non-ready step).
  it("K a non-READY candidate is refused with executionCalls === 0", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])], { readiness: "PARTIAL" });
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-k" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /READINESS_NOT_READY/.test(e)), JSON.stringify(r.errors));
  });

  it("K2 a candidate whose step is not materialization-READY is refused with executionCalls === 0", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"], { materializationStatus: "UNKNOWN" })]);
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-k2" });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /STEP_NOT_READY/.test(e)), JSON.stringify(r.errors));
  });

  // -- §14 L verification failure => the compositor surfaces runAgent's own non-verified outcome
  //    and NEVER promotes it to success (EXECUTED != VERIFIED). A BLOCKED run is the concrete case.
  it("L the compositor never fabricates verification (it surfaces exactly what the existing runtime returns)", async () => {
    const cand = mkCandidate(TEN, [mkStep("ghost.tool", [], { stepId: "st_ghost_l" })]);
    const auth = mkAuthorization(TEN, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal(), traceId: "t-l" });
    assert.equal(r.verification, r.run?.verification ?? null, "verification is the runtime's, not the boundary's invention");
    assert.equal(r.executionProof, r.run?.executionProof ?? null, "the proof is the runtime's, never synthesized here");
    assert.notEqual(r.status, "SUCCEEDED", "a non-executed run is never reported as SUCCEEDED");
    assert.equal(r.ok, false);
  });

  // -- §22 absence-of-implicit-authorization aggregate.
  it("§22 aggregate: DENIED/REQUIRES_APPROVAL/missing => 0 calls; AUTHORIZED => exactly 1", async () => {
    const cand = mkCandidate(TEN, [mkStep("clock.now", TOOL_CAPS["clock.now"])]);
    const denied = await executeAuthorizedExecution(deps(), { authorization: mkAuthorization(TEN, cand, "DENIED"), candidate: cand, principal: mkPrincipal(), traceId: "agg-1" });
    const needs = await executeAuthorizedExecution(deps(), { authorization: mkAuthorization(TEN, cand, "REQUIRES_APPROVAL"), candidate: cand, principal: mkPrincipal(), traceId: "agg-2" });
    const missing = await executeAuthorizedExecution(deps(), { authorization: null, candidate: cand, principal: mkPrincipal(), traceId: "agg-3" });
    assert.equal(denied.executionCalls + needs.executionCalls + missing.executionCalls, 0, "no implicit authorization exists");
    const authOk = mkAuthorization(TEN, cand, "AUTHORIZED");
    const good = await executeAuthorizedExecution(deps(), { authorization: authOk, candidate: cand, principal: mkPrincipal(), traceId: "agg-4" });
    assert.equal(good.executionCalls, 1, "an AUTHORIZED decision executes exactly once");
    assert.equal(good.status, "SUCCEEDED");
  });
});

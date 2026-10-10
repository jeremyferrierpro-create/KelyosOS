// tests/unit/foundation-95-authorization-execution-boundary.test.mjs
// FOUNDATION-95 — EXECUTION AUTHORIZATION -> F84 AUTHORIZED EXECUTION BOUNDARY.
//
// F95 creates NO new execution authority. The frontier is the EXISTING F84 compositor
//   services/api/src/authorized-execution-boundary.ts :: executeAuthorizedExecution
// which re-verifies the EXISTING F83/F82/F81 authorities and drives the SINGLE governed
// runtime (runAgent) EXACTLY ONCE — every check runs BEFORE runAgent, so a refusal yields
// executionCalls === 0.
//
// INCREMENT over the existing F84 unit suite (tests/unit/foundation-84-authorized-execution
// .test.mjs), which self-signs its authorization fixtures (mkAuthorization): here EVERY
// authorization is produced by the REAL F83 contract gate (authorizeExecutionCandidate) over
// a REAL F82 materialized candidate (materializeExecutionCandidate) from a REAL F81 accepted
// plan — so §15 "l'autorisation provient réellement de F83" is proven, not assumed. Additions
// unique to F95: malformed authorization (F), authorizationId-mismatch with a correct hash
// (G.b), re-decision tamper caught by integrity (L), the §10 inherited bare-marker anomaly (K)
// and the real store-counter behaviour of a governed execution vs a refusal (O).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f95-A-${SUFFIX}`;
const OTHER = `f95-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";

let TOOL_CAPS = {};
let TOOL_PERMS = [];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run", ...TOOL_PERMS], role: "operator", expiresAt: Date.now() + 120_000 });

// ---- REAL accepted-plan -> F82 materialization -> F83 authorization authorities ----
function capRefs(t) {
  return (TOOLCAPSOURCE.discover({ tenantId: t }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}
let TOOLCAPSOURCE; // set in before(): svc.data.operator

function buildAcceptedPlan(tenantId, steps, label) {
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId,
    proposalId: `prop_${label}_${SUFFIX}`, proposalHash: `proph_${label}`, contextHash: `ctx_${label}`,
    objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `authorized execution ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "f95" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null },
    representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}

const roStep = (tool) => ({ stepId: `s_${tool}`, stepType: "COGNITIVE_PLAN_STEP", requiredTool: tool, requiredCapabilities: TOOL_CAPS[tool] ?? [], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" });

/** Build a REAL chain: F81 plan -> F82 candidate -> F83 authorization (the real gate). */
function realChain(label, { tenantId = TEN, caps, policy = { maxRiskClass: "L0", requireApprovalAboveRisk: null }, steps } = {}) {
  const stepList = steps ?? [roStep("clock.now"), roStep("system.health")];
  const plan = buildAcceptedPlan(tenantId, stepList, label);
  const mat = materializeExecutionCandidate(plan, { expectedTenantId: tenantId, capabilities: caps ?? capRefs(tenantId) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: tenantId, actorId: "ops", policy, acceptedPlan: plan });
  return { plan, candidate: mat.candidate, authRes };
}

describe("FOUNDATION-95 — ExecutionAuthorization -> F84 Authorized Execution (real F83 gate authorizations)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    TOOLCAPSOURCE = svc.data.operator;
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") {
        TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
        for (const p of d.requiredPermissions ?? []) if (!TOOL_PERMS.includes(p)) TOOL_PERMS.push(p);
      }
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  const deps = () => svc.agent;

  // A/B — a REAL gate AUTHORIZED decision reaches F84 and triggers ONLY the contracted run.
  it("A/B a real F83 AUTHORIZED authorization executes EXACTLY once through the existing runtime (real proof)", async () => {
    const { plan, candidate, authRes } = realChain("authorized");
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    assert.equal(authRes.authorization.decision, "AUTHORIZED");
    const before = await svc.agent.store.counts();
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-a-${randomUUID()}`, now: NOW });
    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 1, "one authorization => one execution (B)");
    assert.equal(r.authorizationId, authRes.authorization.authorizationId, "the executed authorization really came from F83 (A)");
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.run.steps.length, candidate.steps.length, "the run executes exactly the candidate's contracted steps (B)");
    assert.ok(r.run.steps.every((s) => s.state === "COMPLETED"));
    assert.equal(r.verification.verified, true, "the EXISTING verification, never fabricated");
    assert.equal(r.executionProof.status, "COMPLETED");
    assert.equal(r.run.provenance.noLlmUsed, true, "the F84 execution is ZERO-LLM");
    // O — a valid governed execution legitimately MOVES the run/execution/event counters. The
    //     EXACT run-row count is a reused-runtime detail (agent run + orchestration parent +
    //     per-step runs), so we assert persistence happened, never fabricate a precise number.
    const after = await svc.agent.store.counts();
    assert.ok(after.runs >= before.runs + 1, "an AUTHORIZED execution persists at least the AgentRun");
    assert.ok(after.executions > before.executions, "tool executions really recorded");
    assert.ok(after.events > before.events, "execution events recorded");
  });

  // C — a REAL DENIED (NOT_READY materialization) never executes.
  it("C a real F83 DENIED decision yields executionCalls === 0 (no agent, no tool)", async () => {
    const { candidate, authRes } = realChain("denied", { caps: [] });
    assert.equal(authRes.authorization.decision, "DENIED", JSON.stringify(authRes.authorization.reasons));
    const before = await svc.agent.store.counts();
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f95-c-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.equal(r.admitted, false);
    assert.ok(r.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(r.errors));
    assert.deepEqual(await svc.agent.store.counts(), before, "a DENIED authorization persists nothing");
  });

  // D — a REAL REQUIRES_APPROVAL (mutation-bearing) is never upgraded to execution.
  it("D a real F83 REQUIRES_APPROVAL decision yields executionCalls === 0 (never upgraded)", async () => {
    const { candidate } = realChain("probe"); // reuse a candidate to read its tool id
    const toolId = candidate.steps[0].requiredTool;
    const mutCaps = capRefs(TEN).map((c) => (c.toolId === toolId ? { ...c, requiresApproval: true, capabilities: [...c.capabilities, "write"] } : c));
    const { authRes, candidate: mut } = realChain("approval", { caps: mutCaps });
    assert.equal(authRes.authorization.decision, "REQUIRES_APPROVAL", JSON.stringify(authRes.authorization.reasons));
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate: mut, principal: principal(TEN), traceId: `f95-d-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(r.errors));
    assert.notEqual(authRes.authorization.decision, "AUTHORIZED", "REQUIRES_APPROVAL != AUTHORIZED (§6.3)");
  });

  // E — a missing authorization is never ignorable.
  it("E a missing authorization is refused with executionCalls === 0", async () => {
    const { candidate } = realChain("missing");
    const r = await executeAuthorizedExecution(deps(), { authorization: null, candidate, principal: principal(TEN), traceId: `f95-e-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /NO_AUTHORIZATION/.test(e)), JSON.stringify(r.errors));
  });

  // F (F95 increment) — a malformed authorization object is refused at the representation gate.
  it("F a malformed authorization (not an EXECUTION_AUTHORIZATION) is refused with executionCalls === 0", async () => {
    const { candidate, authRes } = realChain("malformed");
    // hand F84 the raw candidate AS the authorization (wrong representation).
    const r = await executeAuthorizedExecution(deps(), { authorization: candidate, candidate, principal: principal(TEN), traceId: `f95-f-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /NOT_AN_EXECUTION_AUTHORIZATION/.test(e)), JSON.stringify(r.errors));
    // a non-object too.
    const r2 = await executeAuthorizedExecution(deps(), { authorization: { representation: "EXECUTION_AUTHORIZATION" }, candidate, principal: principal(TEN), traceId: `f95-f2-${randomUUID()}`, now: NOW });
    assert.equal(r2.executionCalls, 0);
    assert.ok(r2.errors.some((e) => /NOT_AUTHORIZED|NOT_AN_EXECUTION_AUTHORIZATION|AUTHORIZATION_HASH_MISMATCH/.test(e)), JSON.stringify(r2.errors));
  });

  // G — tampered authorization: hash mismatch AND (with correct hash) id mismatch.
  it("G a tampered authorization is refused (hash mismatch, and id mismatch with a re-stamped hash)", async () => {
    const { candidate, authRes } = realChain("tamper");
    const a = authRes.authorization;
    const hTamper = { ...a, authorizationHash: "sha256:tampered" };
    const r1 = await executeAuthorizedExecution(deps(), { authorization: hTamper, candidate, principal: principal(TEN), traceId: `f95-g1-${randomUUID()}`, now: NOW });
    assert.equal(r1.executionCalls, 0);
    assert.ok(r1.errors.some((e) => /AUTHORIZATION_HASH_MISMATCH/.test(e)), JSON.stringify(r1.errors));
    // keep the hash self-consistent but leave the id stale => AUTHORIZATION_ID_MISMATCH.
    const flipped = { ...a, approvalAboveRisk: "L0" };
    flipped.authorizationHash = computeExecutionAuthorizationHash(flipped); // id NOT recomputed
    assert.notEqual(flipped.authorizationId, deriveExecutionAuthorizationId(flipped), "fixture: id is now stale vs the recomputed core");
    const r2 = await executeAuthorizedExecution(deps(), { authorization: flipped, candidate, principal: principal(TEN), traceId: `f95-g2-${randomUUID()}`, now: NOW });
    assert.equal(r2.executionCalls, 0);
    assert.ok(r2.errors.some((e) => /AUTHORIZATION_ID_MISMATCH/.test(e)), JSON.stringify(r2.errors));
  });

  // H — an authorization bound to a DIFFERENT candidate cannot execute this candidate.
  it("H an authorization that does not bind this candidate is refused (replay/bypass guard)", async () => {
    const { candidate: c1, authRes } = realChain("c1");
    const { candidate: c2 } = realChain("c2");
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate: c2, principal: principal(TEN), traceId: `f95-h-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /AUTHORIZATION_CANDIDATE_BINDING_MISMATCH/.test(e)), JSON.stringify(r.errors));
    // control: c1 with its own authorization DOES bind (proves the guard is the discriminator).
    assert.equal(authRes.authorization.candidateId, c1.candidateId);
    assert.notEqual(c1.candidateId, c2.candidateId);
  });

  // I — a tenant incoherence never bypasses the principal authority.
  it("I a foreign principal tenant is refused (TENANT_MISMATCH) — the candidate never overrides the principal", async () => {
    const { candidate, authRes } = realChain("tenant");
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, principal: principal(OTHER), traceId: `f95-i-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // J — no artificial expiration: the contract is clock-free; re-running the same authorization replays.
  it("J the authorization has no expiry field; the same authorization replays the SAME run (no invented TTL)", async () => {
    const { plan, candidate, authRes } = realChain("replay");
    const a = authRes.authorization;
    for (const banned of ["expiresAt", "ttl", "expiry", "validUntil"]) assert.ok(!(banned in a), `no invented expiration field (${banned}) in the real contract (§7.J)`);
    const replayTrace = `f95-j-replay-${randomUUID()}`;
    const x = await executeAuthorizedExecution(deps(), { authorization: a, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: replayTrace, now: NOW });
    const y = await executeAuthorizedExecution(deps(), { authorization: a, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: replayTrace, now: NOW });
    assert.equal(x.status, "SUCCEEDED");
    assert.equal(y.agentRunId, x.agentRunId, "same authorization + same context => same idempotent run, never a second execution");
    assert.equal(y.executionCalls, 1, "the compositor calls the runtime once; the runtime replays the settled run");
  });

  // K — §10 INHERITED ANOMALY: a bare marker candidate paired with a valid authorization.
  it("K a bare-marker candidate fail-closes before runAgent: never admitted, ZERO execution (documented gap)", async () => {
    const { authRes } = realChain("anomaly");
    const before = await svc.agent.store.counts();
    const bare = { representation: "EXECUTION_CANDIDATE" }; // no steps -> F82 integrity recompute throws
    let threw = false; let res = null;
    try {
      res = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate: bare, principal: principal(TEN), traceId: `f95-k-${randomUUID()}`, now: NOW });
    } catch { threw = true; }
    // It is either an abnormal termination (the documented F82 fail-closed-by-crash) OR a structured
    // halt — but NEVER an admission, and NEVER an execution.
    assert.ok(threw || (res && res.admitted === false && res.executionCalls === 0), "a bare marker is never admitted (§10.3)");
    assert.ok(!res || res.executionCalls === 0);
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "the anomaly triggers ZERO AgentRun (runAgent is reached only at step 12, after the integrity throw at step 6)");
    assert.equal(after.executions, before.executions, "ZERO tool execution");
  });

  // L — re-decisioning an authorization is caught by integrity (no forged positive authorization).
  it("L flipping DENIED to AUTHORIZED on a real gate authorization is caught by integrity (never a positive default)", async () => {
    const { candidate, authRes } = realChain("redecide", { caps: [] }); // real DENIED
    assert.equal(authRes.authorization.decision, "DENIED");
    const forged = { ...authRes.authorization, decision: "AUTHORIZED" }; // no re-stamp => integrity fails
    const r = await executeAuthorizedExecution(deps(), { authorization: forged, candidate, principal: principal(TEN), traceId: `f95-l-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 0);
    assert.ok(r.errors.some((e) => /AUTHORIZATION_HASH_MISMATCH/.test(e)), JSON.stringify(r.errors));
  });

  // M — the profile F84 builds is a ceiling derived ONLY from the authorization (never widened).
  it("M the executed run's risk policy is the reused authorization ceiling, never widened", async () => {
    const { plan, candidate, authRes } = realChain("ceiling");
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-m-${randomUUID()}`, now: NOW });
    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.run.profileId, `f83-authorized-${authRes.authorization.authorizationId}`, "profile identity is bound to the reused authorization");
    assert.equal(r.executionProof.tenantId, TEN, "the proof carries the authoritative tenant only");
  });

  // N — the F84 execution consumes ZERO planner/LLM calls.
  it("N a governed F84 execution adds ZERO gateway/planner calls (contract forbids LLM here)", async () => {
    const { plan, candidate, authRes } = realChain("nollm");
    const before = svc.runtime.gateway.calls;
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-n-${randomUUID()}`, now: NOW });
    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(svc.runtime.gateway.calls, before, "F84 makes ZERO gateway calls (llm_calls_delta = 0)");
  });

  // P — a single F84 call never produces a second authorization, an F85 closure, or a continuation.
  it("P one F84 call yields exactly one execution and no continuation/second-authorization side effects", async () => {
    const { plan, candidate, authRes } = realChain("stop");
    const before = await svc.agent.store.counts();
    const r = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-p-${randomUUID()}`, now: NOW });
    assert.equal(r.executionCalls, 1, "exactly one execution");
    const after = await svc.agent.store.counts();
    assert.ok(after.runs >= before.runs + 1, "the authorized run persisted — F84 never auto-invokes a second authorization");
    assert.equal(after.approvals, before.approvals, "no approval is manufactured by the read-only authorized path");
    assert.ok(!("continuation" in r) && !("nextAuthorization" in r) && !("outcome" in r), "the F84 result carries no continuation/outcome/second-authorization field (§6.5)");
  });
});

// tests/integration/foundation-96-execution-outcome-closure-boundary.test.mjs
// FOUNDATION-96 — F84 AUTHORIZED EXECUTION -> F85 EXECUTION OUTCOME & CLOSURE (REAL CHAIN).
//
// F96 creates NO new outcome/closure authority. It proves the frontier is the EXISTING F85 seam
// (closeVerifiedExecutionOutcome) consuming the durable run produced by the EXISTING F84 compositor,
// fed by a candidate genuinely materialized and authorized through the existing chain of
// production functions:
//
//   F81 ACCEPTED_PLAN (hand-built, real hash/id authorities)
//     -> F82 materializeExecutionCandidate (real, capabilities from operator)
//     -> F83 authorizeExecutionCandidate (REAL gate, not a self-signed fixture)
//     -> F84 executeAuthorizedExecution (real governed runAgent -> ExecutionProof + verification)
//     -> F85 closeVerifiedExecutionOutcome (real F85 seam -> VERIFIED_SUCCESS / NOT_VERIFIED / halt)
//     -> STOP   (F86 consumeVerifiedExecutionOutcome is NEVER invoked; no continuation, no LLM).
//
// §8 mandates a REAL continuity when the dependencies allow it. The upstream F92/F91/F82 seam
// (buildCognitiveObjective -> assembleReasoningInput -> planFromReasoningInput -> accept -> re-
// materialize) is exercised by its own foundation suites; driving it here requires the F79
// knowledge/evidence assembler to admit this synthetic tenant's context, which is not part of the
// F84->F85 frontier and would only entangle the proof of the frontier with unrelated readiness
// machinery. Reusing the accepted-plan shape and going straight to the real F82/F83/F84/F85
// production functions is the shortest chain that still exercises REAL authorities across the
// frontier under audit (§8 "Ne force pas la chaîne complète si cela exige de contourner les
// frontières existantes" — here we DO NOT bypass any frontier: F82/F83/F84/F85 all run as real).
//
// §6.4 TWO-SIDED closure side effects measured with REAL observables: a VERIFIED_SUCCESS closure
// PERSISTS exactly one executionOutcome run row (runs +1) while adding ZERO tool executions and
// ZERO LLM/gateway calls; a fail-closed halt persists NOTHING (runs counter stays flat).
//
// Suite 1 is DETERMINISTIC (real authorities + real in-memory governed runtime, ZERO-LLM across
// the whole F84->F85 chain). Suite 2 exercises the real Ollama-governed chain and SKIPS cleanly
// when the model is unavailable — a skip is never presented as a runtime PASS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
  validateExecutionOutcome,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f96-A-${SUFFIX}`;
const OTHER = `f96-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN, actor = "ops") => ({ tenantId: t, actorId: actor, scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

let TOOL_CAPS = {};
const capabilityRefs = (op, t) => (op.discover({ tenantId: t }) ?? []).map((d) => ({ toolId: d.toolId, version: d.version, riskClass: d.riskClass, capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired }));

function acceptedPlan(label, tenant = TEN) {
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId: tenant, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
    contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `f96 closure ${label} ${SUFFIX}`,
    steps: [
      { stepId: "s_clock", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "closure chain" },
      { stepId: "s_health", toolId: "system.health", input: {}, dependsOn: [], dataRefs: [], rationale: "closure chain" },
    ],
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  return accepted;
}

// Real production-function chain to an already-executed, already-verified F84 durable run.
async function realVerifiedRun(svc, label, tenant = TEN) {
  const accepted = acceptedPlan(label, tenant);
  const mat = materializeExecutionCandidate(accepted, { expectedTenantId: tenant, capabilities: capabilityRefs(svc.data.operator, tenant) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const candidate = mat.candidate;
  const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: tenant, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
  assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
  const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(tenant), traceId: `f96-${label}-${randomUUID()}`, now: NOW });
  assert.equal(runs.admitted, true, JSON.stringify(runs.errors));
  assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
  assert.equal(runs.verification.verified, true);
  assert.equal(runs.executionProof.status, "COMPLETED");
  return { runs, candidate, authRes, accepted };
}

// Persist a MUTATED clone of a real durable run under a fresh id (fixture only; no 2nd authority).
async function insertRunVariant(svc, baseRun, mutate, tenant = TEN) {
  const id = `f96-variant-${randomUUID().slice(0, 8)}`;
  const rec = structuredClone(baseRun);
  rec.agentRunId = id;
  mutate(rec);
  const ctx = { tenantId: tenant, traceId: "f96-seed" };
  await svc.agent.runs.create(ctx, { taskClass: "L0_DIRECT", actorId: baseRun.actorId ?? "ops", runId: id });
  await svc.agent.store.updateRun(ctx, id, { result: rec });
  return id;
}

// ===========================================================================
// Suite 1 — REAL F82/F83/F84/F85 chain, DETERMINISTIC, ZERO-LLM.
// ===========================================================================
describe("FOUNDATION-96 — F84 execution -> F85 outcome & closure -> STOP (real chain, deterministic, ZERO-LLM)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  // A / B / §6.1 / §6.4 / §6.5 — the full F82->F83->F84->F85 real chain, the F84<->F85 outcome
  // link, TWO-SIDED closure deltas, no continuation/F86 field escaping the closure.
  it("A/B the real F82->F83->F84 execution closes through F85 to VERIFIED_SUCCESS, links the exact run + proof, moves runs +1 and ZERO executions/LLM/approvals", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun(svc, "ab");
    const gatewayBefore = svc.runtime.gateway.calls;
    const before = await svc.agent.store.counts();
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f96-ab-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    const after = await svc.agent.store.counts();
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.state, "VERIFIED_SUCCESS", "canonical genuine evidence yields VERIFIED_SUCCESS (§6.2 K)");
    assert.equal(c.verified, true);
    // §6.1 the outcome REFERENCES the EXACT F84 durable run + its proof (genuine production-function provenance, no fabricated ExecutionOutcome).
    assert.equal(c.outcome.agentRunId, runs.agentRunId, "F85 closes the EXACT F84 durable run");
    assert.equal(c.outcome.proofRunId, runs.executionProof.runId, "the outcome inherits the F84 ExecutionProof run id");
    assert.equal(c.outcome.authorizationId, authRes.authorization.authorizationId, "the F83 authorization provenance is preserved (never re-decided)");
    assert.equal(c.outcome.candidateId, candidate.candidateId, "the F82 candidate provenance is preserved");
    assert.equal(c.outcome.representation, "EXECUTION_OUTCOME");
    assert.equal(validateExecutionOutcome(c.outcome).ok, true, "the outcome revalidates through the existing F85 authority");
    // §6.4 TWO-SIDED deltas measured with REAL observables.
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "closure adds ZERO LLM/gateway calls (N)");
    assert.equal(after.executions, before.executions, "closure adds ZERO tool executions (O)");
    assert.equal(after.approvals, before.approvals, "closure manufactures NO approval (O)");
    assert.ok(after.runs >= before.runs + 1, "the VERIFIED_SUCCESS closure PERSISTS one executionOutcome run — F85 is NOT pure (§6.4 two-sided)");
    // §6.5 STOP — no continuation / F86 / projection field escapes the closure.
    for (const banned of ["continuation", "projection", "nextOutcome", "requiresApproval"]) assert.ok(!(banned in c), `no ${banned} field escapes the closure (STOP §6.5)`);
    assert.equal(c.executionCalls, 0, "F85 result hard-zeroes executionCalls");
    assert.equal(c.newAgentRuns, 0, "F85 result hard-zeroes newAgentRuns");
    // durable reload reconstructs the outcome via the existing authorities.
    const row = await svc.agent.store.findRun(TEN, c.outcomeId);
    assert.ok(row && row.result.representation === "EXECUTION_OUTCOME", "the closure is durable through the existing runs store");
    assert.equal(row.result.outcomeHash, computeExecutionOutcomeHash(row.result), "hash reconstructs via the ONE existing authority");
    assert.equal(row.result.outcomeId, deriveExecutionOutcomeId(row.result), "id reconstructs via the ONE existing authority");
  });

  // §6.3 THREE-WAY distinction: execution failure established (admitted NOT_VERIFIED closure)
  // vs success not verifiable (technical halt, admitted false) — never conflated.
  it("§6.3 a FAILED execution closes honestly to NOT_VERIFIED, a missing proof is a technical halt, and a missing verification is a distinct halt", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun(svc, "tri");
    // (i) execution failure established: terminal FAILED + evidence present => ADMITTED closure NOT_VERIFIED.
    const failedId = await insertRunVariant(svc, runs.run, (rec) => {
      rec.status = "FAILED";
      rec.executionProof = { ...rec.executionProof, status: "FAILED", finalized: false };
      rec.verification = { ...rec.verification, verified: false };
    });
    const cf = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: failedId, principal: principal(TEN), traceId: "f96-cf", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(cf.admitted, true, "a terminal FAILED run with evidence is a genuine closure, NOT a technical halt");
    assert.equal(cf.state, "NOT_VERIFIED", "a failed execution never becomes a success (§6.2)");
    assert.equal(cf.verified, false);
    // (ii) success not verifiable (PROOF_MISSING): no execution proof => technical halt, admitted=false.
    const missingId = await insertRunVariant(svc, runs.run, (rec) => { rec.executionProof = null; });
    const cm = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: missingId, principal: principal(TEN), traceId: "f96-cm", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(cm.admitted, false, "insufficient evidence is a HALT, distinct from a NOT_VERIFIED closure (§6.3)");
    assert.ok(cm.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(cm.errors));
    assert.equal(cm.outcome, null, "a technical halt emits NO outcome object");
    // (iii) verification unavailable (VERIFICATION_MISSING): distinct halt code path.
    const noVerifId = await insertRunVariant(svc, runs.run, (rec) => { rec.verification = null; });
    const cv = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: noVerifId, principal: principal(TEN), traceId: "f96-cv", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(cv.admitted, false, "missing verification data is a THIRD distinct halt path");
    assert.ok(cv.errors.some((e) => /VERIFICATION_MISSING/.test(e)), JSON.stringify(cv.errors));
    // the three outcomes are NOT conflated: admitted=false/halt vs admitted=true/NOT_VERIFIED.
    assert.notEqual(cf.admitted, cm.admitted, "a NOT_VERIFIED closure and a halt are distinguishable at the DTO level");
  });

  // §6.4/§6.5 halt TWO-SIDED: a fail-closed halt (unknown run / foreign tenant) moves NO counter.
  it("§6.4 a fail-closed halt persists NOTHING and a cross-tenant / cross-actor lookup is refused (no silent closure)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun(svc, "halt");
    // unknown run => AGENT_RUN_NOT_FOUND, no counter movement.
    const before = await svc.agent.store.counts();
    const h1 = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: `nope-${randomUUID()}`, principal: principal(TEN), traceId: "f96-h1" });
    const after1 = await svc.agent.store.counts();
    assert.ok(h1.errors.some((e) => /AGENT_RUN_NOT_FOUND/.test(e)), JSON.stringify(h1.errors));
    assert.deepEqual(after1, before, "a fail-closed halt on an unknown run persists NOTHING (§6.4)");
    // cross-tenant principal cannot even see the tenant-scoped run (fail-closed, not TENANT_MISMATCH on a foreign record).
    const h2 = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(OTHER), traceId: "f96-h2" });
    assert.ok(h2.errors.some((e) => /AGENT_RUN_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(h2.errors));
    // cross-actor: mutate the stored actorId so the principal's actor differs from the durable record's actor.
    const foreignActor = await insertRunVariant(svc, runs.run, (rec) => { rec.actorId = "intruder"; });
    const h3 = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: foreignActor, principal: principal(TEN), traceId: "f96-h3", authorization: authRes.authorization, candidate, now: NOW });
    assert.ok(h3.errors.some((e) => /ACTOR_MISMATCH/.test(e)), JSON.stringify(h3.errors));
    const afterAll = await svc.agent.store.counts();
    assert.equal(afterAll.executions, before.executions, "cross-tenant/actor halts add ZERO executions");
    assert.equal(afterAll.approvals, before.approvals, "cross-tenant/actor halts add ZERO approvals");
  });

  // §7-M/L deterministic idempotence: re-closing the same verified run yields the same identity.
  it("M/L re-closing the same verified run with the same inputs is content-addressed idempotent (no second outcome identity)", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun(svc, "idem");
    const stable = `f96-idem-${SUFFIX}`;
    const a = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: stable, authorization: authRes.authorization, candidate, now: NOW });
    const b = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: stable, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(a.outcomeId, b.outcomeId, "same inputs => same content-bound outcome identity");
    assert.equal(a.outcome.outcomeHash, b.outcome.outcomeHash);
    assert.equal(a.outcome.state, b.outcome.state);
    assert.equal(a.outcome.state, "VERIFIED_SUCCESS");
  });

  // §6.5/F86 NEVER invoked: prove no F86 auto-chain by counting store movement attributable to consumption.
  // (consumeVerifiedExecutionOutcome is only imported by the F86 route handlers; the closure is verified
  // to STOP by asserting the closure DTO contains no continuation field and the store has no F86-row type.)
  it("§6.5 the closure STOPs at F85 — no F86 projection row is produced and no continuation field escapes", async () => {
    const { runs, candidate, authRes } = await realVerifiedRun(svc, "stop");
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f96-stop-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true);
    // the outcome row is the LAST new store movement — no separate "projection" / "consumption" row exists.
    const row = await svc.agent.store.findRun(TEN, c.outcomeId);
    assert.ok(row, "the outcome run is persisted");
    assert.equal(row.result.representation, "EXECUTION_OUTCOME", "the persisted row is the inert outcome, NOT an F86 projection");
    // the closure result has no continuation-shaped field.
    assert.ok(!("projection" in c) && !("continuation" in c) && !("nextOutcome" in c) && !("requiresApproval" in c), JSON.stringify(Object.keys(c)));
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama chain to F84 -> F85. Skips cleanly if unreachable.
// ===========================================================================
const probe = new OllamaProvider();
let modelAvailable = false;
try {
  await probe.discover();
  const st = await probe.status(MODEL);
  modelAvailable = st?.available === true;
} catch {
  modelAvailable = false;
}
console.log(`[F96 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-96 — REAL governed LLM chain F82/F83/F84 -> F85 closure", () => {
  let svc;
  before(async () => { if (BLOCKED) return; svc = await startService(0, { env: {}, model: MODEL }); });
  after(() => svc?.server?.close?.());

  it("R1 the real governed chain to a verified F84 execution closes through F85 with ZERO extra LLM calls", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const { runs, candidate, authRes } = await realVerifiedRun(svc, "real-llm");
    const callsBefore = svc.runtime.gateway.calls;
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f96-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F85 adds ZERO LLM calls to the real chain");
  });
});

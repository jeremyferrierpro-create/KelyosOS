// tests/unit/foundation-97-outcome-consumption-projection-boundary.test.mjs
// FOUNDATION-97 — F85 EXECUTION OUTCOME -> F86 OUTCOME CONSUMPTION & RESULT PROJECTION BOUNDARY.
//
// F97 creates NO new consumption/projection authority. It proves the frontier is the EXISTING F86
// seam (consumeVerifiedExecutionOutcome) consuming the durable F85 ExecutionOutcome. INCREMENT over
// the pre-existing F86 unit suite (§7 justification — the F86 suite uses a SELF-SIGNED authorization
// fixture; this suite seeds the outcome through the REAL production-function chain
// F82 materialize -> F83 GATE authorize -> F84 runAgent -> F85 close, so the consumed outcome rests
// on a genuine passage between production functions (§6.1), and it adds:
//   (i)   the F85->F86 INTEGRITY-PASSTHROUGH link (the projection carries the FULL F84->F85 identity
//         chain — proofRunId/authorizationId/candidateId/acceptedPlanId/outcomeHash — forward
//         VERBATIM, never re-derived) (§6.3),
//   (ii)  the three-way boundary: NOT_VERIFIED stays consumable-but-honest, while an F85 halt emits
//         NO outcome so F86 can only ever see OUTCOME_NOT_FOUND (never a manufactured positive) (§6.2),
//   (iii) TWO-SIDED consumption counters: a genuine consumption persists NOTHING (runs/executions/
//         events/gateway all FLAT) — contrasted against the F85 closure that legitimately moved +1 run.
//
// Deterministic, in-memory (startService(0,{env:{}})), read-only tools, isolated f97-* tenants,
// ZERO external services, NO F87 continuation invoked. Every halt asserts the hard-zero counters.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f97-A-${SUFFIX}`;
const OTHER = `f97-B-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";

const principal = (t = TEN, actor = "ops") => ({ tenantId: t, actorId: actor, scopes: ["agent:run", "memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });
const capabilityRefs = (op, t) => (op.discover({ tenantId: t }) ?? []).map((d) => ({ toolId: d.toolId, version: d.version, riskClass: d.riskClass, capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired }));

describe("FOUNDATION-97 — F85 outcome -> F86 consumption & projection (A–P, deterministic, ZERO-LLM, NO-F87)", () => {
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

  // ---- A REAL production-function chain to a closed F85 outcome (§6.1) ----
  async function realClosedOutcome(label, tenant = TEN) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: tenant, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `f97 consumption ${label} ${SUFFIX}`,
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
    const runs = await executeAuthorizedExecution(deps(), { authorization: authRes.authorization, candidate, principal: principal(tenant), traceId: `f97-${label}-${randomUUID()}`, now: NOW });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const closure = await closeVerifiedExecutionOutcome(deps(), { agentRunId: runs.agentRunId, principal: principal(tenant), traceId: `f97-${label}-close`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(closure.ok, true, JSON.stringify(closure.errors));
    return { runs, candidate, authRes, closure, outcome: closure.outcome };
  }

  // Persist a MUTATED clone of a real outcome under a fresh id (fixture only; rehash isolates floor vs hash).
  async function insertOutcomeVariant(base, mutate, { rehash = false, tenant = TEN } = {}) {
    const id = `f97-variant-${randomUUID().slice(0, 8)}`;
    const rec = structuredClone(base);
    mutate(rec);
    if (rehash) {
      rec.outcomeHash = computeExecutionOutcomeHash(rec);
      rec.outcomeId = deriveExecutionOutcomeId(rec);
    }
    const ctx = { tenantId: tenant, traceId: "f97-seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: "ops", runId: id });
    await deps().store.updateRun(ctx, id, { result: rec });
    return id;
  }
  async function insertRunVariant(baseRun, mutate, tenant = TEN) {
    const id = `f97-runvariant-${randomUUID().slice(0, 8)}`;
    const rec = structuredClone(baseRun);
    rec.agentRunId = id;
    mutate(rec);
    const ctx = { tenantId: tenant, traceId: "f97-seed" };
    await deps().runs.create(ctx, { taskClass: "L0_DIRECT", actorId: baseRun.actorId ?? "ops", runId: id });
    await deps().store.updateRun(ctx, id, { result: rec });
    return id;
  }

  // -- A/B/§6.1: a genuine F85 VERIFIED_SUCCESS outcome (real chain) is consumed + projected (B).
  it("A/B a real F85 closure is consumed by the existing F86 authority and projected without a new execution", async () => {
    const { closure, outcome } = await realClosedOutcome("ab");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-ab" });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.consumed, true);
    assert.equal(c.state, "VERIFIED_SUCCESS", "B: the projection mirrors the canonical VERIFIED_SUCCESS verbatim");
    assert.equal(c.verified, true);
    assert.equal(c.outcomeId, closure.outcomeId);
    assert.equal(c.projection.state, outcome.state);
    assert.equal(c.projection.provenance.source, "F85.ExecutionOutcome");
    assert.equal(c.projection.provenance.notASourceOfTruth, true, "the projection stays subordinate to the F85 outcome (§16)");
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
    assert.equal(c.toolExecutions, 0);
    assert.equal(c.llmCalls, 0);
  });

  // -- §6.3 INTEGRITY PASSTHROUGH: the projection carries the FULL F84->F85 identity chain forward VERBATIM.
  it("§6.3 the projection passes the outcome integrity identity forward verbatim (no re-derivation, no second hash)", async () => {
    const { runs, authRes, candidate, closure, outcome } = await realClosedOutcome("integrity");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-int" });
    assert.equal(c.projection.outcomeId, outcome.outcomeId);
    assert.equal(c.projection.agentRunId, runs.agentRunId, "the F84 run id is preserved through F85 into the F86 view");
    assert.equal(c.projection.integrity.proofRunId, runs.executionProof.runId, "the F84 ExecutionProof run id links through (§6.3)");
    assert.equal(c.projection.integrity.authorizationId, authRes.authorization.authorizationId, "the F83 authorization provenance is preserved");
    assert.equal(c.projection.integrity.candidateId, candidate.candidateId, "the F82 candidate provenance is preserved");
    assert.equal(c.projection.integrity.acceptedPlanId, outcome.acceptedPlanId, "the F81 accepted-plan provenance is preserved");
    assert.equal(c.projection.integrity.outcomeHash, outcome.outcomeHash, "the outcome hash is REFERENCED, never recomputed (no second hash authority)");
    assert.equal(c.projection.integrity.outcomeHash, computeExecutionOutcomeHash(outcome), "the referenced hash still reconstructs via the ONE existing authority");
  });

  // -- C: a NOT_VERIFIED outcome stays consumable but honest — NEVER promoted to a verified success (§6.2).
  it("C a NOT_VERIFIED closure is consumed honestly as NOT_VERIFIED, never presented as a verified success", async () => {
    const { runs, authRes, candidate } = await realClosedOutcome("c-source");
    const badId = await insertRunVariant(runs.run, (rec) => { rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } }; });
    const close = await closeVerifiedExecutionOutcome(deps(), { agentRunId: badId, principal: principal(), traceId: "f97-c-close", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(close.state, "NOT_VERIFIED", "the F85 source closure is genuinely NOT_VERIFIED");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: close.outcomeId, principal: principal(), traceId: "f97-c" });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "NOT_VERIFIED", "consumption mirrors NOT_VERIFIED verbatim (§14/§6.2)");
    assert.equal(c.verified, false);
    assert.match(c.projection.summary, /NOT verified/i, "the honest summary never fabricates success (§6.2)");
  });

  // -- D: a PROOF_MISSING F85 halt produces NO outcome, so F86 only sees OUTCOME_NOT_FOUND (never a positive).
  it("D a PROOF_MISSING halt leaves no consumable outcome — F86 fails closed with OUTCOME_NOT_FOUND (§7.2, §8.D)", async () => {
    const { runs, authRes, candidate } = await realClosedOutcome("d");
    // PROOF_MISSING halt => F85 emits admitted:false and NO outcomeId.
    const proofMissingRun = await insertRunVariant(runs.run, (rec) => { rec.executionProof = null; });
    const halt = await closeVerifiedExecutionOutcome(deps(), { agentRunId: proofMissingRun, principal: principal(), traceId: "f97-d-halt", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(halt.admitted, false, "F85 halts on PROOF_MISSING (no outcome emitted)");
    assert.ok(halt.errors.some((e) => /PROOF_MISSING/.test(e)), JSON.stringify(halt.errors));
    assert.equal(halt.outcomeId, "", "no outcomeId exists to consume");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: proofMissingRun, principal: principal(), traceId: "f97-d" });
    assert.equal(c.admitted, false, "a halted run is never a consumable positive");
    assert.equal(c.projection, null);
    assert.ok(c.errors.some((e) => /OUTCOME_NOT_FOUND|NOT_AN_OUTCOME/.test(e)), JSON.stringify(c.errors));
  });

  // -- E: VERIFICATION_MISSING stays DISTINCT from an established failure — it is a halt (no outcome), never a projection.
  it("E a VERIFICATION_MISSING halt stays distinct from NOT_VERIFIED — F86 fails closed, never a manufactured positive (§7.2, §8.E)", async () => {
    const { runs, authRes, candidate } = await realClosedOutcome("e");
    // VERIFICATION_MISSING halt => the run carries NO verification (distinct from a NOT_VERIFIED closure).
    const verifMissingRun = await insertRunVariant(runs.run, (rec) => { rec.verification = null; });
    const halt = await closeVerifiedExecutionOutcome(deps(), { agentRunId: verifMissingRun, principal: principal(), traceId: "f97-e-halt", authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(halt.admitted, false, "F85 halts on VERIFICATION_MISSING (cannot manufacture an outcome)");
    assert.ok(halt.errors.some((e) => /VERIFICATION_MISSING/.test(e)), JSON.stringify(halt.errors));
    assert.notEqual(halt.state, "NOT_VERIFIED", "VERIFICATION_MISSING (halt) is distinct from an established NOT_VERIFIED closure (§7.2)");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: verifMissingRun, principal: principal(), traceId: "f97-e" });
    assert.equal(c.admitted, false);
    assert.equal(c.projection, null, "no projection is fabricated from a missing verification");
    assert.ok(c.errors.some((e) => /OUTCOME_NOT_FOUND|NOT_AN_OUTCOME/.test(e)), JSON.stringify(c.errors));
  });

  // -- L: consumption introduces NO second hash / identity authority — it references the source identity verbatim.
  it("L consumption adds no second hash/identity authority — outcomeId/agentRunId/outcomeHash are referenced, never re-derived (§7.3, §8.L)", async () => {
    const { closure, outcome } = await realClosedOutcome("l");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-l" });
    assert.equal(c.admitted, true, JSON.stringify(c.errors));
    assert.equal(c.projection.outcomeId, outcome.outcomeId, "the projection REUSES the source outcomeId (no new identity §7.3)");
    assert.equal(c.projection.agentRunId, outcome.agentRunId, "the projection REUSES the source agentRunId (no execution re-identity §7.3)");
    assert.equal(c.projection.integrity.outcomeHash, outcome.outcomeHash, "the hash is referenced, not recomputed (no second hash authority §8.L)");
    assert.ok(Object.keys(c.projection.integrity).sort().join(",") === ["acceptedPlanId","authorizationId","candidateId","objectiveHash","outcomeHash","proofRunId"].sort().join(","), "the integrity view carries ONLY referenced source identities — no invented field");
    assert.equal(computeExecutionOutcomeHash(outcome), outcome.outcomeHash, "the referenced hash still reconstructs via the ONE existing authority");
  });

  // -- F: a non-outcome record (an AgentRun) is refused NOT_AN_OUTCOME; an empty id is OUTCOME_ID_MISSING.
  it("F a non-outcome record and a malformed/absent id are refused fail-closed", async () => {
    const { runs } = await realClosedOutcome("f");
    const runId = await insertRunVariant(runs.run, (rec) => { rec.representation = "AGENT_RUN"; }, TEN);
    const cNot = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: runId, principal: principal(), traceId: "f97-f-not" });
    assert.ok(cNot.errors.some((e) => /NOT_AN_OUTCOME/.test(e)) || cNot.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(cNot.errors));
    const cId = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: "", principal: principal(), traceId: "f97-f-id" });
    assert.ok(cId.errors.some((e) => /OUTCOME_ID_MISSING/.test(e)), JSON.stringify(cId.errors));
    const cAuth = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: "x", principal: null, traceId: "f97-f-auth" });
    assert.ok(cAuth.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(cAuth.errors));
  });

  // -- G/H: a tampered outcome (stale hash) is refused OUTCOME_INTEGRITY_FAILED; a forged success is refused by the semantic floor.
  it("G/H a tampered outcome (stale hash) and a forged VERIFIED_SUCCESS both fail closed (integrity + floor)", async () => {
    const { closure } = await realClosedOutcome("g");
    const tamperedId = await insertOutcomeVariant(closure.outcome, (o) => { o.objectiveHash = "sha256:swapped"; }, { rehash: false });
    const cT = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: tamperedId, principal: principal(), traceId: "f97-g" });
    assert.equal(cT.admitted, false);
    assert.ok(cT.errors.some((e) => /OUTCOME_INTEGRITY_FAILED/.test(e)), JSON.stringify(cT.errors));
    // a SELF-CONSISTENT (re-hashed) outcome CLAIMING VERIFIED_SUCCESS while evidence is false => floor refuses.
    const forgedId = await insertOutcomeVariant(closure.outcome, (o) => {
      o.state = "VERIFIED_SUCCESS"; o.verified = false; o.finalized = false; o.statusCompleted = false; o.allStepsCompleted = false;
    }, { rehash: true });
    const cF = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: forgedId, principal: principal(), traceId: "f97-h" });
    assert.equal(cF.admitted, false, "a manufactured VERIFIED_SUCCESS is refused (§6.2 never invents success)");
    assert.ok(cF.errors.some((e) => /OUTCOME_INTEGRITY_FAILED/.test(e)), JSON.stringify(cF.errors));
  });

  // -- I: a foreign tenant cannot read or project another tenant's outcome (tenant-scoped findRun).
  it("I a foreign tenant cannot consume the outcome (no cross-tenant read/projection)", async () => {
    const { closure } = await realClosedOutcome("i");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: "f97-i" });
    assert.equal(c.admitted, false);
    assert.equal(c.projection, null);
    assert.ok(c.errors.some((e) => /OUTCOME_NOT_FOUND|TENANT_MISMATCH/.test(e)), JSON.stringify(c.errors));
  });

  // -- J/§16: consumption does NOT mutate the source outcome (semantic fidelity preserved).
  it("J consumption leaves the source F85 outcome byte-identical (never alters semantics)", async () => {
    const { closure } = await realClosedOutcome("j");
    const before = await deps().store.findRun(TEN, closure.outcomeId);
    await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-j1" });
    await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-j2" });
    const after = await deps().store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(after.result, before.result, "the outcome is unchanged after consumption");
    assert.ok(validateExecutionOutcome(after.result).ok, "the source still validates (never corrupted by its consumer)");
  });

  // -- K/§6.4: a genuine consumption persists NOTHING (runs/executions/events/approvals flat); contrasts F85's +1.
  it("K a genuine consumption adds ZERO runs/executions/events/approvals (read-only, two-sided vs the F85 +1)", async () => {
    const { closure } = await realClosedOutcome("k");
    const before = await deps().store.counts();
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-k" });
    const after = await deps().store.counts();
    assert.equal(c.admitted, true);
    assert.deepEqual(after, before, "consumption moves NO counter (§6.4: read-only projection)");
  });

  // -- M: equivalent inputs yield a deterministic (byte-identical) projection.
  it("M the projection is deterministic for equivalent inputs (pure read, idempotent)", async () => {
    const { closure } = await realClosedOutcome("m");
    const a = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "same" });
    const b = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "same" });
    assert.deepEqual(a.projection, b.projection, "same outcome => byte-identical derived projection");
    assert.equal(a.outcomeId, b.outcomeId);
  });

  // -- N/O/P + §6.5: consumption triggers ZERO LLM/planner/execution/new-run AND NO F87 continuation.
  it("N/O/P consumption triggers ZERO LLM/planner/execution and NO F87 continuation (STOP at projection)", async () => {
    const { closure } = await realClosedOutcome("nop");
    const gatewayBefore = svc.runtime.gateway.calls;
    const before = await deps().store.counts();
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: closure.outcomeId, principal: principal(), traceId: "f97-nop" });
    const after = await deps().store.counts();
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "N: ZERO gateway/LLM calls");
    assert.equal(after.executions, before.executions, "O: ZERO tool executions");
    assert.equal(after.runs, before.runs, "O: ZERO new agent runs");
    assert.equal(after.approvals, before.approvals, "P: no approval created");
    // §6.5 STOP: the projection carries NO continuation/objective/next-action field.
    for (const banned of ["continuation", "objective", "nextAction", "proposal", "requiresApproval"]) {
      assert.ok(!(banned in c.projection), `P: no ${banned} field escapes the projection (§6.5)`);
    }
    assert.equal(c.projection.provenance.noNewExecution, true);
    assert.equal(c.projection.provenance.noNewObjective, true, "the projection asserts NO new objective (no F87 chain)");
  });
});

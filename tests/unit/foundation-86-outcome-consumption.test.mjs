// tests/unit/foundation-86-outcome-consumption.test.mjs
// FOUNDATION-86 — OUTCOME CONSUMPTION & RESULT PROJECTION BOUNDARY (deterministic, in-memory, ZERO-LLM).
// Proves the §22 test matrix (valid / invalid / safety / determinism) plus §19 idempotence against the
// EXISTING governed runtime. F86 CONSUMES a real, ALREADY-CLOSED F85 ExecutionOutcome (which itself
// consumed a real F84 execution). Every path asserts execution / AgentRun / tool / LLM counters === 0
// and that NO new durable row is written (consumption is READ-only). Fail-closed halts prove §13/§17/§18
// (tenant isolation + tampering) and §14 (NEVER upgrades NOT_VERIFIED to a manufactured success).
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
  EXECUTION_OUTCOME_VERSION,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f86-A-${SUFFIX}`;
const OTHER = `f86-B-${SUFFIX}`;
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
    objective: over.objective ?? `outcome consumption ${SUFFIX}`,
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

describe("FOUNDATION-86 — Outcome Consumption & Result Projection (deterministic, in-memory, ZERO-LLM)", () => {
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
  const ctx = (tenant = TEN) => ({ tenantId: tenant, traceId: "f86-seed", actorId: "ops" });

  // Seed a REAL, ALREADY-VERIFIED F84 execution (AUTHORIZED => one execution => proof + verification).
  async function seedVerifiedRun(tenant = TEN) {
    const cand = mkCandidate(tenant, [mkStep("clock.now", TOOL_CAPS["clock.now"]), mkStep("system.health", TOOL_CAPS["system.health"])]);
    const auth = mkAuthorization(tenant, cand, "AUTHORIZED");
    const r = await executeAuthorizedExecution(deps(), { authorization: auth, candidate: cand, principal: mkPrincipal({ tenantId: tenant }), traceId: `seed-${randomUUID()}` });
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.verification.verified, true);
    return { r, auth, cand };
  }

  // Close a real verified run through F85 => a durable, valid ExecutionOutcome (the F86 source of truth).
  async function seedClosedOutcome(tenant = TEN) {
    const s = await seedVerifiedRun(tenant);
    const c = await closeVerifiedExecutionOutcome(deps(), { agentRunId: s.r.agentRunId, principal: mkPrincipal({ tenantId: tenant }), traceId: `close-${randomUUID()}`, authorization: s.auth, candidate: s.cand, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    return { ...s, closure: c, outcomeId: c.outcomeId, outcome: c.outcome };
  }

  // Persist an ARBITRARY result object under a fresh run id (fixtures only; no second authority).
  async function insertRecord(resultObj, tenant = TEN, id = `rec-${randomUUID().slice(0, 8)}`) {
    await deps().runs.create(ctx(tenant), { taskClass: "L0_DIRECT", actorId: "ops", runId: id });
    await deps().store.updateRun(ctx(tenant), id, { result: resultObj });
    return id;
  }

  // Persist a MUTATED clone of a real outcome under a fresh id, RE-HASHED unless `keepHash` (tamper).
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

  // -- §22 VALID: a genuine VERIFIED_SUCCESS outcome is consumed + projected honestly.
  it("F86-valid VERIFIED_SUCCESS outcome is consumed and projected (zero execution, zero new rows)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const before = await runCount();
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-valid" });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.admitted, true);
    assert.equal(c.consumed, true);
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.equal(c.verified, true);
    assert.equal(c.outcomeId, outcomeId);
    assert.ok(c.projection, "a projection is produced");
    assert.equal(c.projection.outcomeId, outcomeId);
    assert.equal(c.projection.state, "VERIFIED_SUCCESS");
    assert.equal(c.projection.provenance.notASourceOfTruth, true);
    assert.equal(c.projection.provenance.derived, true);
    assert.equal(c.projection.provenance.source, "F85.ExecutionOutcome");
    // §9/§8 invariants observable.
    assert.equal(c.executionCalls, 0);
    assert.equal(c.newAgentRuns, 0);
    assert.equal(c.toolExecutions, 0);
    assert.equal(c.llmCalls, 0);
    // §20 consumption is READ-only: NO new durable row is written.
    assert.equal(await runCount(), before, "F86 persists nothing (no new run row)");
  });

  // -- §22 VALID: a NOT_VERIFIED outcome is consumed honestly as NOT_VERIFIED (never upgraded §14).
  it("F86-valid NOT_VERIFIED outcome is accepted as NOT_VERIFIED (never promoted to success §14)", async () => {
    const s = await seedVerifiedRun();
    // un-verify the run so F85 closes it to a genuinely NOT_VERIFIED outcome (§11 fail-closed).
    const badId = await (async () => {
      const rec = structuredClone(s.r.run);
      rec.agentRunId = `run-nv-${randomUUID().slice(0, 8)}`;
      rec.verification = { ...rec.verification, verified: false, checks: { ...rec.verification.checks, allStepsCompleted: false } };
      return insertRecord(rec, TEN, rec.agentRunId);
    })();
    const close = await closeVerifiedExecutionOutcome(deps(), { agentRunId: badId, principal: mkPrincipal(), traceId: "t-nv-close", authorization: s.auth, candidate: s.cand, now: NOW });
    assert.equal(close.state, "NOT_VERIFIED", "the source closure is genuinely unverified");
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: close.outcomeId, principal: mkPrincipal(), traceId: "t-nv" });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "NOT_VERIFIED", "consumption mirrors the NOT_VERIFIED state verbatim (§14)");
    assert.equal(c.verified, false);
    assert.match(c.projection.summary, /NOT verified/i, "the honest summary never claims success (§14)");
  });

  // -- §17 TENANT: a foreign-tenant principal is REFUSED (tenant-scoped read => not found).
  it("F86-tenant a foreign-tenant principal cannot consume the outcome (fail-closed)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal({ tenantId: OTHER }), traceId: "t-foreign" });
    assert.equal(c.admitted, false);
    assert.equal(c.projection, null);
    assert.ok(c.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(c.errors));
  });

  // -- §18 TAMPER: mutating a stored outcome field without re-hashing => integrity fail-closed.
  it("F86-tamper a tampered outcome (content changed, hash stale) is refused (OUTCOME_INTEGRITY_FAILED)", async () => {
    const { outcome } = await seedClosedOutcome();
    const tamperedId = await insertOutcomeVariant(outcome, (o) => { o.objectiveHash = "sha256:swapped-objective"; }, { rehash: false });
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: tamperedId, principal: mkPrincipal(), traceId: "t-tamper" });
    assert.equal(c.admitted, false);
    assert.equal(c.projection, null);
    assert.ok(c.errors.some((e) => /OUTCOME_INTEGRITY_FAILED/.test(e)), JSON.stringify(c.errors));
  });

  // -- §18/§14 TAMPER: upgrading NOT_VERIFIED => VERIFIED_SUCCESS without genuine evidence fails closed.
  it("F86-floor forging VERIFIED_SUCCESS on unverified evidence is refused (semantic floor + hash)", async () => {
    const { outcome } = await seedClosedOutcome();
    // a SELF-CONSISTENT (re-hashed) outcome that CLAIMS VERIFIED_SUCCESS while its evidence is false.
    // rehash isolates the §14 semantic floor from the §13 hash-reconstruction check.
    const forgedId = await insertOutcomeVariant(outcome, (o) => {
      o.state = "VERIFIED_SUCCESS";
      o.verified = false;
      o.finalized = false;
      o.statusCompleted = false;
      o.allStepsCompleted = false;
    }, { rehash: true });
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: forgedId, principal: mkPrincipal(), traceId: "t-floor" });
    assert.equal(c.admitted, false);
    assert.equal(c.projection, null);
    assert.ok(c.errors.some((e) => /OUTCOME_INTEGRITY_FAILED/.test(e)), JSON.stringify(c.errors));
  });

  // -- §18 MISSING: an unknown outcome id is refused (OUTCOME_NOT_FOUND).
  it("F86-missing an unknown outcome id is refused (OUTCOME_NOT_FOUND)", async () => {
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: `nope-${randomUUID()}`, principal: mkPrincipal(), traceId: "t-missing" });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(c.errors));
  });

  // -- §18 NOT-AN-OUTCOME: a record that is not a durable EXECUTION_OUTCOME is refused.
  it("F86-notoutcome a non-outcome record is refused (NOT_AN_OUTCOME)", async () => {
    const { r } = await seedVerifiedRun();
    const id = await insertRecord(structuredClone(r.run), TEN); // an AgentRun, not an outcome
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: id, principal: mkPrincipal(), traceId: "t-notout" });
    assert.equal(c.admitted, false);
    assert.ok(c.errors.some((e) => /NOT_AN_OUTCOME/.test(e)), JSON.stringify(c.errors));
  });

  // -- §17/AUTH: a missing principal fails closed before the read (AUTH_REQUIRED).
  it("F86-auth a missing principal fails closed (AUTH_REQUIRED) and a missing id fails closed (OUTCOME_ID_MISSING)", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const noP = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: null, traceId: "t-nop" });
    assert.ok(noP.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(noP.errors));
    const noId = await consumeVerifiedExecutionOutcome(deps(), { outcomeId: "", principal: mkPrincipal(), traceId: "t-noid" });
    assert.ok(noId.errors.some((e) => /OUTCOME_ID_MISSING/.test(e)), JSON.stringify(noId.errors));
  });

  // -- §19/§22 DETERMINISM + IDEMPOTENCE: consuming the same outcome twice yields an identical projection.
  it("F86-determinism the same outcome consumed twice yields an identical projection and writes nothing", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const before = await runCount();
    const a = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-det" });
    const b = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-det" });
    assert.equal(a.ok, true, JSON.stringify(a.errors));
    assert.deepEqual(a.projection, b.projection, "same input => same derived projection (pure read)");
    assert.equal(a.outcomeId, b.outcomeId);
    assert.equal(await runCount(), before, "double consumption writes nothing (idempotent read)");
  });

  // -- §16 SOURCE OF TRUTH: the projection mirrors the outcome, reuses its hash, adds NO new truth.
  it("F86-source-of-truth the projection mirrors the outcome verbatim and reuses the existing hash (no 2nd truth)", async () => {
    const { outcomeId, outcome } = await seedClosedOutcome();
    const c = await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "t-sot" });
    assert.equal(c.projection.integrity.outcomeHash, outcome.outcomeHash, "the projection reuses the EXISTING outcome hash (never re-hashes)");
    assert.equal(c.projection.integrity.proofRunId, outcome.proofRunId);
    assert.equal(c.projection.agentRunId, outcome.agentRunId);
    assert.equal(c.projection.state, outcome.state);
    assert.equal(c.projection.verified, outcome.verified);
    // the underlying outcome still reconstructs from its canonical content (single source of truth).
    assert.ok(validateExecutionOutcome(outcome).ok);
    assert.equal(outcome.outcomeHash, computeExecutionOutcomeHash(outcome));
    assert.equal(outcome.version, EXECUTION_OUTCOME_VERSION);
  });

  // -- §9/§8/§12 SAFETY aggregate: NO path ever opens an execution door / run / tool / LLM.
  it("§9/§8/§12 aggregate: every F86 path (valid + halted) reports zero execution / run / tool / LLM counters", async () => {
    const { outcomeId } = await seedClosedOutcome();
    const cases = [
      await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal(), traceId: "agg-ok" }),
      await consumeVerifiedExecutionOutcome(deps(), { outcomeId: "", principal: mkPrincipal(), traceId: "agg-noid" }),
      await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: null, traceId: "agg-nop" }),
      await consumeVerifiedExecutionOutcome(deps(), { outcomeId: `nope-${randomUUID()}`, principal: mkPrincipal(), traceId: "agg-missing" }),
      await consumeVerifiedExecutionOutcome(deps(), { outcomeId, principal: mkPrincipal({ tenantId: OTHER }), traceId: "agg-foreign" }),
    ];
    for (const c of cases) {
      assert.equal(c.executionCalls, 0, JSON.stringify(c.errors));
      assert.equal(c.newAgentRuns, 0, JSON.stringify(c.errors));
      assert.equal(c.toolExecutions, 0, JSON.stringify(c.errors));
      assert.equal(c.llmCalls, 0, JSON.stringify(c.errors));
    }
  });
});

// tests/database/foundation-86-durable-outcome-consumption.test.mjs
// FOUNDATION-86 — DURABLE OUTCOME CONSUMPTION over REAL POSTGRESQL (§20/§23).
// Proves the required pattern for a READ-only consumption boundary: a real F84 execution -> F85
// outcome -> F86 consume -> terminate/restart -> RELOAD the durable outcome from SQL ONLY -> consume
// it in a FRESH process -> the SAME derived projection (deterministic reconstruction) AND ZERO new
// run rows / ZERO tool executions (F86 consumes, never persists, never executes).
//
// HONESTY GATE (§28): probe DATABASE_URL; if no reachable server is configured, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never an in-memory Map presented as
// durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import {
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f86dur-A-${SUFFIX}`;
const SCOPES = ["agent:run", "billing.void"];
const principal = () => ({ tenantId: TEN, actorId: "actor", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 });
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const STAMP = "2026-10-08T00:00:00.000Z"; // fixed caller stamp so the reconstruction is deterministic

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable consumption-reconstruction proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  F86-DURABLE-CONSUMPTION: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: `f86-${SUFFIX}`, users: [] } });
const closeService = (svc) => new Promise((r) => svc.server.close(() => r()));

function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}

// a real F82 candidate over read-only READY steps -> real F83 gate -> AUTHORIZED.
function authorizedFixture(svc, label) {
  const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
  const capsFor = (id) => descriptors.find((d) => d.toolId === id)?.capabilities ?? [];
  const steps = [
    { stepId: "s_clock", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "clock.now", requiredCapabilities: capsFor("clock.now"), inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" },
    { stepId: "s_health", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "system.health", requiredCapabilities: capsFor("system.health"), inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" },
  ];
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
    contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `durable consumption ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "durable" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "actor", policy: POLICY });
  assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
  assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
  return { candidate: mat.candidate, authorization: authRes.authorization };
}

// run the real chain F84 -> F85 and return the durable outcome id (already verified success).
async function chainToOutcome(svc, label, traceSuffix) {
  const { candidate, authorization } = authorizedFixture(svc, label);
  const runs = await executeAuthorizedExecution(svc.agent, { authorization, candidate, principal: principal(), traceId: `f86d-${label}-${randomUUID()}` });
  assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
  assert.equal(runs.verification.verified, true);
  const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: `f86d-${label}-close-${traceSuffix}`, authorization, candidate, now: STAMP });
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  assert.equal(c.state, "VERIFIED_SUCCESS");
  return { c, runs, candidate, authorization };
}

describe("FOUNDATION-86 — durable outcome consumption + fresh-process reconstruction over real PostgreSQL", () => {
  live("D1 — F85 outcome -> F86 consume -> RESTART -> the SAME projection reconstructed from SQL ONLY, ZERO deltas", async () => {
    const svc1 = await openService(plane);
    let outcomeId, outcomeHash, projection1;
    try {
      const { c } = await chainToOutcome(svc1, "D1", SUFFIX);
      outcomeId = c.outcomeId;
      outcomeHash = c.outcome.outcomeHash;

      // consume in the FIRST process.
      const f1 = await consumeVerifiedExecutionOutcome(svc1.agent, { outcomeId, principal: principal(), traceId: `f86d-d1-consume-${randomUUID()}` });
      assert.equal(f1.ok, true, JSON.stringify(f1.errors));
      assert.equal(f1.state, "VERIFIED_SUCCESS");
      projection1 = f1.projection;
      // the outcome is physically durable in the SAME runs table (vertical-as-run; no new table).
      const row = await plane.pool.query("SELECT result->>'representation' AS rep FROM runs WHERE run_id = $1 AND tenant_id = $2", [outcomeId, TEN]);
      assert.equal(row.rowCount, 1, "the F85 outcome is physically durable in the runs table");
      assert.equal(row.rows[0].rep, "EXECUTION_OUTCOME");
    } finally {
      await closeService(svc1);
      await plane.shutdown(); // no heap state may leak into the restart
    }

    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      // reload the durable outcome through the EXISTING tenant-gated store read (no new route/authority).
      const reloaded = await svc2.agent.store.findRun(TEN, outcomeId);
      assert.ok(reloaded, "the outcome reloads from durable SQL in a fresh process");
      assert.ok(validateExecutionOutcome(reloaded.result).ok);
      assert.equal(reloaded.result.outcomeHash, computeExecutionOutcomeHash(reloaded.result), "outcomeHash reconstructs from canonical content");
      assert.equal(reloaded.result.outcomeId, deriveExecutionOutcomeId(reloaded.result), "outcomeId reconstructs from canonical content");

      // consume the reloaded outcome in the FRESH process.
      const before = await svc2.agent.store.counts();
      const callsBefore = svc2.runtime.gateway.calls;
      const f2 = await consumeVerifiedExecutionOutcome(svc2.agent, { outcomeId, principal: principal(), traceId: `f86d-d1-consume2-${randomUUID()}` });
      assert.equal(f2.ok, true, JSON.stringify(f2.errors));
      assert.equal(f2.outcomeId, outcomeId, "the consumed outcome identity survives restart");
      assert.equal(f2.projection.integrity.outcomeHash, outcomeHash, "the derived projection reuses the durable outcome hash");
      // DETERMINISTIC reconstruction: the fresh-process projection equals the pre-restart projection
      // byte-for-byte (the projection carries no clock/traceId — it is derived ONLY from the outcome).
      assert.deepEqual(f2.projection, projection1, "fresh-process consumption reconstructs the identical derived projection");

      // §9/§20 — F86 consumes with ZERO movement of the durable ledger.
      const after = await svc2.agent.store.counts();
      assert.equal(after.runs, before.runs, "F86 persists NOTHING (no new run row) in a fresh process");
      assert.equal(after.executions, before.executions, "F86 executes NOTHING (tool_execution_count unchanged)");
      assert.equal(svc2.runtime.gateway.calls, callsBefore, "F86 makes ZERO LLM/gateway calls");
      assert.equal(f2.executionCalls, 0);
      assert.equal(f2.newAgentRuns, 0);
      assert.equal(f2.toolExecutions, 0);
      assert.equal(f2.llmCalls, 0);
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — a foreign-tenant principal is REFUSED against the real durable store, with ZERO deltas (§17)", async () => {
    const svc = await openService(plane);
    try {
      const { c } = await chainToOutcome(svc, "D2", randomUUID().slice(0, 8));
      const before = await svc.agent.store.counts();
      const foreign = { tenantId: `f86dur-B-${SUFFIX}`, actorId: "intruder", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 };
      const f = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: foreign, traceId: `f86d-d2-foreign-${randomUUID()}` });
      assert.equal(f.admitted, false, "a foreign tenant never consumes another tenant's durable outcome (§17)");
      assert.ok(f.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(f.errors));
      const after = await svc.agent.store.counts();
      assert.equal(after.runs, before.runs, "the refusal writes nothing");
      assert.equal(after.executions, before.executions, "the refusal executes nothing");
    } finally {
      await closeService(svc);
    }
  });
});

after(async () => {
  if (plane?.shutdown) {
    try { await plane.shutdown(); } catch { /* already closed */ }
  }
});

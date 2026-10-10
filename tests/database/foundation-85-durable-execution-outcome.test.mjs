// tests/database/foundation-85-durable-execution-outcome.test.mjs
// FOUNDATION-85 — DURABLE EXECUTION OUTCOME over REAL POSTGRESQL (§12/§17-K).
// Proves the required pattern: one real authorized execution (F84) -> existing verification ->
// F85 outcome -> persist through the EXISTING durable authority -> terminate/restart -> reload ->
// RECONSTRUCT the identical outcome -> deterministic equivalence. The outcome is a vertical-as-run
// record through the single DataStorePort — NO new table, NO migration, NO heap state.
//
// HONESTY GATE: probe DATABASE_URL; if no reachable server is configured, record BLOCKED and SKIP
// every check — never pg-mem, never a simulated restart, never an in-memory Map presented as
// durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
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
const TEN = `f85dur-A-${SUFFIX}`;
const SCOPES = ["agent:run", "billing.void"];
const principal = () => ({ tenantId: TEN, actorId: "actor", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 });
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const STAMP = "2026-10-08T00:00:00.000Z"; // fixed caller stamp so the reconstruction is deterministic
const CLOSE_TRACE = `f85d-d1-close-${SUFFIX}`; // stable trace so the re-close reconstructs the identical outcome

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable outcome-reconstruction proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  F85-DURABLE-OUTCOME: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: `f85-${SUFFIX}`, users: [] } });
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
    objective: `durable outcome ${label} ${SUFFIX}`,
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

describe("FOUNDATION-85 — durable execution outcome + fresh-process reconstruction over real PostgreSQL", () => {
  live("D1 — F84 verified exec -> F85 outcome -> RESTART -> the identical durable outcome reconstructed from SQL ONLY", async () => {
    const svc1 = await openService(plane);
    let outcomeId, outcomeHash, agentRunId, snapshot;
    try {
      const { candidate, authorization } = authorizedFixture(svc1, "D1");
      const callsBefore = svc1.runtime.gateway.calls;
      const runs = await executeAuthorizedExecution(svc1.agent, { authorization, candidate, principal: principal(), traceId: `f85d-d1-${randomUUID()}` });
      assert.equal(runs.executionCalls, 1);
      assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
      assert.equal(runs.verification.verified, true);

      const c = await closeVerifiedExecutionOutcome(svc1.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: CLOSE_TRACE, authorization, candidate, now: STAMP });
      assert.equal(c.ok, true, JSON.stringify(c.errors));
      assert.equal(c.state, "VERIFIED_SUCCESS");
      assert.equal(c.executionCalls, 0, "F85 opened no execution door");
      assert.equal(c.newAgentRuns, 0, "F85 created no 2nd AgentRun");
      assert.equal(svc1.runtime.gateway.calls, callsBefore, "D1: the F84+F85 chain is ZERO-LLM");
      outcomeId = c.outcomeId;
      outcomeHash = c.outcome.outcomeHash;
      agentRunId = runs.agentRunId;
      snapshot = c.outcome;
      // the outcome is durable in the SAME runs table (vertical-as-run; no new table).
      const row = await plane.pool.query("SELECT tenant_id, result->>'representation' AS rep FROM runs WHERE run_id = $1 AND tenant_id = $2", [outcomeId, TEN]);
      assert.equal(row.rowCount, 1, "the F85 outcome is physically durable in the runs table");
      assert.equal(row.rows[0].rep, "EXECUTION_OUTCOME", "discriminated by the inert EXECUTION_OUTCOME representation (no new table)");
    } finally {
      await closeService(svc1);
      await plane.shutdown(); // no heap state may leak into the restart
    }

    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      // reload the outcome through the EXISTING tenant-gated store read (no new route/authority).
      const reloaded = await svc2.agent.store.findRun(TEN, outcomeId);
      assert.ok(reloaded, "the outcome reloads from durable SQL in a fresh process");
      const rec = reloaded.result;
      assert.equal(rec.representation, "EXECUTION_OUTCOME");
      assert.equal(rec.agentRunId, agentRunId, "the closure still REFERENCES the executed run");
      const v = validateExecutionOutcome(rec);
      assert.ok(v.ok, JSON.stringify(v.errors));
      // deterministic equivalence: identity reconstructs byte-identically from durable content.
      assert.equal(rec.outcomeId, deriveExecutionOutcomeId(rec), "outcomeId reconstructs from canonical content");
      assert.equal(rec.outcomeHash, computeExecutionOutcomeHash(rec), "outcomeHash reconstructs from canonical content");
      assert.equal(rec.outcomeId, outcomeId, "the durable outcome identity survives restart");
      assert.equal(rec.outcomeHash, outcomeHash, "the durable outcome hash survives restart");
      // re-closing the reloaded run in the fresh process yields the SAME outcome (F85-K/L).
      const { candidate, authorization } = authorizedFixture(svc2, "D1");
      const c2 = await closeVerifiedExecutionOutcome(svc2.agent, { agentRunId, principal: principal(), traceId: CLOSE_TRACE, authorization, candidate, now: STAMP });
      assert.equal(c2.outcomeId, outcomeId, "fresh-process reconstruction is deterministic (same content-addressed outcome)");
      assert.equal(c2.outcome.outcomeHash, outcomeHash);
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — F85 closure adds ZERO new AgentRun rows and ZERO tool executions (no execution door consumed)", async () => {
    const svc = await openService(plane);
    try {
      const { candidate, authorization } = authorizedFixture(svc, "D2");
      const runs = await executeAuthorizedExecution(svc.agent, { authorization, candidate, principal: principal(), traceId: `f85d-d2-${randomUUID()}` });
      assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));

      const agentRunBefore = await plane.pool.query("SELECT count(*)::int AS c FROM runs WHERE tenant_id = $1 AND result->>'recordType' = 'agentRun'", [TEN]);
      const execBefore = (await svc.agent.store.counts()).executions;
      const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: `f85d-d2-close-${randomUUID()}`, authorization, candidate, now: STAMP });
      assert.equal(c.ok, true, JSON.stringify(c.errors));

      const agentRunAfter = await plane.pool.query("SELECT count(*)::int AS c FROM runs WHERE tenant_id = $1 AND result->>'recordType' = 'agentRun'", [TEN]);
      assert.equal(agentRunAfter.rows[0].c, agentRunBefore.rows[0].c, "F85 created NO additional agentRun row (§5 no new AgentRun)");
      const execAfter = (await svc.agent.store.counts()).executions;
      assert.equal(execAfter, execBefore, "F85 executed NO tool (§13 no new execution; tool_execution_count unchanged)");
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

// tests/database/foundation-87-durable-continuation-proposal.test.mjs
// FOUNDATION-87 — DURABLE CONTINUATION PROPOSAL over REAL POSTGRESQL (§17/§23).
// Proves the required pattern for a NON-PERSISTING proposal boundary: a real F84 execution -> F85 outcome
// -> F86 consume -> F87 PROPOSE -> terminate/restart -> RELOAD the durable outcome from SQL ONLY -> propose
// in a FRESH process -> the SAME derived proposal (deterministic reconstruction) AND ZERO new run rows /
// ZERO tool executions / ZERO LLM calls (F87 proposes, never persists, never executes, never accepts).
//
// HONESTY GATE (§26): probe DATABASE_URL; if no reachable server is configured, record BLOCKED and SKIP
// every check — never pg-mem, never a simulated restart, never an in-memory Map presented as durable,
// never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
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
const TEN = `f87dur-A-${SUFFIX}`;
const SCOPES = ["agent:run", "billing.void"];
const principal = () => ({ tenantId: TEN, actorId: "actor", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "durable chain proof" });
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const STAMP = "2026-10-08T00:00:00.000Z"; // fixed caller stamp so the reconstruction is deterministic

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable proposal-reconstruction proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  F87-DURABLE-PROPOSAL: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: `f87-${SUFFIX}`, users: [] } });
const closeService = (svc) => new Promise((r) => svc.server.close(() => r()));

function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}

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
    objective: `durable proposal ${label} ${SUFFIX}`,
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

async function chainToOutcome(svc, label, traceSuffix) {
  const { candidate, authorization } = authorizedFixture(svc, label);
  const runs = await executeAuthorizedExecution(svc.agent, { authorization, candidate, principal: principal(), traceId: `f87d-${label}-${randomUUID()}` });
  assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
  assert.equal(runs.verification.verified, true);
  const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: `f87d-${label}-close-${traceSuffix}`, authorization, candidate, now: STAMP });
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  assert.equal(c.state, "VERIFIED_SUCCESS");
  return { c, runs, candidate, authorization };
}

describe("FOUNDATION-87 — durable continuation proposal + fresh-process reconstruction over real PostgreSQL", () => {
  live("D1 — F85 outcome -> F86 consume -> F87 propose -> RESTART -> the SAME proposal reconstructed from SQL ONLY, ZERO deltas", async () => {
    const svc1 = await openService(plane);
    let outcomeId, proposal1;
    try {
      const { c } = await chainToOutcome(svc1, "D1", SUFFIX);
      outcomeId = c.outcomeId;

      // propose in the FIRST process (consumes + derives, persists nothing).
      const p1 = await proposeContinuationFromOutcome(svc1.agent, { outcomeId, principal: principal(), traceId: `f87d-d1-propose-${randomUUID()}`, intent: intent() });
      assert.equal(p1.ok, true, JSON.stringify(p1.errors));
      assert.equal(p1.proposalState, "PROPOSED_CONTINUATION");
      assert.equal(p1.proposal.proposalState, "PROPOSED");
      proposal1 = p1.proposal;
      // the outcome is physically durable in the SAME runs table (vertical-as-run; F87 adds NO new table/row).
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

      // propose from the reloaded outcome in the FRESH process.
      const before = await svc2.agent.store.counts();
      const callsBefore = svc2.runtime.gateway.calls;
      const p2 = await proposeContinuationFromOutcome(svc2.agent, { outcomeId, principal: principal(), traceId: `f87d-d1-propose2-${randomUUID()}`, intent: intent() });
      assert.equal(p2.ok, true, JSON.stringify(p2.errors));
      assert.equal(p2.proposalState, "PROPOSED_CONTINUATION");
      // DETERMINISTIC reconstruction: the fresh-process proposal equals the pre-restart proposal byte-for-byte
      // (the proposal carries no clock/traceId — it is derived ONLY from the durable outcome + supplied intent).
      assert.deepEqual(p2.proposal, proposal1, "fresh-process proposal reconstructs the identical derived proposal");
      assert.equal(p2.proposal.integrity.sourceOutcomeHash, proposal1.integrity.sourceOutcomeHash, "the proposal reuses the durable outcome hash (no 2nd hash authority)");

      // §17/§10 — F87 proposes with ZERO movement of the durable ledger.
      const after = await svc2.agent.store.counts();
      assert.equal(after.runs, before.runs, "F87 persists NOTHING (no new run row / no new durable F87 source of truth)");
      assert.equal(after.executions, before.executions, "F87 executes NOTHING (tool_execution_count unchanged)");
      assert.equal(svc2.runtime.gateway.calls, callsBefore, "F87 makes ZERO LLM/gateway/planner calls");
      assert.equal(p2.executionCalls, 0);
      assert.equal(p2.plannerCalls, 0);
      assert.equal(p2.llmCalls, 0);
      assert.equal(p2.agentRuns, 0);
      assert.equal(p2.toolExecutions, 0);
      assert.equal(p2.outcomeDelta, 0);
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — a foreign-tenant principal is REFUSED against the real durable store, with ZERO deltas (§19)", async () => {
    const svc = await openService(plane);
    try {
      const { c } = await chainToOutcome(svc, "D2", randomUUID().slice(0, 8));
      const before = await svc.agent.store.counts();
      const foreign = { tenantId: `f87dur-B-${SUFFIX}`, actorId: "intruder", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 };
      const p = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: foreign, traceId: `f87d-d2-foreign-${randomUUID()}`, intent: intent() });
      assert.equal(p.admitted, false, "a foreign tenant never proposes from another tenant's durable outcome (§19)");
      assert.equal(p.proposal, null);
      assert.ok(p.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(p.errors));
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

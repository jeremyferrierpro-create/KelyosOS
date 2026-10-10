// tests/database/foundation-88-durable-continuation-acceptance.test.mjs
// FOUNDATION-88 — DURABLE CONTINUATION ACCEPTANCE over REAL POSTGRESQL (§24).
// F76 offers NO objective persistence (F74/F75/F76 are pure), so F88 persists NOTHING
// (NEW_TABLES/STORES/MIGRATIONS=0). The honest durability proof for a NON-PERSISTING acceptance boundary is:
// a real F84 execution -> F85 outcome -> F87 propose -> F88 ACCEPT -> an accepted CognitiveObjective;
// RESTART -> reload the durable outcome from SQL ONLY -> re-propose -> re-accept in a FRESH process -> the SAME
// content-bound objective identity/integrity (deterministic reconstruction via the F74 hash authority) AND ZERO new
// run rows / ZERO tool executions / ZERO LLM calls / ZERO approvals (F88 accepts, never executes, never persists).
//
// HONESTY GATE (§27): probe the DB; if no reachable server is configured, record BLOCKED and SKIP every check —
// never pg-mem, never a simulated restart, never an in-memory Map presented as durable, never a BLOCKED as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";
import {
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateExecutionOutcome,
  validateCognitiveObjective,
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f88dur-A-${SUFFIX}`;
const SCOPES = ["agent:run", "billing.void"];
const principal = () => ({ tenantId: TEN, actorId: "actor", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "durable acceptance proof" });
// A DETERMINISTIC structured draft (no clock/random): derived ONLY from the proposal's proposedSubject, so the
// accepted objective identity reconstructs byte-for-byte in a fresh process.
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const STAMP = "2026-10-08T00:00:00.000Z";

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable acceptance-reconstruction proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  F88-DURABLE-ACCEPTANCE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: `f88-${SUFFIX}`, users: [] } });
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
    objective: `durable acceptance ${label} ${SUFFIX}`,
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

async function chainToProposal(svc, label, traceSuffix) {
  const { candidate, authorization } = authorizedFixture(svc, label);
  const runs = await executeAuthorizedExecution(svc.agent, { authorization, candidate, principal: principal(), traceId: `f88d-${label}-${randomUUID()}` });
  assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
  assert.equal(runs.verification.verified, true);
  const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: `f88d-${label}-close-${traceSuffix}`, authorization, candidate, now: STAMP });
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  assert.equal(c.state, "VERIFIED_SUCCESS");
  const p = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(), traceId: `f88d-${label}-propose-${traceSuffix}`, intent: intent() });
  assert.equal(p.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p.errors));
  return { c, p, proposal: p.proposal };
}

describe("FOUNDATION-88 — durable continuation acceptance + fresh-process objective reconstruction over real PostgreSQL", () => {
  live("D1 — F85 outcome -> F87 propose -> F88 ACCEPT -> RESTART -> the SAME content-bound objective reconstructed from SQL ONLY, ZERO deltas", async () => {
    const svc1 = await openService(plane);
    let outcomeId, objective1, proposal1;
    try {
      const { c, proposal } = await chainToProposal(svc1, "D1", SUFFIX);
      outcomeId = c.outcomeId;
      proposal1 = proposal;

      // ACCEPT in the FIRST process (routes through F76, persists nothing).
      const a1 = await acceptContinuationProposal(svc1.agent, { proposal, principal: principal(), traceId: `f88d-d1-accept-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(proposal) });
      assert.equal(a1.ok, true, JSON.stringify(a1.errors));
      assert.equal(a1.decision, "ACCEPTED");
      assert.equal(a1.accepted, true);
      assert.ok(validateCognitiveObjective(a1.objective, TEN).ok, "the accepted objective satisfies F74 invariants");
      objective1 = a1.objective;
      // the outcome is physically durable in the SAME runs table (vertical-as-run; F88 adds NO new table/row/objective).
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

      // re-propose + re-accept from the reloaded outcome in the FRESH process.
      const before = await svc2.agent.store.counts();
      const callsBefore = svc2.runtime.gateway.calls;
      const p2 = await proposeContinuationFromOutcome(svc2.agent, { outcomeId, principal: principal(), traceId: `f88d-d1-propose2-${randomUUID()}`, intent: intent() });
      assert.equal(p2.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p2.errors));
      assert.deepEqual(p2.proposal, proposal1, "fresh-process proposal reconstructs the identical derived proposal");
      const a2 = await acceptContinuationProposal(svc2.agent, { proposal: p2.proposal, principal: principal(), traceId: `f88d-d1-accept2-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(p2.proposal) });
      assert.equal(a2.decision, "ACCEPTED", JSON.stringify(a2.errors));
      // DETERMINISTIC reconstruction: the fresh-process accepted objective equals the pre-restart objective
      // (objectiveId is content-bound via the ONE F74 hash authority — no clock/traceId in the identity).
      assert.equal(a2.objectiveId, objective1.objectiveId, "the accepted objective identity is stable across processes (§12)");
      assert.deepEqual(a2.objective, objective1, "fresh-process acceptance reconstructs the identical objective");

      // §20/§24 — F88 acceptance moves NOTHING durable (no new run row / no new objective store / no source of truth).
      const after = await svc2.agent.store.counts();
      assert.equal(after.runs, before.runs, "F88 persists NOTHING (no new run row / no new durable F88 source of truth)");
      assert.equal(after.executions, before.executions, "F88 executes NOTHING (tool_execution_count unchanged)");
      assert.equal(after.approvals, before.approvals, "F88 authorizes NOTHING (no approval row)");
      assert.equal(svc2.runtime.gateway.calls, callsBefore, "F88 makes ZERO LLM/gateway/planner calls");
      assert.equal(a2.executionCalls, 0);
      assert.equal(a2.plannerCalls, 0);
      assert.equal(a2.llmCalls, 0);
      assert.equal(a2.agentRuns, 0);
      assert.equal(a2.outcomeDelta, 0);
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — a foreign-tenant principal is REFUSED against the real durable store, creates NO objective, with ZERO deltas (§13)", async () => {
    const svc = await openService(plane);
    try {
      const { proposal } = await chainToProposal(svc, "D2", randomUUID().slice(0, 8));
      const before = await svc.agent.store.counts();
      const foreign = { tenantId: `f88dur-B-${SUFFIX}`, actorId: "intruder", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 };
      const a = await acceptContinuationProposal(svc.agent, { proposal, principal: foreign, traceId: `f88d-d2-foreign-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(proposal) });
      assert.equal(a.decision, "REJECTED", "a foreign tenant never accepts another tenant's continuation into an objective (§13)");
      assert.equal(a.objective, null);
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

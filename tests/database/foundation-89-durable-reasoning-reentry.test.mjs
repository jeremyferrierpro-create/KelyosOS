// tests/database/foundation-89-durable-reasoning-reentry.test.mjs
// FOUNDATION-89 — DURABLE REASONING RE-ENTRY over REAL POSTGRESQL (§20).
// F89 creates NO persistence of its own (NEW_TABLES/STORES/MIGRATIONS = 0; F78's ReasoningRequest is a pure,
// content-bound projection). The honest durability proof for a NON-PERSISTING re-entry boundary is:
// a real F84 execution -> F85 outcome -> F87 propose -> F88 ACCEPT -> a governed CognitiveObjective -> F89 re-entry ->
// a ReasoningRequest; RESTART -> reload the durable outcome from SQL ONLY -> re-propose -> re-accept in a FRESH process
// -> F89 again -> the SAME content-bound ReasoningRequest identity (deterministic reconstruction via the F74/F78 hash
// authority) AND ZERO new run rows / ZERO tool executions / ZERO LLM calls / ZERO approvals (F89 reasons-only, never
// executes, never plans, never persists).
//
// HONESTY GATE (§23): probe the DB; if no reachable server is configured, record BLOCKED and SKIP every check —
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
import { reenterAcceptedObjectiveForReasoning } from "../../services/api/dist/reasoning-reentry.js";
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
const TEN = `f89dur-A-${SUFFIX}`;
const SCOPES = ["agent:run", "billing.void"];
const principal = () => ({ tenantId: TEN, actorId: "actor", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "durable re-entry proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };
const STAMP = "2026-10-08T00:00:00.000Z";
// A FIXED acceptance trace so the preserved continuation provenance (contextTraceId) is deterministic across
// processes; the ReasoningRequest identity is then fully content-bound and must reconstruct byte-for-byte.
const ACCEPT_TRACE = "f89dur-fixed-accept";
const READINESS = "READY";

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable re-entry reconstruction proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  F89-DURABLE-REENTRY: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: `f89-${SUFFIX}`, users: [] } });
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
    objective: `durable reentry ${label} ${SUFFIX}`,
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
  const runs = await executeAuthorizedExecution(svc.agent, { authorization, candidate, principal: principal(), traceId: `f89d-${label}-${randomUUID()}` });
  assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
  assert.equal(runs.verification.verified, true);
  const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: `f89d-${label}-close-${traceSuffix}`, authorization, candidate, now: STAMP });
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  assert.equal(c.state, "VERIFIED_SUCCESS");
  const p = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(), traceId: `f89d-${label}-propose-${traceSuffix}`, intent: intent() });
  assert.equal(p.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p.errors));
  return { c, p, proposal: p.proposal };
}

describe("FOUNDATION-89 — durable reasoning re-entry + fresh-process ReasoningRequest reconstruction over real PostgreSQL", () => {
  live("D1 — F88 ACCEPT -> F89 re-entry -> RESTART -> the SAME content-bound ReasoningRequest reconstructed from SQL ONLY, ZERO deltas", async () => {
    const svc1 = await openService(plane);
    let outcomeId, objective1, request1;
    try {
      const { c, proposal } = await chainToProposal(svc1, "D1", SUFFIX);
      outcomeId = c.outcomeId;

      // ACCEPT in the FIRST process (routes through F76, persists nothing).
      const a1 = await acceptContinuationProposal(svc1.agent, { proposal, principal: principal(), traceId: ACCEPT_TRACE, decision: "ACCEPT", objectiveDraft: draft(proposal) });
      assert.equal(a1.decision, "ACCEPTED", JSON.stringify(a1.errors));
      assert.ok(validateCognitiveObjective(a1.objective, TEN).ok, "the accepted objective satisfies F74 invariants");
      objective1 = a1.objective;

      // F89 RE-ENTRY in the first process -> a ReasoningRequest THROUGH the existing F78 authority.
      request1 = reenterAcceptedObjectiveForReasoning({ objective: objective1, principal: principal(), traceId: `f89d-d1-reenter-${randomUUID()}`, provenance: a1.acquisition.provenance, readiness: READINESS });
      assert.equal(request1.outcome, "REENTERED", JSON.stringify(request1.errors));
      assert.equal(request1.request.objectiveId, objective1.objectiveId, "the request binds the accepted objective identity (§12)");

      // the outcome is physically durable in the SAME runs table (vertical-as-run; F89 adds NO new table/row/request store).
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

      // re-propose + re-accept from the reloaded outcome in the FRESH process (same fixed accept trace).
      const before = await svc2.agent.store.counts();
      const callsBefore = svc2.runtime.gateway.calls;
      const p2 = await proposeContinuationFromOutcome(svc2.agent, { outcomeId, principal: principal(), traceId: `f89d-d1-propose2-${randomUUID()}`, intent: intent() });
      assert.equal(p2.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(p2.errors));
      const a2 = await acceptContinuationProposal(svc2.agent, { proposal: p2.proposal, principal: principal(), traceId: ACCEPT_TRACE, decision: "ACCEPT", objectiveDraft: draft(p2.proposal) });
      assert.equal(a2.decision, "ACCEPTED", JSON.stringify(a2.errors));
      assert.equal(a2.objectiveId, objective1.objectiveId, "the accepted objective identity is stable across processes (§12)");

      // F89 RE-ENTRY in the FRESH process -> the IDENTICAL content-bound ReasoningRequest (§16/§20).
      const request2 = reenterAcceptedObjectiveForReasoning({ objective: a2.objective, principal: principal(), traceId: `f89d-d1-reenter2-${randomUUID()}`, provenance: a2.acquisition.provenance, readiness: READINESS });
      assert.equal(request2.outcome, "REENTERED", JSON.stringify(request2.errors));
      assert.equal(request2.requestId, request1.requestId, "fresh-process ReasoningRequest identity is stable (content-bound §16)");
      assert.deepEqual(request2.request, request1.request, "fresh-process re-entry reconstructs the identical ReasoningRequest");

      // §17/§20 — F89 re-entry moves NOTHING durable (no new run row / no request store / no source of truth).
      const after = await svc2.agent.store.counts();
      assert.equal(after.runs, before.runs, "F89 persists NOTHING (no new run row / no new durable source of truth)");
      assert.equal(after.executions, before.executions, "F89 executes NOTHING (tool_execution_count unchanged)");
      assert.equal(after.approvals, before.approvals, "F89 authorizes NOTHING (no approval row)");
      assert.equal(svc2.runtime.gateway.calls, callsBefore, "F89 makes ZERO LLM/gateway/planner calls");
      assert.equal(request1.llmCalls, 0);
      assert.equal(request1.plannerCalls, 0);
      assert.equal(request1.executionCalls, 0);
      assert.equal(request1.agentRuns, 0);
      assert.equal(request1.outcomeDelta, 0);
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — a foreign/missing principal re-entry is REFUSED against the real durable store, produces NO request, ZERO deltas (§13)", async () => {
    const svc = await openService(plane);
    try {
      const { proposal } = await chainToProposal(svc, "D2", randomUUID().slice(0, 8));
      const a = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(), traceId: ACCEPT_TRACE, decision: "ACCEPT", objectiveDraft: draft(proposal) });
      assert.equal(a.decision, "ACCEPTED", JSON.stringify(a.errors));
      const before = await svc.agent.store.counts();
      const foreign = { tenantId: `f89dur-B-${SUFFIX}`, actorId: "intruder", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 };
      const fgn = reenterAcceptedObjectiveForReasoning({ objective: a.objective, principal: foreign, traceId: `f89d-d2-foreign-${randomUUID()}`, provenance: a.acquisition.provenance });
      assert.equal(fgn.outcome, "REJECTED", "a foreign tenant never re-enters another tenant's objective (§13)");
      assert.equal(fgn.request, null);
      const noauth = reenterAcceptedObjectiveForReasoning({ objective: a.objective, principal: null, traceId: `f89d-d2-noauth-${randomUUID()}`, provenance: a.acquisition.provenance });
      assert.equal(noauth.outcome, "REJECTED");
      assert.equal(noauth.reason, "AUTH_REQUIRED", JSON.stringify(noauth.errors));
      const after = await svc.agent.store.counts();
      assert.equal(after.runs, before.runs, "the refusals write nothing");
      assert.equal(after.executions, before.executions, "the refusals execute nothing");
    } finally {
      await closeService(svc);
    }
  });
});

after(async () => {
  if (plane) { try { await plane.shutdown(); } catch { /* already closed */ } }
});

// tests/database/foundation-84-durable-authorized-execution.test.mjs
// FOUNDATION-84 — DURABLE AUTHORIZED EXECUTION over REAL POSTGRESQL (§17).
// Proves that an F83 AUTHORIZED decision, consumed once by the F84 boundary, produces a
// genuinely durable AgentRun + ExecutionProof + verification that survive a full shutdown /
// reopen — reconstructed from SQL ONLY (no heap state, no new table). Uses the EXISTING
// storage (the AgentRun is a vertical-as-run record through the single DataStorePort).
//
// HONESTY GATE: probe DATABASE_URL; if no reachable server is configured, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never an in-memory Map presented
// as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import {
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f84dur-A-${SUFFIX}`;
const SCOPES = ["agent:run", "billing.void"];
const principal = () => ({ tenantId: TEN, actorId: "actor", scopes: SCOPES, role: "member", expiresAt: Date.now() + 120_000 });
const POLICY = { maxRiskClass: "L0", requireApprovalAboveRisk: null };

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable authorized-execution proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  F84-DURABLE-AUTHZ-EXEC: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: `f84-${SUFFIX}`, users: [] } });
const closeService = (svc) => new Promise((r) => svc.server.close(() => r()));

function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic,
    requiresApproval: !!d.approvalRequired,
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
    objective: `durable authorized execution ${label} ${SUFFIX}`,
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

describe("FOUNDATION-84 — durable authorized execution + restart reconstruction over real PostgreSQL", () => {
  live("D1 — authorized run -> RESTART -> the identical durable AgentRun + verified ExecutionProof read back from SQL", async () => {
    const svc1 = await openService(plane);
    let agentRunId, authorizationSnapshot, run1;
    try {
      const { candidate, authorization } = authorizedFixture(svc1, "D1");
      authorizationSnapshot = { ...authorization };
      const callsBefore = svc1.runtime.gateway.calls;
      const r = await executeAuthorizedExecution(svc1.agent, { authorization, candidate, principal: principal(), traceId: `f84d-d1-${randomUUID()}` });
      assert.equal(r.admitted, true, JSON.stringify(r.errors));
      assert.equal(r.executionCalls, 1);
      assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
      assert.equal(svc1.runtime.gateway.calls, callsBefore, "D1: the authorized execution is ZERO-LLM");
      agentRunId = r.agentRunId;
      run1 = r.run;
      assert.match(agentRunId, /^ar_[0-9a-f]{24}$/);
      assert.equal(run1.recordType, "agentRun", "reuses the EXISTING vertical-as-run persistence (no new table)");
      assert.equal(run1.executionProof.status, "COMPLETED");
    } finally {
      await closeService(svc1);
      await plane.shutdown(); // no heap state may leak into the restart
    }

    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      // read back through the EXISTING agent-run GET (tenant-gated store read).
      const PW = `f84-pw-${SUFFIX}`;
      const tkSvc = await startService(0, { store: plane2.store, backend: "postgres", shutdown: plane2.shutdown, auth: { secret: `f84-${SUFFIX}`, users: [{ tenantId: TEN, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }] } });
      const base = `http://127.0.0.1:${tkSvc.port}`;
      const jsonHdr = { "content-type": "application/json" };
      const tok = (await (await fetch(base + "/api/auth/token", { method: "POST", headers: jsonHdr, body: JSON.stringify({ tenantId: TEN, actorId: "actor", password: PW }) })).json()).token;
      const resp = await fetch(`${base}/api/agents/runs/${encodeURIComponent(agentRunId)}?tenantId=${TEN}`, { headers: { ...jsonHdr, authorization: `Bearer ${tok}` } });
      const g = await resp.json();
      tkSvc.server.close();
      assert.equal(resp.status, 200, JSON.stringify(g));
      const r = g.run;
      // restart-only-from-SQL invariants.
      assert.equal(r.agentRunId, agentRunId, "content-addressed run id survives restart");
      assert.equal(r.status, "SUCCEEDED", "terminal status survives restart");
      assert.equal(r.tenantId, TEN, "tenant preserved");
      assert.equal(r.recordType, "agentRun", "discriminator preserved");
      assert.equal(r.provenance.noLlmUsed, true, "NO-LLM provenance durable");
      assert.equal(r.provenance.source, "AgentRuntime");
      assert.ok(r.executionProof, "execution proof is durable");
      assert.equal(r.executionProof.status, "COMPLETED");
      assert.equal(r.executionProof.tenantId, TEN);
      assert.equal(r.executionProof.finalized, true);
      assert.ok(r.executionProof.eventTypes.includes("orchestration.observation"), "orchestration events durable");
      assert.ok(r.verification, "verification structure durable");
      assert.equal(r.verification.verified, true, "verified verdict durable (EXECUTED -> VERIFIED survives restart)");
      assert.ok(r.steps.every((s) => s.state === "COMPLETED"), "all step outcomes durable");
      // §17 authorization integrity reconstructs byte-identically (no store of the decision).
      const core = { ...authorizationSnapshot };
      delete core.authorizationId; delete core.authorizationHash;
      assert.equal(computeExecutionAuthorizationHash(core), authorizationSnapshot.authorizationHash, "authorization hash reconstructs");
      assert.equal(deriveExecutionAuthorizationId(core), authorizationSnapshot.authorizationId, "authorization id reconstructs");
      // physical SQL row exists with the agentRun discriminator.
      const row = await plane2.pool.query("SELECT tenant_id, result->>'recordType' AS rt FROM runs WHERE run_id = $1 AND tenant_id = $2", [agentRunId, TEN]);
      assert.equal(row.rowCount, 1, "the authorized execution is physically durable in the runs table");
      assert.equal(row.rows[0].rt, "agentRun", "discriminated as an agentRun governed record (no new table)");
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — a DENIED authorization creates NO durable run (zero rows, no execution door consumed)", async () => {
    const svc = await openService(plane);
    try {
      const { candidate } = authorizedFixture(svc, "D2-base");
      // deny it by tightening the ceiling under an L4 real tool via a fresh fixture plan.
      const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
      const capsFor = (id) => descriptors.find((d) => d.toolId === id)?.capabilities ?? [];
      const steps = [{ stepId: "s_void", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "billing.void_draft", requiredCapabilities: capsFor("billing.void_draft"), inputs: { draftId: "d1" }, dependencies: [], dataRefs: [], riskClass: "L4", mutationPotential: "MUTATION_BEARING", materializationStatus: "READY" }];
      const accepted = {
        acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
        contextHash: `ctx_D2`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
        objective: `durable denied ${SUFFIX}`, steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "deny" })),
        uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
      };
      accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
      accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
      const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) });
      assert.equal(mat.ok, true, JSON.stringify(mat.errors));
      const denied = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "actor", policy: { maxRiskClass: "L2", requireApprovalAboveRisk: null } });
      assert.equal(denied.authorization.decision, "DENIED", JSON.stringify(denied.authorization.reasons));
      void candidate;

      const before = await plane.pool.query("SELECT count(*)::int AS c FROM runs WHERE tenant_id = $1", [TEN]);
      const r = await executeAuthorizedExecution(svc.agent, { authorization: denied.authorization, candidate: mat.candidate, principal: principal(), traceId: `f84d-d2-${randomUUID()}` });
      assert.equal(r.executionCalls, 0, "DENIED => the runtime is never touched");
      assert.equal(r.agentRunId, "");
      const after = await plane.pool.query("SELECT count(*)::int AS c FROM runs WHERE tenant_id = $1", [TEN]);
      assert.equal(after.rows[0].c, before.rows[0].c, "a refusal persists NO AgentRun row (no execution door consumed)");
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

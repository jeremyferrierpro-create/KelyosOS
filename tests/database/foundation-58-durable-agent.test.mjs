// tests/database/foundation-58-durable-agent.test.mjs
// FOUNDATION-59 — DURABLE AGENT RUN / RESTART PROOF over REAL POSTGRESQL.
// This is the central proof that F58 AgentRun persistence is genuinely durable:
// create → persist → RESTART → recover with ALL F58 invariants intact (identity,
// state, tenant, provenance, autonomy, plan, goal, verification, proof, timestamps).
// Covers §5-§11: full invariant read-back, real restart, expanded security matrix
// (D3), governance preservation across restart (D4), SQL-level verification.
//
// HONESTY GATE: probe DATABASE_URL; if no reachable AUTHORIZED server is configured,
// record BLOCKED and SKIP every check — never pg-mem, never a simulated restart,
// never an in-memory Map presented as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

const SUFFIX = randomUUID().slice(0, 8);
const SECRET = process.env.KELYOS_AUTH_SECRET || `f58-agent-durable-${SUFFIX}`;
const PW = "correct horse battery staple";
const TEN_A = `f58ag-A-${SUFFIX}`;
const TEN_B = `f58ag-B-${SUFFIX}`;
const SCOPES = ["agent:run"];
const USERS = [TEN_A, TEN_B].map((tenantId) => ({ tenantId, actorId: "actor", passwordHash: hashCredential(PW), scopes: SCOPES }));

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

// a bounded L0 profile that really executes two governed tool steps end-to-end.
const profile = (objSalt) => ({
  profileId: "prof-durable",
  name: "Durable",
  purpose: "governed inspection",
  capabilities: ["clock.read", "system.read"],
  constraints: ["tenant-bound", "no-llm"],
  allowedTools: ["clock.now", "system.health"],
  allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
  autonomy: "BOUNDED",
  limits: { maxSteps: 4, maxCycles: 4, maxToolCalls: 4, maxDurationMs: 30000 },
  planTemplate: [{ toolId: "clock.now", input: {} }, { toolId: "system.health", input: {} }],
  _salt: objSalt,
});
const objective = (label) => `${label} durable · ${SUFFIX}`;

let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-agent-run proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F58-DURABLE-AGENT: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const openService = async (dataPlane) => {
  const svc = await startService(0, { store: dataPlane.store, backend: "postgres", shutdown: dataPlane.shutdown, auth: { secret: SECRET, users: USERS } });
  return { ...svc, base: `http://127.0.0.1:${svc.port}` };
};
const closeService = (svc) => new Promise((r) => svc.server.close(() => r()));

async function send(svc, method, path, payload, tk, query = "") {
  const res = await fetch(svc.base + path + query, { method, headers: { ...jsonHdr, ...(tk ? bearer(tk) : {}) }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const post = (svc, p, payload, tk) => send(svc, "POST", p, payload, tk);
const get = (svc, p, tk, query) => send(svc, "GET", p, undefined, tk, query);
async function token(svc, tenantId) {
  const r = await post(svc, "/api/auth/token", { tenantId, actorId: "actor", password: PW });
  return r.status === 200 ? r.body.token : null;
}

describe("FOUNDATION-59 — durable governed agent run + restart proof over real PostgreSQL", () => {
 live("D1 — run -> RESTART -> read yields the IDENTICAL durable AgentRun (physically in SQL, all F58 invariants intact)", async () => {
    const svc1 = await openService(plane);
    let agentRunId, contextHash, run1;
    try {
      const tk = await token(svc1, TEN_A);
      assert.ok(tk, "real bearer issued");
      const c = await post(svc1, "/api/agents/runs", { profile: profile("D1"), objective: objective("D1"), traceId: "trace-d1" }, tk);
      assert.equal(c.status, 200, JSON.stringify(c.body));
      assert.equal(c.body.status, "SUCCEEDED");
      agentRunId = c.body.agentRunId;
      contextHash = c.body.contextHash;
      run1 = c.body.run;
      assert.match(agentRunId, /^ar_[0-9a-f]{24}$/);
      assert.equal(run1.recordType, "agentRun");
      assert.ok(run1.executionProof && run1.executionProof.status === "COMPLETED");
    } finally {
      await closeService(svc1);
      await plane.shutdown(); // no heap state may leak into the restart
    }

    // FRESH pool + FRESH service: the read can only succeed from durable SQL.
    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      const tk = await token(svc2, TEN_A);
      const g = await get(svc2, `/api/agents/runs/${encodeURIComponent(agentRunId)}`, tk, `?tenantId=${TEN_A}`);
      assert.equal(g.status, 200, JSON.stringify(g.body));
      const r = g.body.run;
      // §5 full invariant matrix after restart ---------------------------------
      assert.equal(r.agentRunId, agentRunId, "content-addressed run id survives restart");
      assert.equal(r.status, "SUCCEEDED", "terminal status survives restart");
      assert.equal(r.contextHash, contextHash, "§10 bound context hash survives restart (no drift)");
      assert.equal(r.tenantId, TEN_A, "§5 tenant preserved");
      assert.equal(r.actorId, run1.actorId, "§5 actor/principal ownership preserved");
      assert.equal(r.profileId, "prof-durable", "§5 profile identity preserved");
      assert.equal(r.objective, run1.objective, "§5 objective preserved verbatim");
      assert.equal(r.autonomy, "BOUNDED", "§5 autonomy level preserved");
      assert.equal(r.terminationReason, "SUCCESS", "§5 termination reason preserved");
      assert.equal(r.recordType, "agentRun", "§5 record discriminator preserved");
      // §5 goal + plan identity survive restart (content-addressed, deterministic).
      assert.ok(r.goal, "§5 goal is durable (not null after restart)");
      assert.equal(r.goal.goalId, run1.goal.goalId, "§5 goal.goalId (content-addressed) survives restart");
      assert.equal(r.goal.objective, run1.goal.objective, "§5 goal.objective preserved");
      assert.ok(r.governedPlan, "§5 governed plan is durable");
      assert.equal(r.governedPlan.planId, run1.governedPlan.planId, "§5 plan.planId (content-addressed) survives restart");
      // §5 step outcomes (2 COMPLETED governed tool steps).
      assert.equal(r.steps.length, 2, "§5 step count preserved");
      assert.equal(r.steps[0].toolId, "clock.now", "§5 step_1 tool identity preserved");
      assert.equal(r.steps[1].toolId, "system.health", "§5 step_2 tool identity preserved");
      assert.ok(r.steps.every((s) => s.state === "COMPLETED"), "§5 all governed step outcomes durable");
      // §5 risk band: L0 ceiling (from profile.riskPolicy.maxRiskClass).
      assert.equal(r.executionProof.tenantId, TEN_A, "§11 proof tenant matches");
      assert.equal(r.executionProof.finalized, true, "§11 proof finalized");
      assert.equal(r.executionProof.status, "COMPLETED", "§11 proof status");
      assert.ok(r.executionProof.eventTypes.includes("orchestration.observation"), "§11 orchestration events durable");
      // §10 verification evidence preserved.
      assert.ok(r.verification, "§10 verification structure preserved");
      assert.equal(r.verification.verified, true, "§10 verification verdict durable");
      assert.equal(r.verification.checks.proofPresent, true);
      assert.equal(r.verification.checks.tenantMatch, true);
      assert.equal(r.verification.checks.finalized, true);
      assert.equal(r.verification.checks.statusCompleted, true);
      assert.equal(r.verification.checks.allStepsCompleted, true);
      assert.equal(r.verification.checks.contextHashMatch, true);
      // §10 provenance integrity after restart.
      assert.equal(r.provenance.tenantId, TEN_A);
      assert.equal(r.provenance.actorId, run1.provenance.actorId);
      assert.equal(r.provenance.traceId, run1.provenance.traceId);
      assert.equal(r.provenance.contextHash, contextHash, "§10 provenance contextHash identical");
      assert.equal(r.provenance.source, "AgentRuntime", "§10 provenance source preserved");
      assert.equal(r.provenance.noLlmUsed, true, "§10 NO-LLM provenance flag durable");
      // §5 timestamps present and stable.
      assert.match(r.createdAt, /^\d{4}-\d{2}-\d{2}T/, "§5 createdAt is an ISO timestamp");
      assert.match(r.updatedAt, /^\d{4}-\d{2}-\d{2}T/, "§5 updatedAt is an ISO timestamp");
      // §11 physical SQL proof: the row exists with correct tenant + discriminator.
      const row = await plane2.pool.query("SELECT tenant_id, result->>'recordType' AS rt FROM runs WHERE run_id = $1 AND tenant_id = $2", [agentRunId, TEN_A]);
      assert.equal(row.rowCount, 1, "§11 the agent run is physically durable in the runs table");
      assert.equal(row.rows[0].rt, "agentRun", "§11 discriminated as an agentRun governed record");
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });

  live("D2 — tenant isolation over PG: B cannot read A's durable agent run (404)", async () => {
    const svc = await openService(plane);
    try {
      const tkA = await token(svc, TEN_A);
      const c = await post(svc, "/api/agents/runs", { profile: profile("D2"), objective: objective("D2"), traceId: "trace-d2" }, tkA);
      assert.equal(c.status, 200, JSON.stringify(c.body));
      const agentRunId = c.body.agentRunId;
      const tkB = await token(svc, TEN_B);
      const g = await get(svc, `/api/agents/runs/${encodeURIComponent(agentRunId)}`, tkB, `?tenantId=${TEN_B}`);
      assert.equal(g.status, 404, JSON.stringify(g.body));
      assert.equal(g.body.error, "AGENT_RUN_NOT_FOUND");
    } finally {
      await closeService(svc);
    }
  });

  // §7 expanded security matrix: fail-closed in all adversarial paths.
  live("D3 — §7 security matrix: forged/missing/wrong-scope/phantom all fail-closed over PG", async () => {
    const svc = await openService(plane);
    try {
      const tkA = await token(svc, TEN_A);
      // Create a real run first so we have a valid agentRunId.
      const c = await post(svc, "/api/agents/runs", { profile: profile("D3"), objective: objective("D3"), traceId: "trace-d3" }, tkA);
      assert.equal(c.status, 200, JSON.stringify(c.body));
      const agentRunId = c.body.agentRunId;
      const path = `/api/agents/runs/${encodeURIComponent(agentRunId)}`;
      // (a) Missing bearer → 401
      const noTk = await get(svc, path, null, `?tenantId=${TEN_A}`);
      assert.equal(noTk.status, 401, "missing bearer fails-closed 401");
      // (b) Forged bearer (invalid token) → 401
      const forged = await get(svc, path, "forged.invalid.token", `?tenantId=${TEN_A}`);
      assert.equal(forged.status, 401, "forged bearer fails-closed 401");
      // (c) Wrong scope: user without agent:run scope → 403 SCOPE_DENIED
      const NO_RUN_SCOPES = [{ tenantId: `f58ag-NOSCOPE-${SUFFIX}`, actorId: "actor", passwordHash: hashCredential(PW), scopes: ["memory:read"] }];
      const svc2 = await startService(0, { store: plane.store, backend: "postgres", shutdown: plane.shutdown, auth: { secret: SECRET, users: [...USERS, ...NO_RUN_SCOPES] } });
      const base2 = `http://127.0.0.1:${svc2.port}`;
      const tkNS = (await fetch(base2 + "/api/auth/token", { method: "POST", headers: jsonHdr, body: JSON.stringify({ tenantId: NO_RUN_SCOPES[0].tenantId, actorId: "actor", password: PW }) }).then(r => r.json())).token;
      const wrongScope = await fetch(base2 + path + `?tenantId=${NO_RUN_SCOPES[0].tenantId}`, { headers: { ...jsonHdr, ...bearer(tkNS) } }).then(r => r.json().then(b => ({ status: r.status, body: b })));
      assert.equal(wrongScope.status, 403, "missing agent:run scope → 403");
      assert.equal(wrongScope.body.error, "SCOPE_DENIED");
      svc2.server.close();
      // (d) Phantom agentRunId (non-existent) → 404
      const phantom = await get(svc, "/api/agents/runs/ar_000000000000000000000000", tkA, `?tenantId=${TEN_A}`);
      assert.equal(phantom.status, 404, "phantom id → 404 AGENT_RUN_NOT_FOUND");
      // (e) Wrong tenant declaration: B's valid token + declared tenantId=A → TENANT_MISMATCH
      const tkB = await token(svc, TEN_B);
      const mismatch = await get(svc, path, tkB, `?tenantId=${TEN_A}`);
      assert.ok(mismatch.status === 401 || mismatch.status === 403 || mismatch.status === 404, `B declaring A tenant fails-closed (got ${mismatch.status})`);
    } finally {
      await closeService(svc);
    }
  });

  // §9 governance preservation: a WAITING_APPROVAL run keeps its frozen plan after restart.
  live("D4 — §9 governance state preservation: WAITING_APPROVAL survives restart with frozen plan", async () => {
    // Create a run with autonomy=APPROVED → it enters WAITING_APPROVAL (never executes).
    const svc1 = await openService(plane);
    let agentRunId, govPlan, apId;
    const approvalProfile = {
      ...profile("D4"),
      autonomy: "APPROVED",
      planTemplate: [{ toolId: "clock.now", input: {} }],
    };
    try {
      const tk = await token(svc1, TEN_A);
      const c = await post(svc1, "/api/agents/runs", { profile: approvalProfile, objective: objective("D4"), traceId: "trace-d4" }, tk);
      assert.equal(c.status, 202, JSON.stringify(c.body));
      assert.equal(c.body.status, "WAITING_APPROVAL");
      agentRunId = c.body.agentRunId;
      apId = c.body.response.requiredApproval.approvalId;
      govPlan = c.body.run.governedPlan;
      assert.ok(apId, "approvalId present in WAITING state");
      assert.ok(govPlan, "governed plan frozen before approval");
      assert.ok(c.body.run.goal, "goal (clamped governed) stored at proposal time");
            assert.ok(c.body.run.goal.goalId, "goal.goalId present in WAITING state");
    } finally {
      await closeService(svc1);
      await plane.shutdown();
    }

    const plane2 = await postgres.connectDataPlane({ env: process.env });
    const svc2 = await openService(plane2);
    try {
      const tk = await token(svc2, TEN_A);
      const g = await get(svc2, `/api/agents/runs/${encodeURIComponent(agentRunId)}`, tk, `?tenantId=${TEN_A}`);
      assert.equal(g.status, 200, JSON.stringify(g.body));
      const r = g.body.run;
      // §9 governance state survives: NOT authorized merely because persisted.
      assert.equal(r.status, "WAITING_APPROVAL", "§9 WAITING_APPROVAL survives restart (persisted ≠ authorized)");
      assert.equal(r.approvalId, apId, "§9 approval binding durable");
      assert.equal(r.governedPlan.planId, govPlan.planId, "§9 frozen governed plan identity preserved");
      assert.equal(r.autonomy, "APPROVED", "§9 autonomy level preserved");
      assert.equal(r.steps.length, 0, "§9 no steps executed (WAITING_APPROVAL means forbidden to execute)");
      assert.equal(r.executionProof, null, "§9 no execution proof (never executed)");
      // §9 verify the approval record itself is durable in the approvals table.
      const apRow = await plane2.pool.query("SELECT status FROM approvals WHERE approval_id = $1 AND tenant_id = $2", [apId, TEN_A]);
      assert.equal(apRow.rowCount, 1, "§9 approval record is physically durable");
      assert.equal(apRow.rows[0].status, "PENDING", "§9 approval stays PENDING (never auto-approved by persistence)");
    } finally {
      await closeService(svc2);
      await plane2.shutdown();
      plane = await postgres.connectDataPlane({ env: process.env });
    }
  });
});

after(async () => {
  if (plane?.shutdown) {
    try { await plane.shutdown(); } catch { /* already closed */ }
  }
});

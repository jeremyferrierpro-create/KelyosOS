// tests/e2e/foundation-58-agent-pipeline.test.mjs
// FOUNDATION-58 — FULL AGENT PIPELINE end-to-end (§18, §28 e2e). Over the REAL HTTP
// surface it drives: authenticated user -> AgentRun -> real CognitiveContext ->
// (real memory seam, honestly NOT_AVAILABLE on the volatile backend) -> real
// AgentProfile -> real objective -> deterministic proposed plan -> governance ->
// REAL multi-step governed execution WITH a data dependency -> observation ledger ->
// ExecutionProof -> verification -> AgentRun SUCCEEDED. No mock, no fabricated
// response, no fake agent.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

const SECRET = "f58-agent-e2e-secret";
const USERS = [
  { tenantId: "tenant-A", actorId: "opsA", passwordHash: hashCredential("pw-A"), scopes: ["agent:run", "memory:write", "memory:read"] },
];
const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

function mk(svc) {
  const base = () => `http://127.0.0.1:${svc.port}`;
  const send = async (method, path, payload, headers = {}, query = "") => {
    const res = await fetch(base() + path + query, { method, headers: { ...jsonHdr, ...headers }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const post = (p, payload, headers = {}) => send("POST", p, payload, headers);
  const token = async (tenant, actor, pw) => (await post("/api/auth/token", { tenantId: tenant, actorId: actor, password: pw })).body.token;
  return { post, token };
}

describe("FOUNDATION-58 — Full governed agent pipeline (E2E, in-memory backend)", () => {
  let svc, h, tA;

  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {} });
    h = mk(svc);
    tA = await h.token("tenant-A", "opsA", "pw-A");
    assert.ok(tA, "real bearer issued");
  });
  after(() => svc.server.close());

  it("E1 — write a memory, then the agent's CognitiveContext honestly reports the seam (volatile backend)", async () => {
    const m = await h.post("/api/memory", { type: "FACT", content: { text: "e2e-note" }, source: "manual", traceId: "e1-mem", createdAt: "2026-01-01T00:00:00.000Z" }, bearer(tA));
    assert.equal(m.status, 201, JSON.stringify(m.body));
    const ctx = await h.post("/api/cognitive/context", { request: "prepare", traceId: "e1-ctx" }, bearer(tA));
    assert.equal(ctx.status, 200);
    // Honesty gate: the memory seam must not be faked as durable on the volatile plane.
    assert.equal(ctx.body.context.memory.status, "NOT_AVAILABLE");
  });

  it("E2 — a real multi-step plan with a data dependency executes end-to-end and is verified", async () => {
    const profile = {
      profileId: "prof-chain",
      name: "Chain",
      purpose: "resolve a tenant identity then echo it",
      capabilities: ["system.read", "system.echo"],
      constraints: ["tenant-bound", "no-llm"],
      allowedTools: ["system.identity", "system.echo"],
      allowedScopes: [],
      riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
      autonomy: "BOUNDED",
      limits: { maxSteps: 3, maxCycles: 3, maxToolCalls: 3, maxDurationMs: 30000 },
      planTemplate: [
        { toolId: "system.identity", input: {} },
        { toolId: "system.echo", input: { message: "PENDING" }, dataRefs: [{ param: "message", ref: "$steps.step_1.output.tenantId" }] },
      ],
    };
    const r = await h.post("/api/agents/runs", { profile, objective: "resolve and echo the tenant", traceId: "e2-run" }, bearer(tA));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const b = r.body;
    assert.equal(b.status, "SUCCEEDED");
    assert.equal(b.run.steps.length, 2);
    assert.equal(b.run.steps[0].state, "COMPLETED");
    assert.equal(b.run.steps[1].state, "COMPLETED");
    // THE DATA DEPENDENCY REALLY RESOLVED: step_2 echoed step_1's tenant, not the template placeholder.
    assert.equal(b.run.steps[1].output.message, "tenant-A");
    assert.notEqual(b.run.steps[1].output.message, "PENDING");
    // §14 verification is evidence-based.
    assert.equal(b.run.verification.verified, true);
    assert.equal(b.run.verification.checks.allStepsCompleted, true);
    assert.equal(b.run.verification.checks.tenantMatch, true);
    // The observation ledger is journalled on the single EventStore via the governed loop.
    assert.ok(b.run.executionProof.eventTypes.includes("orchestration.observation"), "observations persisted on the canonical EventStore");
    assert.equal(b.run.provenance.noLlmUsed, true, "the whole pipeline ran with NO model call");
    assert.equal(b.response.status, "SUCCEEDED");
  });

  it("E3 — the same objective+context is a single durable governed run (idempotent replay of E2)", async () => {
    const profile = {
      profileId: "prof-chain",
      name: "Chain",
      purpose: "resolve a tenant identity then echo it",
      capabilities: ["system.read", "system.echo"],
      constraints: ["tenant-bound", "no-llm"],
      allowedTools: ["system.identity", "system.echo"],
      allowedScopes: [],
      riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
      autonomy: "BOUNDED",
      limits: { maxSteps: 3, maxCycles: 3, maxToolCalls: 3, maxDurationMs: 30000 },
      planTemplate: [
        { toolId: "system.identity", input: {} },
        { toolId: "system.echo", input: { message: "PENDING" }, dataRefs: [{ param: "message", ref: "$steps.step_1.output.tenantId" }] },
      ],
    };
    const body = { profile, objective: "e3-idempotent", traceId: "e3-run", idempotencyKey: "e3-key", assembledAt: null };
    const a = await h.post("/api/agents/runs", body, bearer(tA));
    const b = await h.post("/api/agents/runs", body, bearer(tA));
    assert.equal(a.status, 200);
    assert.equal(b.body.agentRunId, a.body.agentRunId);
    assert.equal(b.body.status, "SUCCEEDED");
    // the persisted run is a governed run record (recordType agentRun) on the single store.
    assert.equal(a.body.run.recordType, "agentRun");
  });
});

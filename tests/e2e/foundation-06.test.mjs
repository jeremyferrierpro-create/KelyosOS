// FOUNDATION-06 E2E — the deterministic TOOL PLANE + OPERATOR over real HTTP.
// Proves the mission §20 scenarios (F06-01..12) end to end, with ZERO LLM:
// discovery never executes; unknown/invalid/unpermitted calls are DENIED
// fail-closed; approval + idempotence + cancellation + failure coherence hold;
// and the AI gateway is never invoked. The primary NO-LLM witness is
// runtime.gateway.calls === 0; the external Ollama /api/ps check is PROVEN when
// reachable and UNKNOWN when offline. No server is installed or simulated.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)

let svc;
let strictSvc; // service whose identity is granted NO permissions (§15/§19)
const base = () => `http://127.0.0.1:${svc.port}`;
const ACTOR = "tenant-A";

async function post(path, payload) {
  const res = await fetch(base() + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}
async function get(path) {
  const res = await fetch(base() + path);
  return { status: res.status, body: await res.json() };
}
async function loadedModels() {
  try {
    const res = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return (await res.json()).models ?? null;
  } catch {
    return null;
  }
}
const runCount = async () => (await get("/api/health")).body.store.runs;

describe("FOUNDATION-06 E2E — tool plane + operator (no LLM)", () => {
  before(async () => {
    // FOUNDATION-35: tool-plane business suite (fresh-store counts/per-suite
    // isolation). NOT a PostgreSQL proof. Pin both services to a fresh in-memory
    // store so an ambient DATABASE_URL cannot flip them onto a shared live DB.
    svc = await startService(0, { env: deterministicEnv() });
    strictSvc = await startService(0, { env: deterministicEnv(), permissionResolver: () => [] });
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
    strictSvc.data.shutdown();
    strictSvc.server.close();
  });

  it("F06-01: clock.now -> tool selected -> run created -> execution -> event -> result -> proof", async () => {
    const res = await post("/api/application/execute", {
      input: "quelle heure est-il ?",
      context: { traceId: "trace-f06-01", actorId: ACTOR },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.toolId, "clock.now");
    assert.equal(res.body.execution, "deterministic");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    assert.ok(res.body.runId);
    // Proof assembled from persisted run + events, widened per §11.
    const p = res.body.proof;
    assert.ok(p, "proof present");
    assert.equal(p.runId, res.body.runId);
    assert.equal(p.toolId, "clock.now");
    assert.equal(p.status, "COMPLETED");
    assert.equal(p.finalized, true);
    assert.ok(p.createdAt && p.finishedAt, "persisted timestamps surface in the proof");
    assert.ok(p.eventTypes.includes("tool.completed"));
  });

  it("F06-02: discovery (list/get/schema) performs no execution", async () => {
    const beforeRuns = await runCount();
    const list = await get(`/api/tools?tenantId=${ACTOR}`);
    assert.equal(list.status, 200);
    assert.ok(list.body.tools.some((t) => t.id === "tool.get"));
    const one = await get(`/api/tools/clock.now?tenantId=${ACTOR}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.tool.riskClass, "L0");
    const schema = await get(`/api/tools/run.get/schema?tenantId=${ACTOR}`);
    assert.equal(schema.status, 200);
    assert.deepEqual(schema.body.schema.inputSchema.required, ["runId"]);
    assert.equal(await runCount(), beforeRuns, "discovery created no run");
  });

  it("F06-03: unknown tool -> DENY (fail closed, run recorded FAILED)", async () => {
    const res = await post("/api/tools/nope.tool/execute", { tenantId: ACTOR, traceId: "trace-f06-03", input: {} });
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, "UNKNOWN_TOOL");
    const run = await get(`/api/runs/${res.body.runId}?tenantId=${ACTOR}`);
    assert.equal(run.body.run.status, "FAILED");
  });

  it("F06-04: invalid input -> DENY", async () => {
    const res = await post("/api/tools/run.get/execute", { tenantId: ACTOR, traceId: "trace-f06-04", input: {} });
    assert.equal(res.status, 403);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, "INVALID_PARAMS");
    assert.equal((await get(`/api/runs/${res.body.runId}?tenantId=${ACTOR}`)).body.run.status, "FAILED");
  });

  it("F06-05: insufficient permission -> DENY (permission gate, before approval)", async () => {
    const strictBase = `http://127.0.0.1:${strictSvc.port}`;
    const res = await fetch(`${strictBase}/api/tools/billing.void_draft/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantId: ACTOR, traceId: "trace-f06-05", input: { draftId: "D-1" } }),
    });
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, "PERMISSION_DENIED");
    const run = await fetch(`${strictBase}/api/runs/${body.runId}?tenantId=${ACTOR}`).then((r) => r.json());
    assert.equal(run.run.status, "FAILED", "a permission denial still leaves a coherent run trace");
  });

  it("F06-06: approval-gated tool -> PENDING -> approve -> execute", async () => {
    const denied = await post("/api/application/execute", {
      input: "annule la facture F-12",
      context: { traceId: "trace-f06-06", actorId: ACTOR },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "APPROVAL_REQUIRED");
    assert.equal(denied.body.runId, null, "no business execution before approval");
    assert.ok(denied.body.approvalId);

    const resolved = await post(`/api/approvals/${denied.body.approvalId}/resolve`, {
      tenantId: ACTOR, traceId: "trace-f06-06", actorId: ACTOR, decision: "APPROVED",
    });
    assert.equal(resolved.body.approval.status, "APPROVED");

    const exec = await post("/api/application/execute", {
      input: "annule la facture F-12",
      context: { traceId: "trace-f06-06b", actorId: ACTOR, approvalId: denied.body.approvalId },
    });
    assert.equal(exec.status, 200);
    assert.equal(exec.body.ok, true);
    assert.equal(exec.body.toolId, "billing.void_draft");
  });

  it("F06-07: expired approval -> DENY", async () => {
    const appr = await svc.data.approvals.request(
      { tenantId: ACTOR, traceId: "trace-f06-07", actorId: ACTOR },
      { toolId: "billing.void_draft", actorId: ACTOR, ttlMs: -1 },
    );
    const res = await post("/api/application/execute", {
      input: "annule la facture F-12",
      context: { traceId: "trace-f06-07", actorId: ACTOR, approvalId: appr.approvalId },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, "APPROVAL_EXPIRED");
    assert.equal(res.body.runId, null);
  });

  it("F06-08: different tenant -> DENY (isolation)", async () => {
    const created = await post("/api/tools/clock.now/execute", { tenantId: ACTOR, traceId: "trace-f06-08", input: {} });
    assert.equal(created.body.ok, true);
    const denied = await get(`/api/runs/${created.body.runId}?tenantId=tenant-B&traceId=trace-f06-08x`);
    assert.equal(denied.status, 403);
    const crossTool = await post("/api/tools/run.get/execute", {
      tenantId: "tenant-B", traceId: "trace-f06-08b", input: { runId: created.body.runId },
    });
    assert.equal(crossTool.body.ok, false);
  });

  it("F06-09: idempotency retry -> no double mutation", async () => {
    const key = `f06-idem-${Date.now()}`;
    const before = await runCount();
    const first = await post("/api/application/execute", {
      input: "calcule 6 * 7", context: { traceId: "trace-f06-09", actorId: ACTOR, idempotencyKey: key },
    });
    const second = await post("/api/application/execute", {
      input: "calcule 6 * 7", context: { traceId: "trace-f06-09", actorId: ACTOR, idempotencyKey: key },
    });
    assert.equal(first.body.runId, second.body.runId, "same key maps to one run");
    assert.equal(second.body.replay, true);
    assert.equal(second.body.output.value, 42);
    assert.equal((await runCount()) - before, 1, "exactly one run created");
    // proof carries the idempotency key (§11)
    assert.equal(first.body.proof.idempotencyKey, key);
  });

  it("F06-10: failing tool -> run FAILED + coherent events", async () => {
    const res = await post("/api/tools/math.evaluate/execute", {
      tenantId: ACTOR, traceId: "trace-f06-10", input: { expression: "process.exit(1)" },
    });
    assert.equal(res.body.ok, false);
    const run = await get(`/api/runs/${res.body.runId}?tenantId=${ACTOR}`);
    assert.equal(run.body.run.status, "FAILED");
    const evts = await get(`/api/runs/${res.body.runId}/events?tenantId=${ACTOR}`);
    const types = evts.body.events.map((e) => e.type);
    assert.ok(types.includes("tool.started") && types.includes("tool.failed") && types.includes("run.failed"), "coherent failure trail");
    assert.ok(!types.includes("tool.completed"), "a failed tool never reports completion");
  });

  it("F06-11: cancel -> CANCELLED; STOP stays absent from the lifecycle", async () => {
    const ctx = { tenantId: ACTOR, traceId: "trace-f06-11" };
    const run = await svc.data.runs.create(ctx, { taskClass: "L0_DIRECT", toolName: "demo" });
    await svc.data.runs.queue(ctx, run.runId);
    await svc.data.runs.start(ctx, run.runId);
    const { status, body } = await post(`/api/runs/${run.runId}/cancel`, { tenantId: ACTOR, traceId: "trace-f06-11" });
    assert.equal(status, 200);
    assert.equal(body.run.status, "CANCELLED");
    const evts = await get(`/api/runs/${run.runId}/events?tenantId=${ACTOR}`);
    const types = evts.body.events.map((e) => e.type);
    assert.ok(types.includes("run.cancel_requested") && types.includes("run.cancelled"));
    assert.ok(!JSON.stringify(evts.body.events).includes("STOP"), "STOP is never a lifecycle event/state");
    // Cancelling a terminal run is an explicit refusal (invalid transition).
    const again = await post(`/api/runs/${run.runId}/cancel`, { tenantId: ACTOR, traceId: "trace-f06-11" });
    assert.equal(again.status, 400);
  });

  it("F06-12: NO-LLM — gateway.calls === 0; Ollama /api/ps unchanged (PROVEN/UNKNOWN)", async () => {
    assert.equal(svc.runtime.gateway.calls, 0, "primary proof: gateway never invoked");
    assert.equal(strictSvc.runtime.gateway.calls, 0);
    const models = await loadedModels();
    if (models === null) {
      console.log("\n  ⚠ NO-LLM external witness UNKNOWN: Ollama /api/ps offline; in-process proof stands.\n");
    } else {
      assert.equal(models.length, 0, "PROVEN: reachable Ollama has zero loaded models");
      console.log("\n  ✓ NO-LLM external witness PROVEN: Ollama reachable, 0 loaded models.\n");
    }
  });
});

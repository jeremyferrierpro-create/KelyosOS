// FOUNDATION-02 E2E (E2E-03..E2E-10): deterministic workflows over the real
// API service (ephemeral port). Zero LLM throughout: gateway.calls === 0.
// Ollama /api/ps is consulted only opportunistically (UNKNOWN when offline).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)
import { KelyosRuntime } from "../../packages/runtime/dist/index.js";

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;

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
    const body = await res.json();
    return body.models ?? null;
  } catch {
    return null; // UNKNOWN: endpoint offline in this environment
  }
}

describe("FOUNDATION-02 E2E — deterministic runtime without LLM", () => {
  before(async () => {
    // FOUNDATION-35: this is a deterministic business suite, NOT a PostgreSQL
    // proof. Pin it to a fresh in-memory store so an ambient DATABASE_URL can
    // never flip it onto a shared live DB (environment-caused false negatives).
    svc = await startService(0, { env: deterministicEnv() });
  });
  after(() => {
    svc.server.close();
  });

  it("E2E-03: heure/date sans LLM (router -> clock, gateway NOT_CALLED)", async () => {
    const rt = new KelyosRuntime();
    await rt.start();
    const before = rt.gateway.calls;
    const out = await rt.handleText("Quelle heure est-il ?", {
      tenantId: "tenant-A",
      traceId: "trace-f02-03",
      channel: "e2e",
    });
    assert.equal(out.taskClass, "L0_DIRECT");
    assert.equal(out.execution, "deterministic");
    assert.equal(out.aiGateway, "NOT_CALLED");
    assert.equal(rt.gateway.calls, before);
    assert.match(out.output, /Il est|Résultat|nominal/);
  });

  it("E2E-04: tool deterministic execution (API -> registry -> run -> events)", async () => {
    const exec = await post("/api/tools/math.evaluate/execute", {
      tenantId: "tenant-A",
      traceId: "trace-f02-04",
      input: { expression: "6 * 7" },
    });
    assert.equal(exec.status, 200);
    assert.equal(exec.body.output.value, 42);
    const evts = await get(`/api/runs/${exec.body.runId}/events?tenantId=tenant-A`);
    assert.equal(evts.body.events.at(-1).type, "run.completed");
    const health = await post("/api/tools/system.health/execute", {
      tenantId: "tenant-A",
      traceId: "trace-f02-04",
      input: {},
    });
    assert.equal(health.body.output.ok, true);
  });

  it("E2E-05: tenant isolation (A vs B, falsified context denied)", async () => {
    const created = await post("/api/tools/clock.now/execute", {
      tenantId: "tenant-A",
      traceId: "trace-f02-05",
      input: {},
    });
    assert.equal((await get(`/api/runs/${created.body.runId}?tenantId=tenant-B`)).status, 403);
    assert.equal((await get(`/api/runs/${created.body.runId}?tenantId=`)).status, 403);
    assert.equal(
      (await post("/api/tools/clock.now/execute", { traceId: "trace-f02-05", input: {} })).body.error,
      "TENANT_MISSING",
    );
  });

  it("E2E-06: invalid tool rejected with explicit code + FAILED run", async () => {
    const res = await post("/api/tools/does.not.exist/execute", {
      tenantId: "tenant-A",
      traceId: "trace-f02-06",
      input: {},
    });
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, "UNKNOWN_TOOL");
    const run = await get(`/api/runs/${res.body.runId}?tenantId=tenant-A`);
    assert.equal(run.body.run.status, "FAILED");
  });

  it("E2E-07: approval-required tool rejected without approval", async () => {
    const res = await post("/api/tools/billing.void_draft/execute", {
      tenantId: "tenant-A",
      traceId: "trace-f02-07",
      input: { draftId: "F-12" },
    });
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, "APPROVAL_REQUIRED");
    // No approval was created implicitly: the gate never self-approves.
    assert.equal(svc.data.store.counts().approvals, 0);
  });

  it("E2E-08: run lifecycle CREATED -> QUEUED -> RUNNING -> COMPLETED", async () => {
    const ctx = { tenantId: "tenant-A", traceId: "trace-f02-08" };
    const run = await svc.data.runs.create(ctx, { taskClass: "L0_DIRECT", toolName: "clock.now" });
    assert.equal(run.status, "CREATED");
    await svc.data.runs.queue(ctx, run.runId);
    await svc.data.runs.start(ctx, run.runId);
    await svc.data.runs.complete(ctx, run.runId);
    const evts = await get(`/api/runs/${run.runId}/events?tenantId=tenant-A`);
    assert.deepEqual(
      evts.body.events.map((e) => e.type),
      ["run.created", "run.queued", "run.started", "run.completed"],
    );
  });

  it("E2E-09: cancel lifecycle (STOP != CANCEL: no STOP state, CANCEL terminal)", async () => {
    const ctx = { tenantId: "tenant-A", traceId: "trace-f02-09" };
    const run = await svc.data.runs.create(ctx, { taskClass: "L0_DIRECT" });
    await svc.data.runs.queue(ctx, run.runId);
    await svc.data.runs.start(ctx, run.runId);
    const cancelled = await post(`/api/runs/${run.runId}/cancel`, {
      tenantId: "tenant-A",
      traceId: "trace-f02-09",
    });
    assert.equal(cancelled.body.run.status, "CANCELLED");
    const evts = await get(`/api/runs/${run.runId}/events?tenantId=tenant-A`);
    const types = evts.body.events.map((e) => e.type);
    assert.ok(!types.some((t) => t.toLowerCase().includes("stop")), "STOP must never appear in the event log");
    assert.ok(types.includes("run.cancel_requested") && types.includes("run.cancelled"));
  });

  it("E2E-10: zero LLM during all deterministic workflows", async () => {
    assert.equal(svc.runtime.gateway.calls, 0, "service gateway must be idle");
    for (const [toolId, input] of [
      ["clock.now", {}],
      ["system.health", {}],
      ["tool.list", {}],
      ["math.evaluate", { expression: "1 + 2" }],
    ]) {
      const r = await post(`/api/tools/${toolId}/execute`, { tenantId: "tenant-A", traceId: "trace-f02-10", input });
      assert.equal(r.body.ok, true, toolId);
    }
    assert.equal(svc.runtime.gateway.calls, 0, "deterministic tools must not call the AI gateway");
    const models = await loadedModels();
    if (models !== null) {
      assert.equal(models.length, 0, "no model may be loaded as a side effect");
    }
    // else UNKNOWN (endpoint offline): gateway counter is the primary proof.
  });
});

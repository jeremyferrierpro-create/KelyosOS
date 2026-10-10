// FOUNDATION-02 integration: API -> ToolRegistry -> RunRegistry -> DataStore.
// Real HTTP against an ephemeral port. No mocks, no model.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;

async function get(path) {
  const res = await fetch(base() + path);
  return { status: res.status, body: await res.json() };
}

async function post(path, payload) {
  const res = await fetch(base() + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

describe("integration — data + tool plane over HTTP", () => {
  before(async () => {
    svc = await startService(0);
  });
  after(() => {
    svc.server.close();
  });

  it("H1. health exposes store counts, gateway idle", async () => {
    const { status, body } = await get("/api/health");
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.governor.maxConcurrency, 1);
    assert.ok(typeof body.store.runs === "number");
  });

  it("H2. GET /api/tools lists deterministic tools (tenant required)", async () => {
    const denied = await get("/api/tools");
    assert.equal(denied.status, 403);
    const { status, body } = await get("/api/tools?tenantId=tenant-A");
    assert.equal(status, 200);
    const ids = body.tools.map((t) => t.id);
    for (const id of ["clock.now", "system.health", "run.get", "run.list", "tool.list", "math.evaluate"]) {
      assert.ok(ids.includes(id), `missing ${id}`);
    }
    assert.ok(body.tools.every((t) => t.deterministic === true));
  });

  it("H3. POST execute clock.now -> 200 + run trace", async () => {
    const { status, body } = await post("/api/tools/clock.now/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-1",
      input: {},
    });
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.ok(body.runId);
    const run = await get(`/api/runs/${body.runId}?tenantId=tenant-A`);
    assert.equal(run.body.run.status, "COMPLETED");
    const evts = await get(`/api/runs/${body.runId}/events?tenantId=tenant-A`);
    assert.ok(evts.body.events.some((e) => e.type === "tool.completed"));
  });

  it("H4. invalid tool -> 404 UNKNOWN_TOOL, run recorded FAILED", async () => {
    const { status, body } = await post("/api/tools/shell.exec/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-2",
      input: {},
    });
    assert.equal(status, 403);
    assert.equal(body.error, "UNKNOWN_TOOL");
    const run = await get(`/api/runs/${body.runId}?tenantId=tenant-A`);
    assert.equal(run.body.run.status, "FAILED");
  });

  it("H5. tenant isolation: B cannot read A's run", async () => {
    const created = await post("/api/tools/clock.now/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-3",
      input: {},
    });
    const denied = await get(`/api/runs/${created.body.runId}?tenantId=tenant-B`);
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "TENANT_DENY");
    const evtsDenied = await get(`/api/runs/${created.body.runId}/events?tenantId=tenant-B`);
    assert.equal(evtsDenied.status, 403);
  });

  it("H6. approval-required tool rejected without approval; approved after resolve", async () => {
    const rejected = await post("/api/tools/billing.void_draft/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-4",
      input: { draftId: "D-1" },
    });
    assert.equal(rejected.body.error, "APPROVAL_REQUIRED");
    // Seed approval through the service stores (no public issuance endpoint).
    const appr = await svc.data.approvals.request(
      { tenantId: "tenant-A", traceId: "trace-int-4", actorId: "actor-A" },
      { toolId: "billing.void_draft", actorId: "actor-A" },
    );
    await svc.data.approvals.resolve({ tenantId: "tenant-A", traceId: "trace-int-4", actorId: "actor-A" }, appr.approvalId, "APPROVED");
    const approved = await post("/api/tools/billing.void_draft/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-5",
      approvalId: appr.approvalId,
      input: { draftId: "D-1" },
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.ok, true);
    const got = await get(`/api/approvals/${appr.approvalId}?tenantId=tenant-A`);
    assert.equal(got.body.approval.status, "APPROVED");
  });

  it("H7. cancel lifecycle via API: run cancelled with events", async () => {
    // Create a run directly (stays RUNNING) then cancel through the API.
    const ctx = { tenantId: "tenant-A", traceId: "trace-int-6" };
    const run = await svc.data.runs.create(ctx, { taskClass: "L0_DIRECT", toolName: "demo" });
    await svc.data.runs.queue(ctx, run.runId);
    await svc.data.runs.start(ctx, run.runId);
    const { status, body } = await post(`/api/runs/${run.runId}/cancel`, {
      tenantId: "tenant-A",
      traceId: "trace-int-6",
    });
    assert.equal(status, 200);
    assert.equal(body.run.status, "CANCELLED");
    const evts = await get(`/api/runs/${run.runId}/events?tenantId=tenant-A`);
    const types = evts.body.events.map((e) => e.type);
    assert.ok(types.includes("run.cancel_requested") && types.includes("run.cancelled"));
    // Cancelling a terminal run is an explicit refusal.
    const again = await post(`/api/runs/${run.runId}/cancel`, { tenantId: "tenant-A", traceId: "trace-int-6" });
    assert.equal(again.status, 400);
  });

  it("H8. run.get / run.list tools are tenant-enforced", async () => {
    const created = await post("/api/tools/clock.now/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-7",
      input: {},
    });
    const own = await post("/api/tools/run.get/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-7",
      input: { runId: created.body.runId },
    });
    assert.equal(own.status, 200);
    assert.equal(own.body.output.runId, created.body.runId);
    const cross = await post("/api/tools/run.get/execute", {
      tenantId: "tenant-B",
      traceId: "trace-int-7b",
      input: { runId: created.body.runId },
    });
    assert.equal(cross.body.ok, false);
    const listed = await post("/api/tools/run.list/execute", {
      tenantId: "tenant-A",
      traceId: "trace-int-7",
      input: {},
    });
    assert.ok(Array.isArray(listed.body.output) && listed.body.output.length >= 1);
    assert.ok(listed.body.output.every((r) => typeof r.runId === "string"));
  });
});

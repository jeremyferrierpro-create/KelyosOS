// FOUNDATION-03 E2E (E2E-FOUNDATION-03-01..04 + NO-LLM proof, §2/§12/§15/§23).
// Proves the complete deterministic vertical slice over the real HTTP API on an
// ephemeral port: HTTP -> Intent -> Tool selection -> Policy -> Approval ->
// RunRegistry -> persistence -> EventStore -> Result -> Run completion -> Audit,
// with ZERO LLM. Runs over whichever backend the environment provides (memory
// here); the PostgreSQL backend is exercised by DATABASE-REAL when a server is
// reachable. Honest classification: the NO-LLM proof is PROVEN when Ollama is
// reachable with no models loaded, UNKNOWN when it is offline — never a fake.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)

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

// §15 NO-LLM external witness: query Ollama /api/ps. null => UNKNOWN (offline).
async function loadedModels() {
  try {
    const res = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const body = await res.json();
    return body.models ?? null;
  } catch {
    return null;
  }
}

describe("FOUNDATION-03 E2E — deterministic vertical slice (no LLM)", () => {
  before(async () => {
    // FOUNDATION-35: deterministic vertical slice, NOT a PostgreSQL proof. Pin to
    // a fresh in-memory store so an ambient DATABASE_URL cannot flip it onto a
    // shared live DB.
    svc = await startService(0, { env: deterministicEnv() });
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("E2E-FOUNDATION-03-01: goal -> intent -> tool -> run -> events -> COMPLETED", async () => {
    const res = await post("/api/runs", {
      tenantId: "tenant-A",
      traceId: "trace-f03-01",
      goal: "calcule 125 * 48",
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.tool, "math.evaluate", "deterministic tool selected from the goal");
    assert.equal(res.body.taskClass, "L0_DIRECT");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    assert.equal(res.body.output.value, 6000);

    const run = await get(`/api/runs/${res.body.runId}?tenantId=tenant-A`);
    assert.equal(run.status, 200);
    assert.equal(run.body.run.status, "COMPLETED");

    const evts = await get(`/api/runs/${res.body.runId}/events?tenantId=tenant-A`);
    const types = evts.body.events.map((e) => e.type);
    assert.deepEqual(types, [
      "run.created",
      "run.queued",
      "run.started",
      "tool.requested",
      "tool.started",
      "tool.completed",
      "run.completed",
    ]);
  });

  it("E2E-FOUNDATION-03-02: approval gate end-to-end (deny -> human resolve -> run)", async () => {
    const goal = "annule la facture F-12";
    const denied = await post("/api/runs", { tenantId: "tenant-A", traceId: "trace-f03-02", goal });
    assert.equal(denied.status, 403, "approval-gated tool is denied without approval");
    assert.equal(denied.body.error, "APPROVAL_REQUIRED");
    assert.equal(denied.body.tool, "billing.void_draft");

    // Human approval surface: request (PENDING) then resolve APPROVED over HTTP.
    const appr = await svc.data.approvals.request(
      { tenantId: "tenant-A", traceId: "trace-f03-02", actorId: "actor-A" },
      { toolId: "billing.void_draft", actorId: "actor-A" },
    );
    assert.equal(appr.status, "PENDING");
    const resolved = await post(`/api/approvals/${appr.approvalId}/resolve`, {
      tenantId: "tenant-A",
      traceId: "trace-f03-02",
      actorId: "actor-A",
      decision: "APPROVED",
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.approval.status, "APPROVED");

    const exec = await post("/api/tools/billing.void_draft/execute", {
      tenantId: "tenant-A",
      traceId: "trace-f03-02",
      actorId: "actor-A",
      approvalId: appr.approvalId,
      input: { draftId: "F-12" },
    });
    assert.equal(exec.status, 200);
    assert.equal(exec.body.output.voided, true);
    const run = await get(`/api/runs/${exec.body.runId}?tenantId=tenant-A`);
    assert.equal(run.body.run.status, "COMPLETED");
  });

  it("E2E-FOUNDATION-03-03: idempotence over HTTP — one key, one run, replayed result", async () => {
    const key = `f03-idem-${Date.now()}`;
    const first = await post("/api/runs", {
      tenantId: "tenant-A",
      traceId: "trace-f03-03",
      goal: "calcule 6 * 7",
      idempotencyKey: key,
    });
    const second = await post("/api/runs", {
      tenantId: "tenant-A",
      traceId: "trace-f03-03",
      goal: "calcule 6 * 7",
      idempotencyKey: key,
    });
    assert.equal(first.body.runId, second.body.runId, "same idempotencyKey maps to the same run");
    assert.equal(second.body.output.value, 42, "result replayed from persistence, not recomputed");
  });

  it("E2E-FOUNDATION-03-04: tenant isolation across the vertical slice", async () => {
    const created = await post("/api/runs", {
      tenantId: "tenant-A",
      traceId: "trace-f03-04",
      goal: "quelle heure est-il ?",
    });
    assert.equal(created.status, 200);
    assert.equal((await get(`/api/runs/${created.body.runId}?tenantId=tenant-B`)).status, 403);
    assert.equal((await get(`/api/runs/${created.body.runId}/events?tenantId=tenant-B`)).status, 403);
    // Unknown/non-deterministic goal => no fabricated plan (fail closed).
    const bogus = await post("/api/runs", {
      tenantId: "tenant-A",
      traceId: "trace-f03-04",
      goal: "explique-moi la théorie des cordes en détail",
    });
    assert.equal(bogus.status, 422);
    assert.equal(bogus.body.error, "NO_DETERMINISTIC_PLAN");
  });

  it("FOUNDATION-03-NO-LLM: zero AI gateway calls across the full slice (PROVEN/UNKNOWN)", async () => {
    assert.equal(svc.runtime.gateway.calls, 0, "primary proof: gateway never invoked");
    const health = await get("/api/health");
    assert.ok(["memory", "postgres"].includes(health.body.backend), "backend reported");
    assert.equal(health.body.boot.zeroModelAtBoot ?? !health.body.boot.modelLoaded, true);

    const models = await loadedModels();
    if (models === null) {
      console.log("\n  ⚠ NO-LLM external witness UNKNOWN: Ollama /api/ps offline in this environment.");
      console.log("    Primary in-process proof stands: gateway.calls === 0 across all slice runs.\n");
      // Honest classification: UNKNOWN for the external witness; NEVER assert PROVEN.
      assert.equal(svc.runtime.gateway.calls, 0, "gateway counter remains the authoritative NO-LLM proof");
    } else {
      assert.equal(models.length, 0, "PROVEN: reachable Ollama has zero loaded models");
      console.log("\n  ✓ NO-LLM external witness PROVEN: Ollama reachable, 0 loaded models.\n");
    }
  });
});

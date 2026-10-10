// FOUNDATION-05 E2E — Application Execution Core over real HTTP (§20/§21/§25).
// Positive + negative coverage of the deterministic Request -> Intent ->
// Application Action -> Tool -> Policy -> Approval -> Validation -> Execution
// -> Run -> Event -> Proof -> Response chain, with ZERO LLM. Honest NO-LLM
// witness: primary proof is runtime.gateway.calls === 0; the external Ollama
// /api/ps check is PROVEN when reachable (0 models) and UNKNOWN when offline.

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

const ACTOR = "tenant-A"; // default resolver maps identity -> its own tenant

describe("FOUNDATION-05 E2E — application execution core (no LLM)", () => {
  before(async () => {
    // FOUNDATION-35: idempotence/approval business suite with fresh-store
    // semantics (counts start at 0). NOT a PostgreSQL proof. Pin to a fresh
    // in-memory store so an ambient DATABASE_URL cannot pollute/couple it.
    svc = await startService(0, { env: deterministicEnv() });
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("F05-01: deterministic goal -> intent -> action -> tool -> run -> proof", async () => {
    const res = await post("/api/application/execute", {
      commandId: "cmd-f05-01",
      input: "calcule 125 * 48",
      context: { traceId: "trace-f05-01", actorId: ACTOR },
    });
    assert.equal(res.status, 200);
    const r = res.body;
    assert.equal(r.ok, true);
    assert.equal(r.taskClass, "L0_DIRECT");
    assert.equal(r.route, "CORE_TOOL");
    assert.equal(r.toolId, "math.evaluate");
    assert.equal(r.execution, "deterministic");
    assert.equal(r.aiGateway, "NOT_CALLED");
    assert.equal(r.output.value, 6000);
    assert.ok(r.runId);
    // Proof is derived from persisted run + events.
    assert.ok(r.proof, "execution proof present");
    assert.equal(r.proof.runId, r.runId);
    assert.equal(r.proof.finalized, true);
    assert.deepEqual(r.proof.eventTypes, [
      "run.created",
      "run.queued",
      "run.started",
      "tool.requested",
      "tool.started",
      "tool.completed",
      "run.completed",
    ]);
  });

  it("F05-02: proof matches the independently-read persisted event log", async () => {
    const res = await post("/api/application/execute", {
      input: "quelle heure est-il ?",
      context: { traceId: "trace-f05-02", actorId: ACTOR },
    });
    assert.equal(res.body.ok, true);
    const evts = await get(`/api/runs/${res.body.runId}/events?tenantId=${ACTOR}`);
    const persistedTypes = evts.body.events.map((e) => e.type);
    assert.deepEqual(res.body.proof.eventTypes, persistedTypes, "proof reflects storage, not memory");
    assert.deepEqual(res.body.proof.eventSeq, evts.body.events.map((e) => e.seq));
  });

  it("F05-03: approval gate — no implicit approval; executes only after human resolve", async () => {
    const denied = await post("/api/application/execute", {
      input: "annule la facture F-12",
      context: { traceId: "trace-f05-03", actorId: ACTOR },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.ok, false);
    assert.equal(denied.body.error, "APPROVAL_REQUIRED");
    assert.equal(denied.body.execution, "approval_required");
    assert.equal(denied.body.aiGateway, "NOT_CALLED");
    assert.equal(denied.body.runId, null, "no business execution before approval");
    assert.ok(denied.body.approvalId, "a pending approval was issued");

    const resolved = await post(`/api/approvals/${denied.body.approvalId}/resolve`, {
      tenantId: ACTOR,
      traceId: "trace-f05-03",
      actorId: ACTOR,
      decision: "APPROVED",
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.approval.status, "APPROVED");

    const exec = await post("/api/application/execute", {
      input: "annule la facture F-12",
      context: { traceId: "trace-f05-03b", actorId: ACTOR, approvalId: denied.body.approvalId },
    });
    assert.equal(exec.status, 200);
    assert.equal(exec.body.ok, true);
    assert.equal(exec.body.toolId, "billing.void_draft");
    assert.equal(exec.body.proof.finalized, true);
  });

  it("F05-04: idempotence — same key + same params replays one run", async () => {
    const key = `f05-idem-${Date.now()}`;
    const before = (await get("/api/health")).body.store.runs;
    const first = await post("/api/application/execute", {
      input: "calcule 6 * 7",
      context: { traceId: "trace-f05-04", actorId: ACTOR, idempotencyKey: key },
    });
    const second = await post("/api/application/execute", {
      input: "calcule 6 * 7",
      context: { traceId: "trace-f05-04", actorId: ACTOR, idempotencyKey: key },
    });
    assert.equal(first.body.ok, true);
    assert.equal(first.body.runId, second.body.runId, "same key maps to the same run");
    assert.equal(second.body.output.value, 42, "result replayed from persistence");
    assert.equal(second.body.replay, true, "second call flagged as replay");
    const after = (await get("/api/health")).body.store.runs;
    assert.equal(after - before, 1, "exactly one run created for the key");
  });

  it("F05-05: idempotence — same key + DIFFERENT params is an explicit conflict", async () => {
    const key = `f05-conflict-${Date.now()}`;
    const first = await post("/api/application/execute", {
      input: "calcule 6 * 7",
      context: { traceId: "trace-f05-05", actorId: ACTOR, idempotencyKey: key },
    });
    assert.equal(first.body.ok, true);
    const runsAfterFirst = (await get("/api/health")).body.store.runs;
    const conflict = await post("/api/application/execute", {
      input: "calcule 8 * 9",
      context: { traceId: "trace-f05-05", actorId: ACTOR, idempotencyKey: key },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.ok, false);
    assert.equal(conflict.body.error, "IDEMPOTENCY_CONFLICT");
    assert.equal(conflict.body.runId, null, "no execution on conflict");
    assert.equal((await get("/api/health")).body.store.runs, runsAfterFirst, "no extra run created");
    // The original result is untouched.
    const original = await get(`/api/runs/${first.body.runId}?tenantId=${ACTOR}`);
    assert.equal(original.body.run.result.value, 42);
  });

  it("F05-06: idempotence — DIFFERENT keys, same params produce two distinct runs", async () => {
    const ts = Date.now();
    const a = await post("/api/application/execute", {
      input: "calcule 2 * 3",
      context: { traceId: "trace-f05-06a", actorId: ACTOR, idempotencyKey: `k-a-${ts}` },
    });
    const b = await post("/api/application/execute", {
      input: "calcule 2 * 3",
      context: { traceId: "trace-f05-06b", actorId: ACTOR, idempotencyKey: `k-b-${ts}` },
    });
    assert.equal(a.body.ok, true);
    assert.equal(b.body.ok, true);
    assert.notEqual(a.body.runId, b.body.runId);
    assert.equal(b.body.replay, undefined);
  });

  it("F05-07: server-controlled tenant (§16) — identity required, client tenant ignored", async () => {
    const noActor = await post("/api/application/execute", {
      input: "calcule 1 + 1",
      context: { traceId: "trace-f05-07" },
    });
    assert.equal(noActor.status, 401);
    assert.equal(noActor.body.error, "UNAUTHORIZED");

    // A client-supplied tenantId is never trusted: identity maps to its own tenant.
    const smuggled = await post("/api/application/execute", {
      input: "calcule 1 + 1",
      context: { traceId: "trace-f05-07b", actorId: ACTOR, tenantId: "evil-tenant" },
    });
    assert.equal(smuggled.body.tenantId, ACTOR, "tenant is server-assigned, not client-supplied");
  });

  it("F05-08: CLARIFY is a valid non-error outcome with no model call", async () => {
    const res = await post("/api/application/execute", {
      input: "oui",
      context: { traceId: "trace-f05-08", actorId: ACTOR },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.execution, "clarify");
    assert.equal(res.body.error, undefined, "a clarify is a valid outcome, not an error");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    assert.equal(res.body.runId, null);
  });

  it("F05-09: model-requiring request is refused, never served by a model (§4)", async () => {
    const res = await post("/api/application/execute", {
      input: "analyse et résume ce long rapport financier en détail",
      context: { traceId: "trace-f05-09", actorId: ACTOR },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.aiGateway, "NOT_CALLED", "NO-LLM-first: no model called");
    assert.equal(svc.runtime.gateway.calls, 0, "gateway counter proves no model call");
  });

  it("F05-10: invalid input is rejected fail-closed (§12)", async () => {
    const empty = await post("/api/application/execute", {
      input: "",
      context: { traceId: "trace-f05-10", actorId: ACTOR },
    });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error, "INVALID_INPUT");
  });

  it("F05-11: cross-tenant proof is unreadable by another identity (§16)", async () => {
    const mine = await post("/api/application/execute", {
      input: "calcule 3 * 3",
      context: { traceId: "trace-f05-11", actorId: "tenant-A" },
    });
    assert.equal(mine.body.ok, true);
    const other = await get(`/api/runs/${mine.body.runId}?tenantId=tenant-B&traceId=trace-f05-11x`);
    assert.equal(other.status, 403);
  });

  it("F05-12: concurrent same-key commands create exactly one run (§17)", async () => {
    const key = `f05-conc-${Date.now()}`;
    const before = (await get("/api/health")).body.store.runs;
    const results = await Promise.all([
      post("/api/application/execute", { input: "calcule 5 * 5", context: { traceId: "trace-f05-12a", actorId: ACTOR, idempotencyKey: key } }),
      post("/api/application/execute", { input: "calcule 5 * 5", context: { traceId: "trace-f05-12b", actorId: ACTOR, idempotencyKey: key } }),
    ]);
    const okCount = results.filter((r) => r.body.runId).length;
    assert.ok(okCount >= 1, "at least one execution succeeded");
    const distinctRunIds = new Set(results.map((r) => r.body.runId).filter(Boolean));
    assert.equal(distinctRunIds.size, 1, "both commands resolve to the single idempotent run");
    assert.equal((await get("/api/health")).body.store.runs - before, 1, "exactly one run created");
  });

  it("FOUNDATION-05-NO-LLM: zero AI gateway calls across the whole chain (PROVEN/UNKNOWN)", async () => {
    assert.equal(svc.runtime.gateway.calls, 0, "primary proof: gateway never invoked");
    const models = await loadedModels();
    if (models === null) {
      console.log("\n  ⚠ NO-LLM external witness UNKNOWN: Ollama /api/ps offline; in-process proof stands.\n");
      assert.equal(svc.runtime.gateway.calls, 0);
    } else {
      assert.equal(models.length, 0, "PROVEN: reachable Ollama has zero loaded models");
      console.log("\n  ✓ NO-LLM external witness PROVEN: Ollama reachable, 0 loaded models.\n");
    }
  });
});

// FOUNDATION-08 E2E — MODEL LIFECYCLE + CONTROLLED LOCAL INFERENCE over real HTTP.
// Proves the mission §16 ZERO-MODEL-AT-BOOT invariant and the honest §18/§25
// behaviour of the controlled inference plane against the REAL backend.
//   F08-01  zero model at boot (no resident model, gateway untouched)
//   F08-08  real inference is reported HONESTLY: with no CERTIFIED model
//           installed the result is BLOCKED (MODEL_NOT_INSTALLED /
//           OLLAMA_UNAVAILABLE) and the gateway inference frontier is NEVER
//           called — this is NOT a fake pass. If, and only if, a CERTIFIED chat
//           model is actually installed, a single real controlled inference is
//           allowed and measured (§19).
//   F08-03  a CANDIDATE is DENIED fail-closed (no run, no gateway call)
//   F08-10  a missing tenant is DENIED before any run is created
//   F08-15  regression: the F07 demand plane still yields NOT_CALLED
// Nothing here installs, downloads or starts a model/server. The external
// Ollama check is PROVEN when reachable and UNKNOWN when offline.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;
const CTX = { tenantId: "tenant-A", traceId: "trace-f08" };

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
// External witness: installed model names reported by Ollama /api/tags.
// null => not reachable (UNKNOWN); array => reachable (possibly empty) PROVEN.
async function installedTags() {
  try {
    const res = await fetch("http://localhost:11434/api/tags", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return ((await res.json()).models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}

function infer(overrides = {}) {
  return {
    ...CTX,
    runId: "run-f08-infer",
    modelId: "lfm2.5-2.6b-q4_k_m",
    prompt: "Réponds uniquement par : KELYOS_OK",
    task: "chat",
    dataClass: "INTERNAL",
    ...overrides,
  };
}

describe("FOUNDATION-08 E2E — controlled local inference plane", () => {
  before(async () => {
    // FOUNDATION-35: controlled-inference honesty suite. Its store need is a
    // FRESH per-suite store, NOT PostgreSQL; the real provider (Ollama) is
    // DB-independent. Pin to in-memory so an ambient DATABASE_URL cannot flip it.
    svc = await startService(0, { env: deterministicEnv() });
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("F08-01: zero model at boot — no resident model, gateway never called", async () => {
    const h = await get("/api/health");
    assert.equal(h.status, 200);
    assert.equal(h.body.boot.zeroModelAtBoot, true);
    assert.equal(h.body.boot.modelsLoaded.length, 0, "boot reports no resident model");
    assert.equal(h.body.boot.gatewayCallsAtBoot, 0, "gateway untouched at boot");
    const st = await get("/api/ai/state");
    assert.equal(st.body.gatewayCalls, 0, "no inference frontier call at boot");
    assert.equal(st.body.reservation.concurrency, 0, "single slot free at boot");
    assert.equal(st.body.reservation.maxConcurrency, 1, "MAX_LOCAL_AI_CONCURRENCY = 1");
    // Read-only discovery never claims a model is resident.
    const models = await get("/api/ai/models");
    assert.equal(models.status, 200);
    assert.ok(Array.isArray(models.body.installed), "installed is an array (possibly empty)");
    assert.ok(models.body.models.every((m) => typeof m.certified === "boolean"));
    // External witness (UNKNOWN when offline; we never upgrade UNKNOWN to PASS).
    const tags = await installedTags();
    if (tags !== null) {
      // Ollama reachable: the server must not have loaded anything itself.
      const loaded = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
      assert.equal((loaded.models ?? []).length, 0, "Ollama confirms the server loaded no model at boot");
    }
  });

  it("F08-08: controlled inference is honest — BLOCKED without a real model, never a fake pass", async () => {
    const before = (await get("/api/ai/state")).body.gatewayCalls;
    const res = await post("/api/ai/infer", infer());
    const tags = await installedTags();
    const certifiedInstalled =
      tags !== null &&
      tags.some((n) => n === "lfm2.5-2.6b-q4_k_m" || n.split(":")[0] === "lfm2.5-2.6b-q4_k_m");

    if (!certifiedInstalled) {
      // Current environment (Ollama up, 0 CERTIFIED installed) or offline:
      // honest BLOCKED BEFORE the gateway inference frontier is ever touched.
      assert.equal(res.status, 503, "no model => 503 BLOCKED");
      assert.equal(res.body.ok, false);
      assert.equal(res.body.status, "BLOCKED");
      assert.ok(
        ["MODEL_NOT_INSTALLED", "OLLAMA_UNAVAILABLE"].includes(res.body.error),
        `expected an honest blocked reason, got ${res.body.error}`,
      );
      assert.equal(res.body.aiGateway, "NOT_CALLED");
      assert.equal(res.body.proof.status, "FAILED");
      const after = (await get("/api/ai/state")).body.gatewayCalls;
      assert.equal(after, before, "blocked path never increments gateway inference calls");
    } else {
      // A real CERTIFIED chat model is installed: exactly ONE real inference (§19).
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.status, "OK");
      assert.equal(res.body.aiGateway, "CALLED");
      assert.equal(typeof res.body.durationMs, "number");
      const after = (await get("/api/ai/state")).body.gatewayCalls;
      assert.equal(after, before + 1, "exactly one real gateway inference");
    }
  });

  it("F08-03: a CANDIDATE model is DENIED fail-closed (no run, no gateway call)", async () => {
    const before = (await get("/api/ai/state")).body.gatewayCalls;
    const res = await post("/api/ai/infer", infer({ runId: "run-f08-cand", modelId: "llama3.1:8b" }));
    assert.equal(res.status, 403);
    assert.equal(res.body.status, "DENIED");
    assert.equal(res.body.error, "MODEL_NOT_CERTIFIED");
    assert.equal(res.body.runId, null, "denied before any run is created");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    const after = (await get("/api/ai/state")).body.gatewayCalls;
    assert.equal(after, before, "candidate denial never calls the gateway");
  });

  it("F08-10: a missing tenant is DENIED before any run is created", async () => {
    const res = await post("/api/ai/infer", infer({ tenantId: "" }));
    assert.equal(res.status, 403);
    assert.equal(res.body.status, "DENIED");
    assert.equal(res.body.error, "TENANT_MISSING");
    assert.equal(res.body.runId, null);
    assert.equal(res.body.proof, null);
  });

  it("F08 §11: the raw prompt never leaks back in the response body", async () => {
    const res = await post("/api/ai/infer", infer({ runId: "run-f08-redact", prompt: "SECRET-PROMPT-DO-NOT-LEAK" }));
    const serialized = JSON.stringify(res.body);
    assert.ok(!serialized.includes("SECRET-PROMPT-DO-NOT-LEAK"), "prompt must not be echoed");
  });

  it("F08-15: regression — the F07 demand plane still yields aiGateway NOT_CALLED", async () => {
    const res = await post("/api/ai/demand", {
      ...CTX,
      runId: "run-f08-reg",
      capability: "summarize",
      requestedLevel: "L2_LOCAL_AI",
      reason: "user request",
      inputClass: "INTERNAL",
      outputClass: "INTERNAL",
      sensitivity: "LOW",
      latencyClass: "standard",
      externalAllowed: false,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    assert.equal(res.body.reservation.outcome, "RESERVED");
    const st = await get("/api/ai/state");
    assert.equal(st.body.gatewayCalls, 0, "demand plane still never calls the gateway after F08");
  });
});

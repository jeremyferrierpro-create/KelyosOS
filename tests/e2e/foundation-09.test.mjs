// FOUNDATION-09 E2E — OLLAMA-REAL suite.
// Exercises the REAL governed inference plane against the LIVE backend. The
// composition root wires the production runtime to the REAL OllamaProvider
// (no injected stub) — this suite proves it and reports the outcome HONESTLY:
//   - Ollama unavailable            => BLOCKED (OLLAMA_UNAVAILABLE) — not a FAIL, not a PASS
//   - Ollama up, 0 certified model   => BLOCKED (MODEL_NOT_INSTALLED), gateway frontier NOT_CALLED
//   - Ollama up + certified present  => ONE real measured inference (PROVEN / MEASURED)
// Nothing here installs, pulls or starts Ollama/models. BLOCKED != FAIL and
// BLOCKED != PASS (mission PHASE 10). The zero-model-at-boot invariant is proven
// before any explicit request (mission PHASE 14).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;
const CTX = { tenantId: "tenant-OLLAMA-REAL", traceId: "trace-f09" };
const CERT_CHAT = "lfm2.5-2.6b-q4_k_m";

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
// Independent external witness of the LIVE backend. null => UNKNOWN (offline).
async function installedTags() {
  try {
    const res = await fetch("http://localhost:11434/api/tags", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return ((await res.json()).models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}
async function residentModels() {
  try {
    const res = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return ((await res.json()).models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}

function infer(overrides = {}) {
  return {
    ...CTX,
    runId: "run-f09-infer",
    modelId: CERT_CHAT,
    prompt: "Réponds uniquement par : KELYOS_OK",
    task: "chat",
    dataClass: "INTERNAL",
    ...overrides,
  };
}

describe("OLLAMA-REAL — FOUNDATION-09 real local model provider", () => {
  before(async () => {
    // FOUNDATION-35: OLLAMA-REAL suite — depends on the real provider (Ollama),
    // NOT on PostgreSQL. Pin the store to a fresh in-memory backend so an ambient
    // DATABASE_URL cannot flip it onto a shared live DB (false negatives).
    svc = await startService(0, { env: deterministicEnv() });
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("F09-Z1: the runtime is wired to the REAL Ollama provider (never a stub)", async () => {
    const st = await get("/api/ai/state");
    assert.equal(st.status, 200);
    assert.equal(st.body.provider, "ollama", "production default provider must be the real OllamaProvider");
  });

  it("F09-Z2: ZERO MODEL AT BOOT — real provider is wired but loads nothing", async () => {
    const h = await get("/api/health");
    assert.equal(h.body.boot.zeroModelAtBoot, true);
    assert.equal(h.body.boot.modelsLoaded.length, 0, "boot reports no resident model");
    assert.equal(h.body.boot.gatewayCallsAtBoot, 0, "boot never touches the inference frontier");
    const st = await get("/api/ai/state");
    assert.equal(st.body.gatewayCalls, 0, "no real inference at boot");
    // External witness: if Ollama is up, the server loaded nothing itself.
    const resident = await residentModels();
    if (resident !== null) {
      assert.equal(resident.length, 0, "Ollama confirms the server loaded no model at boot");
    }
  });

  it("F09-R1: real inference is HONEST — BLOCKED without a live model, MEASURED with one", async () => {
    const before = (await get("/api/ai/state")).body.gatewayCalls;
    const res = await post("/api/ai/infer", infer());
    const tags = await installedTags();
    const certifiedInstalled =
      tags !== null && tags.some((n) => n === CERT_CHAT || n.split(":")[0] === CERT_CHAT);

    if (!certifiedInstalled) {
      // Honest BLOCKED: the real provider's status gate refused BEFORE inference.
      assert.equal(res.status, 503, "no live certified model => 503 BLOCKED");
      assert.equal(res.body.ok, false);
      assert.equal(res.body.status, "BLOCKED");
      assert.ok(
        ["MODEL_NOT_INSTALLED", "OLLAMA_UNAVAILABLE", "PROVIDER_SERVER_ERROR", "PROVIDER_HTTP_ERROR"].includes(res.body.error),
        `expected an honest blocked reason, got ${res.body.error}`,
      );
      assert.equal(res.body.aiGateway, "NOT_CALLED", "the frontier is never reached when the model is absent");
      const after = (await get("/api/ai/state")).body.gatewayCalls;
      assert.equal(after, before, "blocked path never increments gateway inference calls");
      // BLOCKED must not masquerade as a fabricated answer.
      assert.equal(res.body.output, null, "no synthetic output on a blocked path");
    } else {
      // A real CERTIFIED chat model is installed: exactly ONE measured inference.
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.status, "OK");
      assert.equal(res.body.aiGateway, "CALLED");
      assert.equal(res.body.provider, "ollama", "success is attributed to the real provider");
      assert.equal(typeof res.body.output, "string");
      assert.ok(res.body.output.length > 0, "a real model produced real text");
      assert.equal(typeof res.body.durationMs, "number");
      const after = (await get("/api/ai/state")).body.gatewayCalls;
      assert.equal(after, before + 1, "exactly one real gateway inference");
    }
  });

  it("F09-R2: fail-closed governance still gates a CANDIDATE before the real provider", async () => {
    const before = (await get("/api/ai/state")).body.gatewayCalls;
    const res = await post("/api/ai/infer", infer({ runId: "run-f09-cand", modelId: "llama3.1:8b" }));
    assert.equal(res.status, 403);
    assert.equal(res.body.status, "DENIED");
    assert.equal(res.body.error, "MODEL_NOT_CERTIFIED");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    const after = (await get("/api/ai/state")).body.gatewayCalls;
    assert.equal(after, before, "a denied model never reaches the real provider");
  });

  it("F09-R3: the transient prompt never leaks into the response", async () => {
    const res = await post("/api/ai/infer", infer({ runId: "run-f09-redact", prompt: "SECRET-PROMPT-DO-NOT-LEAK" }));
    assert.ok(!JSON.stringify(res.body).includes("SECRET-PROMPT-DO-NOT-LEAK"), "prompt must not be echoed");
  });

  it("F09-R4: regression — the F07 demand plane is still aiGateway NOT_CALLED (NO-LLM-FIRST)", async () => {
    const res = await post("/api/ai/demand", {
      ...CTX,
      runId: "run-f09-reg",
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
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    const st = await get("/api/ai/state");
    assert.equal(st.body.gatewayCalls, 0, "the demand plane never calls the gateway after F09");
  });
});

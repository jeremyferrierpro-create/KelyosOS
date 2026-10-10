// FOUNDATION-16 integration — REAL OLLAMA ENVIRONMENT MEASUREMENT (§13/§14).
// This suite performs REAL reads against the local Ollama backend through the
// SINGLE frontier (real OllamaProvider behind AIGateway). It NEVER installs,
// pulls or starts a model, and NEVER simulates a PASS:
//   - Ollama unreachable          => honest BLOCKED (OLLAMA_UNAVAILABLE)
//   - reachable, no CERTIFIED model installed => honest BLOCKED (MODEL_NOT_INSTALLED)
//   - reachable + CERTIFIED model installed   => exactly ONE real controlled inference
// BLOCKED != FAIL: a blocked real-inference test still passes because the
// HONESTY of the verdict is what is certified here, not the inference itself.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AIGateway, ResourceGovernor, ModelReservationLedger, OllamaProvider, isCertified, isLocalAllowed } from "../../packages/governor/dist/index.js";
import { DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";
import { runControlledInference } from "../../services/api/dist/inference-engine.js";
import { newInferenceId } from "../../packages/contracts/dist/index.js";

const CANDIDATE_CHAT = "qwen3:0.6b"; // CANDIDATE + localAllowed — never certification-gated through

/** The registry-certified, locally-admissible chat models (F01 registry:
 *  lfm2.5-2.6b-q4_k_m is the CERTIFIED_DEFAULT chat model). */
const CERTIFIED_LOCAL_CHAT = ["lfm2.5-2.6b-q4_k_m"];

describe("F16 §13 real Ollama environment — MEASURED, never simulated", () => {
  const provider = new OllamaProvider(); // real transport, fixed loopback endpoint

  it("probe (GET /api/tags) is a real read through the provider, never a stub", async () => {
    const installed = await provider.discover();
    assert.ok(Array.isArray(installed), "discover returns a real list (empty when unreachable — honest)");
  });

  it("the candidate chat model is certification-gated BEFORE any provider call", async () => {
    // §5/§13: even if a CANDIDATE were installed, runControlledInference must
    // DENY it: only CERTIFIED models pass Gate 1. No provider call happens.
    const store = new DataStore();
    const governor = new ResourceGovernor();
    const gateway = new AIGateway(governor, provider);
    const res = await runControlledInference(
      { store, runs: new RunRegistry(store), events: new EventStore(store), governor, ledger: new ModelReservationLedger(), gateway },
      {
        inferenceId: newInferenceId(),
        tenantId: "tenant-f16-real",
        runId: "run-f16-candidate",
        traceId: "trace-f16-real",
        modelId: CANDIDATE_CHAT,
        prompt: "bonjour",
      },
    );
    assert.equal(res.status, "DENIED");
    assert.equal(res.error, "MODEL_NOT_CERTIFIED");
    assert.equal(res.aiGateway, "NOT_CALLED");
    assert.equal(isCertified(CANDIDATE_CHAT), false, "sanity: the candidate is not certified");
    assert.equal(isLocalAllowed(CANDIDATE_CHAT), true, "sanity: certification is orthogonal to resource admission");
  });

  it("against the REAL backend: one governed attempt on the certified model — outcome reported honestly", async () => {
    const installed = await provider.discover();
    const certifiedPresent = CERTIFIED_LOCAL_CHAT.some((m) => installed.includes(m));
    const store = new DataStore();
    const governor = new ResourceGovernor();
    const gateway = new AIGateway(governor, provider); // REAL provider, no injection
    const before = gateway.calls;
    const res = await runControlledInference(
      { store, runs: new RunRegistry(store), events: new EventStore(store), governor, ledger: new ModelReservationLedger(), gateway },
      {
        inferenceId: newInferenceId(),
        tenantId: "tenant-f16-real",
        runId: "run-f16-certified",
        traceId: "trace-f16-real",
        modelId: CERTIFIED_LOCAL_CHAT[0],
        prompt: "Say OK.",
      },
    );
    if (!certifiedPresent) {
      // Current measured environment: Ollama up, 0 models installed. The run
      // must BLOCK at the availability gate WITHOUT ever touching inference.
      assert.equal(res.status, "BLOCKED", "no certified model => honest BLOCKED, never a fake OK");
      assert.ok(["MODEL_NOT_INSTALLED", "OLLAMA_UNAVAILABLE"].includes(res.error), `honest reason, got ${res.error}`);
      assert.equal(res.aiGateway, "NOT_CALLED");
      assert.equal(gateway.calls, before, "the inference frontier was never incremented");
    } else {
      // A certified model really exists => exactly ONE real inference is allowed.
      assert.equal(gateway.calls, before + 1, "exactly one real governed inference");
      assert.ok(["OK", "BLOCKED"].includes(res.status), "real outcome, pass or honest block");
    }
  });
});

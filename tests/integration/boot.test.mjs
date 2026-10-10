import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KelyosRuntime } from "../../packages/runtime/dist/index.js";
import { AIGateway, ResourceGovernor } from "../../packages/governor/dist/index.js";
import { newRequestId } from "../../packages/contracts/dist/index.js";

async function endpointState() {
  const res = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
  assert.equal(res.ok, true, "local model endpoint must be reachable (real check, no mock)");
  const body = await res.json();
  return Array.isArray(body.models) ? body.models : [];
}

describe("integration — real endpoint, no model required", () => {
  it("KelyOS start => endpoint reachable, zero model loaded, zero gateway calls", async () => {
    const before = await endpointState();
    assert.equal(before.length, 0, `expected no loaded model, saw ${JSON.stringify(before)}`);

    const rt = new KelyosRuntime();
    const boot = await rt.start();

    assert.equal(boot.modelEndpointReachable, true);
    assert.deepEqual(boot.modelsLoaded, []);
    assert.equal(boot.zeroModelAtBoot, true);
    assert.equal(boot.gatewayCallsAtBoot, 0);
    assert.equal(boot.llmGenerateCallsAtBoot, 0);

    const after = await endpointState();
    assert.equal(after.length, 0, "boot must not load any model");
  });

  it("controlled AIRequest via Gateway -> Governor (stub provider, no real inference)", async () => {
    const governor = new ResourceGovernor();
    let stubCalls = 0;
    const stub = {
      id: "stub-provider",
      capabilities: ["chat"],
      async infer() {
        stubCalls += 1;
        return { ok: true, outputRef: "stub:ok" };
      },
    };
    const gateway = new AIGateway(governor, stub);
    const aiRequest = {
      tenantId: "tenant-test",
      traceId: "trace-integration-1",
      requestId: newRequestId("aireq"),
      task: "chat",
      modelId: "lfm2.5-2.6b-q4_k_m",
      priority: "operator-plan",
      timeoutMs: 60000,
      idempotencyKey: newRequestId("idem"),
      dataClass: "INTERNAL",
    };
    const res = await gateway.request(aiRequest, "L2_LOCAL_AI");
    assert.equal(res.verdict.verdict, "ALLOW");
    assert.equal(res.ok, true);
    assert.equal(stubCalls, 1);
    assert.equal(gateway.calls, 1);
    assert.equal(governor.getState().activeCount, 0, "slot released after call (unload semantics)");
    assert.ok(res.record.traceId && res.record.governorVerdict === "ALLOW");
  });
});

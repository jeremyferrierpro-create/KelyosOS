import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ResourceGovernor } from "../../packages/governor/dist/governor.js";
import { newRequestId } from "../../packages/contracts/dist/index.js";

const CTX = { tenantId: "tenant-test", traceId: "trace-test" };

function aiRequest(overrides = {}) {
  return {
    ...CTX,
    requestId: newRequestId("aireq"),
    task: "chat",
    modelId: "lfm2.5-2.6b-q4_k_m",
    priority: "operator-plan",
    timeoutMs: 60000,
    idempotencyKey: newRequestId("idem"),
    dataClass: "INTERNAL",
    ...overrides,
  };
}

describe("governor — ALLOW / DENY / DEFER / FALLBACK_EXTERNAL, concurrency 1", () => {
  it("6. Governor ALLOW: free slot + certified model", () => {
    const g = new ResourceGovernor();
    const v = g.decide({ aiRequest: aiRequest(), taskClass: "L2_LOCAL_AI" });
    assert.equal(v.verdict, "ALLOW");
    assert.equal(g.getState().activeCount, 1);
    assert.equal(g.getState().residentModel, "lfm2.5-2.6b-q4_k_m");
  });

  it("7. Governor DENY: forbidden local model (llama3.1:8b) without opt-in", () => {
    const g = new ResourceGovernor();
    const v = g.decide({ aiRequest: aiRequest({ modelId: "llama3.1:8b" }), taskClass: "L2_LOCAL_AI" });
    assert.equal(v.verdict, "DENY");
    assert.match(v.reason, /MODEL_FORBIDDEN_LOCAL|MODEL_EXTERNAL_ONLY|MODEL_EXCEEDS_VRAM_CAP/);
  });

  it("8. Governor DEFER: slot busy => queued, never forced", () => {
    const g = new ResourceGovernor();
    const first = g.decide({ aiRequest: aiRequest(), taskClass: "L2_LOCAL_AI" });
    assert.equal(first.verdict, "ALLOW");
    const second = g.decide({ aiRequest: aiRequest(), taskClass: "L2_LOCAL_AI" });
    assert.equal(second.verdict, "DEFER");
    assert.equal(typeof second.queuePos, "number");
  });

  it("9. Governor FALLBACK_EXTERNAL: L3 with opt-in + redacted + public", () => {
    const g = new ResourceGovernor();
    const v = g.decide({
      aiRequest: aiRequest({ dataClass: "PUBLIC", allowCloudFallback: true, explicitOptIn: true, redacted: true }),
      taskClass: "L3_EXTERNAL_AI",
    });
    assert.equal(v.verdict, "FALLBACK_EXTERNAL");
  });

  it("9b. Governor DENY: L3 without opt-in (fail-closed, no silent cloud)", () => {
    const g = new ResourceGovernor();
    const v = g.decide({ aiRequest: aiRequest(), taskClass: "L3_EXTERNAL_AI" });
    assert.equal(v.verdict, "DENY");
  });

  it("10. concurrency = 1: state caps enforced", () => {
    const g = new ResourceGovernor();
    const s = g.getState();
    assert.equal(s.maxConcurrency, 1);
    assert.equal(s.maxLoadedModels, 1);
    g.decide({ aiRequest: aiRequest(), taskClass: "L2_LOCAL_AI" });
    assert.equal(g.getState().activeCount, 1);
  });

  it("11. different model while busy => DEFER (exclusive swap, never parallel)", () => {
    const g = new ResourceGovernor();
    g.decide({ aiRequest: aiRequest({ modelId: "lfm2.5-2.6b-q4_k_m" }), taskClass: "L2_LOCAL_AI" });
    const v = g.decide({ aiRequest: aiRequest({ modelId: "nomic-embed-text" }), taskClass: "L2_LOCAL_AI" });
    assert.ok(v.verdict === "DEFER" || v.verdict === "DENY", `got ${v.verdict}`);
    assert.equal(g.getState().activeCount, 1);
  });

  it("12. tenant missing => DENY", () => {
    const g = new ResourceGovernor();
    const bad = aiRequest({ tenantId: "" });
    const v = g.decide({ aiRequest: bad, taskClass: "L2_LOCAL_AI" });
    assert.equal(v.verdict, "DENY");
    assert.equal(v.reason, "TENANT_MISSING");
  });

  it("13. traceId missing => DENY", () => {
    const g = new ResourceGovernor();
    const bad = aiRequest({ traceId: "" });
    const v = g.decide({ aiRequest: bad, taskClass: "L2_LOCAL_AI" });
    assert.equal(v.verdict, "DENY");
    assert.equal(v.reason, "TRACE_MISSING");
  });
});

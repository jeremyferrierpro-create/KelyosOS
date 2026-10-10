import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KelyosRuntime } from "../../packages/runtime/dist/index.js";

describe("E2E-01 — ZERO LLM (real)", () => {
  it("START KELYOS + 'quelle heure est-il ?' => L0, deterministic, gateway NOT_CALLED", async () => {
    const rt = new KelyosRuntime();
    const boot = await rt.start();
    assert.equal(boot.zeroModelAtBoot, true, "precondition: zero model at boot");

    const callsBefore = rt.gateway.calls;
    const out = await rt.handleText("quelle heure est-il ?", {
      tenantId: "tenant-e2e",
      traceId: "trace-e2e-01",
      channel: "e2e",
    });

    assert.equal(out.taskClass, "L0_DIRECT");
    assert.equal(out.execution, "deterministic");
    assert.equal(out.aiGateway, "NOT_CALLED");
    assert.equal(rt.gateway.calls, callsBefore, "AI Gateway must not be called");
    assert.equal(out.record.governorVerdict, "NOT_ASKED");
    assert.match(out.output, /Il est|Résultat|nominal/);

    // Real endpoint proof: no model appeared as a side effect.
    const ps = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
    const body = await ps.json();
    assert.equal((body.models ?? []).length, 0, "endpoint must still report zero loaded models");
  });
});

// FOUNDATION-14 unit — RESOURCE & MODEL GOVERNOR CODE (deterministic, NO LLM).
// Covers Phases 2-6 of the mission: composite ResourceBudget contract, the
// single-source Governor config, the additive Model Registry, ContextBudget
// (measure/reduce/CONTEXT_TOO_LARGE) and the measured admission decision
// (ADMIT / DEFER / DENY / FAIL_CLOSED).
//
// GATES G1..G10 below. Nothing here loads a model, calls the gateway, or touches
// the network: the admission + budget + config + context modules are PURE.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateResourceBudget,
  ADMISSION_VERDICTS,
  ADMISSION_REASONS,
} from "../../packages/contracts/dist/index.js";
import {
  DEFAULT_GOVERNOR_CONFIG,
  resolveGovernorConfig,
  GovernorConfigError,
  resourceBudgetFrom,
  estimateTokensApprox,
  reduceToTokenBudget,
  evaluateContextBudget,
  decideAdmission,
  isLocalAllowed,
  localDenyReason,
  listModels,
  getModel,
  ResourceGovernor,
} from "../../packages/governor/dist/index.js";

const FREE_SLOT = { gpuBusy: false, queueDepth: 0, residentModel: null };

function admissionInput(overrides = {}) {
  const cfg = overrides.cfg ?? DEFAULT_GOVERNOR_CONFIG;
  const modelId = overrides.modelId ?? "qwen3:0.6b";
  const model = overrides.model ?? getModel(modelId);
  const budget = overrides.budget ?? resourceBudgetFrom(cfg, {
    modelWeightMiB: model?.estimatedVramMiB ?? null,
    contextTokens: overrides.maxContextTokens ?? 2048,
    minRequiredTokens: overrides.minRequiredTokens ?? null,
  });
  return {
    cfg,
    modelId,
    model,
    budget,
    context: overrides.context ?? {
      maxContextTokens: overrides.maxContextTokens ?? 2048,
      minRequiredTokens: overrides.minRequiredTokens ?? null,
    },
    contextText: overrides.contextText ?? "bonjour le monde",
    slot: overrides.slot ?? FREE_SLOT,
  };
}

describe("G1 ResourceBudget composite contract (§2)", () => {
  it("G1-1: a well-formed composite budget validates", () => {
    const b = resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG, { modelWeightMiB: 500, contextTokens: 2048 });
    assert.equal(validateResourceBudget(b).ok, true);
    // every required dimension is present (VRAM/RAM/CPU/duration/#models/concurrency/context)
    for (const k of ["vram", "ramMiB", "cpu", "durationMs", "maxLoadedModels", "concurrency", "context"]) {
      assert.ok(k in b, `budget has ${k}`);
    }
  });

  it("G1-2: malformed dimensions fail closed (no opaque estimate)", () => {
    const bad = { ...resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG), concurrency: { gpu: 0, task: null, cpu: null, audio: null } };
    const r = validateResourceBudget(bad);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("INVALID_BUDGET")));
  });

  it("G1-3: a minRequiredTokens over the ceiling is a VALID budget (decided at admission)", () => {
    // an over-ceiling requirement is NOT a malformed envelope: it becomes the
    // distinct CONTEXT_TOO_LARGE admission verdict (see G7-3), never INVALID.
    const b = resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG, { contextTokens: 100, minRequiredTokens: 200 });
    assert.equal(validateResourceBudget(b).ok, true);
  });
});

describe("G2 single-source Governor config (§4)", () => {
  it("G2-1: defaults preserve the legacy caps + the 3.5 GiB admission budget", () => {
    assert.equal(DEFAULT_GOVERNOR_CONFIG.vramTotalMiB, 5120);
    assert.equal(DEFAULT_GOVERNOR_CONFIG.vramCapMiB, 4600);
    assert.equal(DEFAULT_GOVERNOR_CONFIG.localModelBudgetMiB, 3584); // < 3.5 GiB
    assert.equal(DEFAULT_GOVERNOR_CONFIG.maxLoadedModels, 1);
    assert.equal(DEFAULT_GOVERNOR_CONFIG.maxConcurrency, 1);
    assert.equal(DEFAULT_GOVERNOR_CONFIG.queueMax, 20);
  });

  it("G2-2: env overrides are honoured and bounded", () => {
    const cfg = resolveGovernorConfig({ KELYOS_LOCAL_MODEL_BUDGET_MIB: "3000", KELYOS_GOVERNOR_QUEUE_MAX: "5" });
    assert.equal(cfg.localModelBudgetMiB, 3000);
    assert.equal(cfg.queueMax, 5);
  });

  it("G2-3: a malformed / out-of-range cap is REJECTED fail-closed", () => {
    assert.throws(() => resolveGovernorConfig({ KELYOS_VRAM_CAP_MIB: "abc" }), (e) => e instanceof GovernorConfigError && e.code === "GOVERNOR_CONFIG_INVALID");
    assert.throws(() => resolveGovernorConfig({ KELYOS_VRAM_CAP_MIB: "999999999" }), (e) => e.code === "GOVERNOR_CONFIG_INVALID");
  });

  it("G2-4: the local budget may never exceed the hard VRAM cap", () => {
    assert.throws(
      () => resolveGovernorConfig({ KELYOS_VRAM_CAP_MIB: "4000", KELYOS_LOCAL_MODEL_BUDGET_MIB: "4500" }),
      (e) => e.code === "GOVERNOR_CONFIG_INVALID",
    );
  });
});

describe("G3 additive Model Registry (§5) + non-regression", () => {
  it("G3-1: the mission example models are DECLARED with UNKNOWN honesty", () => {
    const q = getModel("qwen3:0.6b");
    assert.equal(q.certification, "CANDIDATE");
    assert.equal(q.availability, "UNKNOWN", "nothing measured => UNKNOWN, never invented");
    assert.equal(q.status, "CANDIDATE");
    assert.equal(listModels().length >= 3, true, "F07 minimum preserved");
  });

  it("G3-2: the F01 EXTERNAL_ONLY gate is preserved for llama3.1:8b", () => {
    assert.equal(isLocalAllowed("llama3.1:8b"), false);
    assert.equal(getModel("llama3.1:8b").status, "EXTERNAL_ONLY");
  });

  it("G3-3: the < 3.5 GiB admission gate is STRICT (>= budget is denied)", () => {
    // a synthetic config that lowers the budget below a real candidate model
    const cfg = { ...DEFAULT_GOVERNOR_CONFIG, localModelBudgetMiB: 2000 };
    assert.equal(isLocalAllowed("qwen2.5:3b", cfg), false, "2200 >= 2000 budget => denied");
    assert.equal(localDenyReason("qwen2.5:3b", cfg), "MODEL_EXCEEDS_LOCAL_BUDGET");
    // with the default 3584 budget the same model fits
    assert.equal(isLocalAllowed("qwen2.5:3b", DEFAULT_GOVERNOR_CONFIG), true);
  });
});

describe("G4 ContextBudget measure + reduce (§3)", () => {
  it("G4-1: token estimate is deterministic (no LLM)", () => {
    const a = estimateTokensApprox("aaaaaaaa");
    const b = estimateTokensApprox("aaaaaaaa");
    assert.equal(a, b, "same text => same count");
    assert.equal(estimateTokensApprox(""), 0);
    assert.equal(estimateTokensApprox(null), 0);
  });

  it("G4-2: reduction truncates to the ceiling and never pads", () => {
    const long = "x".repeat(1000);
    const r = reduceToTokenBudget(long, 10); // 10 tokens * 4 chars = 40 chars
    assert.equal(r.text.length, 40);
    assert.equal(r.truncated, true);
    assert.equal(r.tokens, 10);
    const short = reduceToTokenBudget("abc", 100);
    assert.equal(short.truncated, false);
    assert.equal(short.text, "abc");
  });
});

describe("G5 CONTEXT_TOO_LARGE stays DISTINCT (§3)", () => {
  it("G5-1: a minimum requirement over the ceiling => CONTEXT_TOO_LARGE", () => {
    const e = evaluateContextBudget("some text", { maxContextTokens: 100, minRequiredTokens: 500 });
    assert.equal(e.ok, false);
    assert.equal(e.outcome, "CONTEXT_TOO_LARGE");
  });

  it("G5-2: an undefined ceiling fails closed (INVALID_BUDGET)", () => {
    const e = evaluateContextBudget("text", { maxContextTokens: 0, minRequiredTokens: null });
    assert.equal(e.ok, false);
    assert.equal(e.outcome, "INVALID_BUDGET");
  });

  it("G5-3: reduction makes a merely-large context FIT (never an escalation)", () => {
    const big = "y".repeat(2000); // 500 tokens
    const e = evaluateContextBudget(big, { maxContextTokens: 100, minRequiredTokens: 50 });
    assert.equal(e.ok, true);
    assert.equal(e.outcome, "CONTEXT_FIT");
    assert.equal(e.tokens, 100);
    assert.equal(e.truncated, true);
  });
});

describe("G6 admission ADMIT (mission §6 example)", () => {
  it("G6-1: qwen3:0.6b with a free slot and a fitting budget => ADMIT", () => {
    const r = decideAdmission(admissionInput());
    assert.equal(r.verdict, "ADMIT");
    assert.equal(r.reason, "ADMITTED");
    assert.equal(r.degraded, false);
    assert.equal(r.modelId, "qwen3:0.6b");
    assert.ok(ADMISSION_VERDICTS.includes(r.verdict));
  });
});

describe("G7 MODEL_TOO_LARGE is its own denial (§4)", () => {
  it("G7-1: a model over the local budget => DENY MODEL_TOO_LARGE (never loaded)", () => {
    const cfg = { ...DEFAULT_GOVERNOR_CONFIG, localModelBudgetMiB: 2000 };
    const r = decideAdmission(admissionInput({ cfg, modelId: "qwen2.5:3b" }));
    assert.equal(r.verdict, "DENY");
    assert.equal(r.reason, "MODEL_TOO_LARGE");
    assert.equal(r.degraded, true);
  });

  it("G7-2: an unknown model => DENY MODEL_UNKNOWN (fail-closed)", () => {
    const r = decideAdmission(admissionInput({ modelId: "ghost-model:9b", model: null }));
    assert.equal(r.verdict, "DENY");
    assert.equal(r.reason, "MODEL_UNKNOWN");
  });

  it("G7-3: CONTEXT_TOO_LARGE is DISTINCT from MODEL_TOO_LARGE", () => {
    const ctx = decideAdmission(admissionInput({ maxContextTokens: 100, minRequiredTokens: 500 }));
    assert.equal(ctx.reason, "CONTEXT_TOO_LARGE");
    assert.ok(ADMISSION_REASONS.includes("MODEL_TOO_LARGE") && ADMISSION_REASONS.includes("CONTEXT_TOO_LARGE"));
  });
});

describe("G8 RESOURCE availability => DEFER / queue back-pressure", () => {
  it("G8-1: GPU busy => DEFER (retry), never a denial and never a RAM/swap fallback", () => {
    const r = decideAdmission(admissionInput({ slot: { ...FREE_SLOT, gpuBusy: true } }));
    assert.equal(r.verdict, "DEFER");
    assert.equal(r.reason, "GPU_BUSY");
    assert.equal(r.degraded, false);
    assert.ok(typeof r.retryAfterMs === "number");
  });

  it("G8-2: exclusive swap with a different resident model => DEFER", () => {
    const r = decideAdmission(admissionInput({ slot: { ...FREE_SLOT, residentModel: "nomic-embed-text" } }));
    assert.equal(r.verdict, "DEFER");
    assert.equal(r.reason, "MODEL_SWAP_EXCLUSIVE_BUSY");
  });

  it("G8-3: full queue => DENY QUEUE_FULL", () => {
    const r = decideAdmission(admissionInput({ slot: { ...FREE_SLOT, queueDepth: DEFAULT_GOVERNOR_CONFIG.queueMax } }));
    assert.equal(r.verdict, "DENY");
    assert.equal(r.reason, "QUEUE_FULL");
  });
});

describe("G9 FAIL_CLOSED + determinism", () => {
  it("G9-1: an invalid budget => FAIL_CLOSED (the Governor will not guess)", () => {
    const badBudget = { ...resourceBudgetFrom(DEFAULT_GOVERNOR_CONFIG), concurrency: { gpu: 0, task: null, cpu: null, audio: null } };
    const r = decideAdmission(admissionInput({ budget: badBudget }));
    assert.equal(r.verdict, "FAIL_CLOSED");
    assert.equal(r.reason, "INVALID_REQUEST");
  });

  it("G9-2: decideAdmission is deterministic (same input => same verdict)", () => {
    const a = decideAdmission(admissionInput());
    const b = decideAdmission(admissionInput());
    assert.deepEqual(a, b);
  });
});

describe("G10 non-regression: single AI door preserved (no parallel authority)", () => {
  it("G10-1: the existing ResourceGovernor still ALLOWs a certified local model", () => {
    const gov = new ResourceGovernor();
    const req = {
      taskClass: "L2_LOCAL_AI",
      aiRequest: {
        requestId: "r-1", task: "chat", modelId: "lfm2.5-2.6b-q4_k_m",
        priority: "operator-plan", timeoutMs: 30000, idempotencyKey: "k-1",
        dataClass: "INTERNAL", tenantId: "t-A", traceId: "tr-1",
      },
    };
    const v = gov.decide(req);
    assert.equal(v.verdict, "ALLOW");
    assert.equal(v.reason, "SLOT_GRANTED");
  });

  it("G10-2: a second concurrent local request DEFERs (single slot invariant intact)", () => {
    const gov = new ResourceGovernor();
    const base = {
      taskClass: "L2_LOCAL_AI",
      aiRequest: {
        requestId: "r-1", task: "chat", modelId: "lfm2.5-2.6b-q4_k_m",
        priority: "operator-plan", timeoutMs: 30000, idempotencyKey: "k-1",
        dataClass: "INTERNAL", tenantId: "t-A", traceId: "tr-1",
      },
    };
    gov.decide(base);
    const second = gov.decide({ ...base, aiRequest: { ...base.aiRequest, requestId: "r-2", modelId: "moondream:1.8b" } });
    assert.equal(second.verdict, "DEFER");
  });
});

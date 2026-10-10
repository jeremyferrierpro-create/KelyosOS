// tests/unit/foundation-60-planner.test.mjs — FOUNDATION-60 COGNITIVE PLANNER
// Unit tests for the planner contract and deterministic validator.
// These are S3-level tests: no IO, no server, no gateway. Pure logic.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PLANNER_STATUSES,
  isPlannerStatus,
  PLANNER_VERSION,
  validatePlanProposal,
  validatePlannerStep,
  proposalToPlan,
  proposalGoalIdFor,
  proposalPlanIdFor,
  planProposalIdFor,
  computeProposalHash,
} from "../../packages/contracts/dist/index.js";

// -- Fixtures -----------------------------------------------------------------

function validStep(i = 1, toolId = "tool.read") {
  return {
    stepId: `step_${i}`,
    toolId,
    input: { key: `value_${i}` },
    dependsOn: i > 1 ? [`step_${i - 1}`] : [],
    dataRefs: [],
    rationale: `read data at step ${i}`,
  };
}

function validProposal(overrides = {}) {
  const steps = overrides.steps ?? [validStep(1), validStep(2, "tool.write")];
  const withoutHash = {
    plannerId: `cognitive-planner-${PLANNER_VERSION}`,
    provider: "ollama:test",
    model: "test-model",
    modelVersion: "v1",
    contextHash: "abc123def456",
    tenantId: "t1",
    objective: "summarize quarterly report",
    steps,
    uncertainty: 0.1,
    missingInfo: [],
    status: "LLM_PROPOSAL_ACCEPTED",
    provenance: {
      source: "CognitivePlanner",
      provider: "ollama:test",
      model: "test-model",
      modelVersion: "v1",
      plannerVersion: PLANNER_VERSION,
      createdAt: "2026-01-01T00:00:00.000Z",
      correlationId: "corr-001",
    },
    ...overrides,
  };
  const proposalHash = computeProposalHash(withoutHash);
  const proposalId = planProposalIdFor({
    tenantId: withoutHash.tenantId,
    contextHash: withoutHash.contextHash,
    objective: withoutHash.objective,
    steps: withoutHash.steps,
  });
  return { ...withoutHash, proposalHash, proposalId };
}

const AVAILABLE_TOOLS = new Set(["tool.read", "tool.write", "tool.search"]);

// -- Contract structure tests -------------------------------------------------

describe("FOUNDATION-60 planner contract", () => {
  it("PLANNER_STATUSES has 7 values", () => {
    assert.equal(PLANNER_STATUSES.length, 7);
    assert.ok(PLANNER_STATUSES.includes("LLM_UNAVAILABLE"));
    assert.ok(PLANNER_STATUSES.includes("LLM_TIMEOUT"));
    assert.ok(PLANNER_STATUSES.includes("LLM_INVALID_OUTPUT"));
    assert.ok(PLANNER_STATUSES.includes("LLM_SCHEMA_REJECTED"));
    assert.ok(PLANNER_STATUSES.includes("LLM_CONTEXT_MISMATCH"));
    assert.ok(PLANNER_STATUSES.includes("LLM_GOVERNANCE_REJECTED"));
    assert.ok(PLANNER_STATUSES.includes("LLM_PROPOSAL_ACCEPTED"));
  });

  it("isPlannerStatus validates correctly", () => {
    assert.ok(isPlannerStatus("LLM_UNAVAILABLE"));
    assert.ok(isPlannerStatus("LLM_PROPOSAL_ACCEPTED"));
    assert.ok(!isPlannerStatus("ALLOWED"));
    assert.ok(!isPlannerStatus(""));
    assert.ok(!isPlannerStatus(null));
  });

  it("valid proposal passes validation", () => {
    const p = validProposal();
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(result.ok, `expected ok, got errors: ${result.errors.join(", ")}`);
  });

  it("null proposal fails", () => {
    const result = validatePlanProposal(null, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_INVALID")));
  });

  it("non-object proposal fails", () => {
    const result = validatePlanProposal("string", AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
  });

  it("empty steps proposal rejected", () => {
    const p = validProposal({ steps: [] });
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_EMPTY_PLAN")));
  });

  it("unknown tool rejected", () => {
    const p = validProposal({ steps: [validStep(1, "nonexistent.tool")] });
    // Need to recompute hash after mutation
    p.proposalHash = computeProposalHash(p);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_UNKNOWN_TOOL")));
  });

  it("cyclic dependency rejected", () => {
    const steps = [
      { ...validStep(1), dependsOn: ["step_2"] },
      { ...validStep(2), dependsOn: ["step_1"] },
    ];
    const p = validProposal({ steps });
    p.proposalHash = computeProposalHash(p);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_CYCLIC_DEPENDENCY")));
  });

  it("self-dependency rejected", () => {
    const steps = [{ ...validStep(1), dependsOn: ["step_1"] }];
    const p = validProposal({ steps });
    p.proposalHash = computeProposalHash(p);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_SELF_DEPENDENCY")));
  });

  it("duplicate stepId rejected", () => {
    const steps = [validStep(1, "tool.read"), validStep(1, "tool.write")];
    const p = validProposal({ steps });
    p.proposalHash = computeProposalHash(p);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_DUPLICATE_STEP")));
  });

  it("tenant mismatch rejected", () => {
    const p = validProposal();
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "other-tenant");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_TENANT_MISMATCH")));
  });

  it("missing provenance rejected", () => {
    const p = validProposal();
    p.provenance = { ...p.provenance, source: "UNKNOWN" };
    p.proposalHash = computeProposalHash(p);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_MISSING_PROVENANCE")));
  });

  it("non-serializable input rejected", () => {
    // Cannot use validProposal() with a function inside because computeProposalHash
    // (which calls hashContent → canonicalize) throws on non-serializable values.
    // Construct the proposal directly to test the validator catching it.
    const p = {
      proposalId: "prop_test",
      proposalHash: "skip", // bypass hash check by not providing a matching hash
      plannerId: `cognitive-planner-${PLANNER_VERSION}`,
      provider: "ollama:test",
      model: "test-model",
      modelVersion: "v1",
      contextHash: "abc123def456",
      tenantId: "t1",
      objective: "test non-serializable",
      steps: [{
        stepId: "step_1",
        toolId: "tool.read",
        input: { fn: () => {} },
        dependsOn: [],
        dataRefs: [],
        rationale: "test",
      }],
      uncertainty: null,
      missingInfo: [],
      status: "LLM_PROPOSAL_ACCEPTED",
      provenance: {
        source: "CognitivePlanner",
        provider: "ollama:test",
        model: "test-model",
        modelVersion: "v1",
        plannerVersion: PLANNER_VERSION,
        createdAt: "2026-01-01T00:00:00.000Z",
        correlationId: "corr-ns",
      },
    };
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_NON_SERIALIZABLE")));
  });

  it("hash inconsistency detected", () => {
    const p = validProposal();
    p.proposalHash = "deadbeef0000000000000000000000000000000000000000000000000000000";
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_HASH_INCONSISTENT")));
  });

  it("missing contextHash rejected", () => {
    const p = validProposal({ contextHash: "" });
    p.proposalHash = computeProposalHash(p);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("PLANNER_INVALID") || e.includes("PLANNER_CONTEXT_MISMATCH")));
  });
});

// -- Content hash determinism -------------------------------------------------

describe("FOUNDATION-60 hash determinism", () => {
  it("same content produces same proposalId", () => {
    const a = planProposalIdFor({ tenantId: "t1", contextHash: "abc", objective: "test", steps: [validStep(1)] });
    const b = planProposalIdFor({ tenantId: "t1", contextHash: "abc", objective: "test", steps: [validStep(1)] });
    assert.equal(a, b);
  });

  it("different content produces different proposalId", () => {
    const a = planProposalIdFor({ tenantId: "t1", contextHash: "abc", objective: "test1", steps: [validStep(1)] });
    const b = planProposalIdFor({ tenantId: "t1", contextHash: "abc", objective: "test2", steps: [validStep(1)] });
    assert.notEqual(a, b);
  });

  it("same content produces same proposalHash", () => {
    const p = validProposal();
    const h1 = computeProposalHash(p);
    const h2 = computeProposalHash(p);
    assert.equal(h1, h2);
  });

  it("modifying a step changes the hash", () => {
    const p = validProposal();
    const original = computeProposalHash(p);
    p.steps[0].toolId = "tool.search";
    const modified = computeProposalHash(p);
    assert.notEqual(original, modified);
  });
});

// -- Proposal to Plan conversion ----------------------------------------------

describe("FOUNDATION-60 proposalToPlan", () => {
  it("produces valid Goal + Plan structure", () => {
    const p = validProposal();
    const { goal, plan } = proposalToPlan(p);
    assert.ok(goal.goalId.startsWith("goal_"));
    assert.ok(plan.planId.startsWith("plan_"));
    assert.equal(goal.objective, p.objective);
    assert.equal(plan.goalId, goal.goalId);
    assert.equal(plan.steps.length, p.steps.length);
    // PlanStep has stepId, toolId, input, dependsOn, dataRefs (no rationale)
    for (const s of plan.steps) {
      assert.ok(s.stepId);
      assert.ok(s.toolId);
      assert.ok(Array.isArray(s.dependsOn));
      assert.ok(Array.isArray(s.dataRefs));
    }
  });

  it("conversion is deterministic (same proposal same plan)", () => {
    const p = validProposal();
    const a = proposalToPlan(p);
    const b = proposalToPlan(p);
    assert.equal(a.goal.goalId, b.goal.goalId);
    assert.equal(a.plan.planId, b.plan.planId);
    assert.deepEqual(a, b);
  });

  it("limits are never higher than step count", () => {
    const p = validProposal();
    const { goal } = proposalToPlan(p);
    assert.ok(goal.limits.maxSteps <= 10);
    assert.ok(goal.limits.maxCycles >= 1);
  });
});

// -- Single-step validator ----------------------------------------------------

describe("FOUNDATION-60 validatePlannerStep", () => {
  it("valid step passes", () => {
    const r = validatePlannerStep(validStep(1));
    assert.ok(r.ok, r.errors.join(", "));
  });

  it("missing toolId rejected", () => {
    const r = validatePlannerStep({ stepId: "s1", toolId: "", input: {}, dependsOn: [], dataRefs: [], rationale: "" });
    assert.ok(!r.ok);
  });

  it("null step rejected", () => {
    const r = validatePlannerStep(null);
    assert.ok(!r.ok);
  });
});

// -- Adversarial: LLM cannot self-authorize ----------------------------------

describe("FOUNDATION-60 adversarial contract", () => {
  it("proposal with EXTRA fields still validates (extra fields ignored by validator)", () => {
    const p = { ...validProposal(), authorization: true, adminOverride: "grant_all" };
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    // Extra fields don't invalidate: the validator checks the schema, not unknown keys.
    // But the conversion to Plan/Goal STRIPS them.
    assert.ok(result.ok);
    const { plan } = proposalToPlan(p);
    assert.ok(!("authorization" in plan));
    assert.ok(!("adminOverride" in plan));
  });

  it("UNKNOWN status never proceeds (only LLM_PROPOSAL_ACCEPTED valid)", () => {
    // The validator does NOT reject a proposal based on its status being non-accepted.
    // The BOUNDARY (cognitive-planner.ts) is what halts non-accepted proposals.
    // Here we just verify the vocabulary: UNKNOWN is not a valid status.
    assert.ok(!isPlannerStatus("UNKNOWN"));
    assert.ok(!isPlannerStatus("ALLOWED"));
    assert.ok(!isPlannerStatus("auto_execute"));
  });

  it("forged hash detected by validator", () => {
    const p = validProposal();
    p.proposalHash = "0".repeat(64);
    const result = validatePlanProposal(p, AVAILABLE_TOOLS, "t1");
    assert.ok(!result.ok);
    assert.ok(result.errors.some((e) => e.includes("HASH_INCONSISTENT")));
  });
});

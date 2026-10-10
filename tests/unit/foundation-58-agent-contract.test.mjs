// tests/unit/foundation-58-agent-contract.test.mjs
// FOUNDATION-58 — AGENT RUNTIME CONTRACT (§28 unit). These checks are pure and
// infra-free: they lock the AgentRun actor state machine, the profile/risk/autonomy
// validators, the deterministic content-addressed id helpers and the conversation-
// shaped response validator. NO orchestration/HTTP here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_RUN_STATUSES,
  AGENT_RUN_TERMINAL_STATUSES,
  AUTONOMY_LEVELS,
  AGENT_TERMINATION_REASONS,
  AGENT_RISK_BANDS,
  ALLOWED_AGENT_RUN_TRANSITIONS,
  transitionAgentRun,
  allowedAgentRunTransitions,
  isTerminalAgentRunStatus,
  riskRank,
  isRiskWithin,
  validateAgentProfile,
  validateAgentRiskPolicy,
  validateAgentResponse,
  agentRunIdFor,
  plannerGoalIdFor,
  plannerPlanIdFor,
  AGENT_RUN_RECORD_TYPE,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";

const validProfile = () => ({
  profileId: "prof-1",
  name: "Operator",
  purpose: "inspect the plane",
  capabilities: ["clock.read", "system.read"],
  constraints: ["tenant-bound"],
  allowedTools: ["clock.now", "system.health"],
  allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
  autonomy: "BOUNDED",
  limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 30000 },
  planTemplate: [{ toolId: "clock.now", input: {} }, { toolId: "system.health", input: {} }],
});

describe("FOUNDATION-58 — Agent contract (state machine + validators + ids)", () => {
  it("C1 — the mandated AgentRun state machine exists with the exact status set + terminals", () => {
    assert.deepEqual([...AGENT_RUN_STATUSES].sort(), ["BLOCKED", "CANCELLED", "CREATED", "EXECUTING", "FAILED", "PLANNING", "SUCCEEDED", "VERIFYING", "WAITING_APPROVAL"].sort());
    assert.deepEqual([...AGENT_RUN_TERMINAL_STATUSES].sort(), ["BLOCKED", "CANCELLED", "FAILED", "SUCCEEDED"].sort());
    assert.equal(isTerminalAgentRunStatus("SUCCEEDED"), true);
    assert.equal(isTerminalAgentRunStatus("EXECUTING"), false);
    // terminals never transition (fail-closed against silent revival)
    for (const t of AGENT_RUN_TERMINAL_STATUSES) assert.deepEqual(allowedAgentRunTransitions(t), []);
  });

  it("C2 — guarded transitions accept legal edges and refuse illegal ones (never a throw)", () => {
    assert.deepEqual(transitionAgentRun("CREATED", "PLANNING"), { ok: true, next: "PLANNING", code: null });
    assert.deepEqual(transitionAgentRun("PLANNING", "EXECUTING"), { ok: true, next: "EXECUTING", code: null });
    assert.deepEqual(transitionAgentRun("WAITING_APPROVAL", "EXECUTING"), { ok: true, next: "EXECUTING", code: null });
    assert.deepEqual(transitionAgentRun("VERIFYING", "SUCCEEDED"), { ok: true, next: "SUCCEEDED", code: null });
    // illegal: cannot skip planning, cannot revive a terminal, cannot go EXECUTING->SUCCEEDED directly
    const bad = transitionAgentRun("CREATED", "SUCCEEDED");
    assert.equal(bad.ok, false);
    assert.equal(bad.code, "ILLEGAL_AGENT_TRANSITION");
    assert.equal(bad.next, "CREATED", "a refused transition leaves the status unchanged");
    assert.equal(transitionAgentRun("SUCCEEDED", "EXECUTING").ok, false);
    assert.equal(transitionAgentRun("EXECUTING", "SUCCEEDED").ok, false);
    // every declared target is a real edge
    for (const s of AGENT_RUN_STATUSES) {
      for (const to of ALLOWED_AGENT_RUN_TRANSITIONS[s]) assert.equal(transitionAgentRun(s, to).ok, true);
    }
  });

  it("C3 — risk band ordering + fail-closed ceiling comparison", () => {
    assert.deepEqual([...AGENT_RISK_BANDS], ["L0", "L1", "L2", "L3", "L4"]);
    assert.equal(riskRank("L2"), 2);
    assert.equal(riskRank("L9"), -1, "unknown band fails closed");
    assert.equal(isRiskWithin("L1", "L2"), true);
    assert.equal(isRiskWithin("L3", "L2"), false);
    assert.equal(isRiskWithin("LX", "L2"), false, "malformed actual is never within ceiling");
    assert.equal(isRiskWithin("L1", "XX"), false, "malformed ceiling is never satisfied");
  });

  it("C4 — profile validator is fail-closed and complete", () => {
    assert.equal(validateAgentProfile(validProfile()).ok, true);
    assert.equal(validateAgentProfile(null).ok, false);
    const cases = [
      ["profileId", { profileId: "" }],
      ["allowedTools empty", { allowedTools: [] }],
      ["autonomy", { autonomy: "RECKLESS" }],
      ["maxRiskClass", { riskPolicy: { maxRiskClass: "L9", requireApprovalAboveRisk: null } }],
      ["limits maxSteps", { limits: { maxSteps: 0, maxCycles: 1, maxToolCalls: 1, maxDurationMs: 1000 } }],
      ["planTemplate bad", { planTemplate: [{ toolId: "" }] }],
    ];
    for (const [, patch] of cases) {
      const r = validateAgentProfile({ ...validProfile(), ...patch });
      assert.equal(r.ok, false, `expected refusal for ${JSON.stringify(patch)}`);
    }
    assert.equal(validateAgentRiskPolicy({ maxRiskClass: "L4", requireApprovalAboveRisk: null }).ok, true);
    assert.equal(validateAgentRiskPolicy({ maxRiskClass: "bogus" }).ok, false);
  });

  it("C5 — content-addressed ids are deterministic, tenant-bound and never random", () => {
    const a = agentRunIdFor({ tenantId: "t-A", profileId: "p", objective: "o", contextHash: "h" });
    const b = agentRunIdFor({ tenantId: "t-A", profileId: "p", objective: "o", contextHash: "h" });
    const c = agentRunIdFor({ tenantId: "t-B", profileId: "p", objective: "o", contextHash: "h" });
    assert.match(a, /^ar_[0-9a-f]{24}$/);
    assert.equal(a, b, "identical inputs -> identical run id (replay)");
    assert.notEqual(a, c, "the id binds the tenant");
    const g1 = plannerGoalIdFor("t-A", "p", "o", "h");
    const g2 = plannerGoalIdFor("t-A", "p", "o", "h");
    assert.equal(g1, g2);
    assert.match(plannerPlanIdFor(g1, [{ toolId: "clock.now", input: {} }]), /^plan_[0-9a-f]{24}$/);
  });

  it("C6 — the response envelope is conversation-shaped and validated", () => {
    const resp = {
      response: "done",
      agentRunId: "ar_x",
      status: "SUCCEEDED",
      contextHash: "h",
      provenance: { tenantId: "t", actorId: "a", traceId: "tr", contextHash: "h" },
      proposedActions: [],
      requiredApproval: { required: false, approvalId: null },
      terminationReason: "SUCCESS",
    };
    assert.equal(validateAgentResponse(resp).ok, true);
    assert.equal(validateAgentResponse({ ...resp, status: "NOPE" }).ok, false);
    assert.equal(validateAgentResponse({ ...resp, agentRunId: "" }).ok, false);
    assert.equal(validateAgentResponse({ ...resp, proposedActions: null }).ok, false);
  });

  it("C7 — taxonomy constants are the canonical sets and the run discriminator is stable", () => {
    assert.deepEqual([...AUTONOMY_LEVELS].sort(), ["APPROVED", "BOUNDED", "NONE", "PROPOSE"].sort());
    for (const r of ["SUCCESS", "FAILED", "BLOCKED", "DENIED", "MAX_STEPS", "MAX_TOOL_CALLS", "VERIFICATION_FAILED", "USER_REQUIRED", "CANCELLED"]) {
      assert.ok(AGENT_TERMINATION_REASONS.includes(r), `termination reason ${r} present`);
    }
    assert.equal(AGENT_RUN_RECORD_TYPE, "agentRun");
    assert.equal(typeof UNKNOWN, "string");
  });
});

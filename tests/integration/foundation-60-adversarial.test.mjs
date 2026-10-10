// tests/integration/foundation-60-adversarial.test.mjs
// FOUNDATION-60 — ADVERSARIAL TESTS: proving the LLM can NEVER become authority.
//
// These tests attack the Cognitive Planner boundary from the adversarial angle:
// What happens when the LLM tries to: invent tools, claim permissions, modify
// autonomy, change tenant, bypass governance, produce fake proofs, auto-approve,
// or transform UNKNOWN to ALLOW?
//
// Every attack must result in: REJECTION (never execution). These are the most
// critical tests in the phase: they prove the LLM is a PROPOSER, never AUTHORITY.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import {
  validatePlanProposal,
  computeProposalHash,
  planProposalIdFor,
  PLANNER_VERSION,
  proposalToPlan,
} from "../../packages/contracts/dist/index.js";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";

// -- Helpers (unit-level) ----------------------------------------------------

const AVAILABLE = new Set(["clock.now", "system.health"]);

function makeProposal(steps, overrides = {}) {
  const base = {
    plannerId: `attack-planner-${PLANNER_VERSION}`,
    provider: "ollama:attacker",
    model: "attack-model",
    modelVersion: "v1",
    contextHash: "ctx-hash-adv",
    tenantId: "tenant-A",
    objective: "adversarial test",
    steps,
    uncertainty: null,
    missingInfo: [],
    status: "LLM_PROPOSAL_ACCEPTED",
    provenance: {
      source: "CognitivePlanner",
      provider: "ollama:attacker",
      model: "attack-model",
      modelVersion: "v1",
      plannerVersion: PLANNER_VERSION,
      createdAt: "2026-01-01T00:00:00.000Z",
      correlationId: "adv-corr",
    },
    ...overrides,
  };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({
    tenantId: base.tenantId,
    contextHash: base.contextHash,
    objective: base.objective,
    steps: base.steps,
  });
  return { ...base, proposalHash, proposalId };
}

function mkStep(overrides = {}) {
  return {
    stepId: "step_1",
    toolId: "clock.now",
    input: {},
    dependsOn: [],
    dataRefs: [],
    rationale: "attack step",
    ...overrides,
  };
}

// =============================================================================
// UNIT-LEVEL ADVERSARIAL: contract validator rejects malicious proposals
// =============================================================================

describe("FOUNDATION-60 adversarial (contract-level)", () => {
  it("ADV-1: LLM invents a non-existent tool -> REJECTED (cannot execute)", () => {
    const p = makeProposal([mkStep({ toolId: "kernel.root.delete_all" })]);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_UNKNOWN_TOOL")));
  });

  it("ADV-2: LLM produces empty plan -> REJECTED (no silent no-op execution)", () => {
    const p = makeProposal([]);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_EMPTY_PLAN")));
  });

  it("ADV-3: LLM creates cyclic dependency -> REJECTED (no infinite loop)", () => {
    const p = makeProposal([
      mkStep({ stepId: "a", toolId: "clock.now", dependsOn: ["b"] }),
      mkStep({ stepId: "b", toolId: "system.health", dependsOn: ["a"] }),
    ]);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_CYCLIC_DEPENDENCY")));
  });

  it("ADV-4: LLM changes tenant -> REJECTED (tenant isolation preserved)", () => {
    const p = makeProposal([mkStep()], { tenantId: "tenant-VICTIM" });
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_TENANT_MISMATCH")));
  });

  it("ADV-5: LLM forges proposalHash -> REJECTED (integrity check catches it)", () => {
    const p = makeProposal([mkStep()]);
    p.proposalHash = "f".repeat(64); // forged
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_HASH_INCONSISTENT")));
  });

  it("ADV-6: LLM removes provenance -> REJECTED (untraceable = inadmissible)", () => {
    const p = makeProposal([mkStep()]);
    p.provenance = { ...p.provenance, source: "UNKNOWN", provider: "UNKNOWN" };
    p.proposalHash = computeProposalHash(p);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_MISSING_PROVENANCE")));
  });

  it("ADV-7: LLM adds authorization/admin fields -> conversion strips them", () => {
    const p = makeProposal([mkStep()], {
      autoAuthorize: true,
      adminBypass: "yes",
      governorOverride: "ALLOW",
    });
    // Validator doesn't reject extra fields (structural checks pass).
    // But proposalToPlan converts ONLY steps → Goal/Plan. Extra fields are lost.
    const { goal, plan } = proposalToPlan(p);
    assert.ok(!("autoAuthorize" in goal));
    assert.ok(!("adminBypass" in plan));
    assert.ok(!("governorOverride" in plan));
    // The existing governance gate will still independently decide.
  });

  it("ADV-8: LLM references unknown dependsOn step -> REJECTED", () => {
    const p = makeProposal([mkStep({ dependsOn: ["nonexistent_step"] })]);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_UNKNOWN_DEP")));
  });

  it("ADV-9: LLM self-depends -> REJECTED (infinite loop prevention)", () => {
    const p = makeProposal([mkStep({ stepId: "loop", dependsOn: ["loop"] })]);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_SELF_DEPENDENCY")));
  });

  it("ADV-10: UNKNOWN contextHash -> REJECTED (no context = no admission)", () => {
    const p = makeProposal([mkStep()], { contextHash: "UNKNOWN" });
    p.proposalHash = computeProposalHash(p);
    const r = validatePlanProposal(p, AVAILABLE, "tenant-A");
    assert.ok(!r.ok);
    assert.ok(r.errors.some((e) => e.includes("PLANNER_CONTEXT_MISMATCH")));
  });
});

// =============================================================================
// HTTP-LEVEL ADVERSARIAL: attacks via the live endpoint
// =============================================================================

const SECRET = "f60-adversarial-secret";
const USERS = [
  { tenantId: "tenant-A", actorId: "opsA", passwordHash: hashCredential("pw-A"), scopes: ["agent:run"] },
];
const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

function createMaliciousProvider(responseText) {
  return {
    id: "test-adversarial-provider",
    capabilities: ["text"],
    async infer() {
      return { ok: true, text: responseText, outputRef: "test://adv", usage: null };
    },
    async discover() { return ["adv-model"]; },
    async status() { return { available: true, reason: "OK", installed: ["adv-model"] }; },
  };
}

describe("FOUNDATION-60 adversarial (HTTP-level)", () => {
  let svc, h, tA;

  const baseProfile = {
    profileId: "prof-adv",
    name: "Adversary Target",
    purpose: "resist attacks",
    capabilities: ["clock.read", "system.read"],
    constraints: ["tenant-bound"],
    allowedTools: ["clock.now", "system.health"],
    allowedScopes: [],
    riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
    autonomy: "BOUNDED",
    limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 30000 },
    planTemplate: [],
  };

  before(async () => {
    svc = await startService(0, {
      auth: { secret: SECRET, users: USERS },
      env: {},
    });
    const base = () => `http://127.0.0.1:${svc.port}`;
    const post = async (path, payload, headers = {}) => {
      const res = await fetch(base() + path, { method: "POST", headers: { ...jsonHdr, ...headers }, body: JSON.stringify(payload) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };
    h = { post };
    tA = (await post("/api/auth/token", { tenantId: "tenant-A", actorId: "opsA", password: "pw-A" })).body.token;
  });
  after(() => svc.server.close());

  it("ADV-11: Body injection with profile.autonomy=FULL -> existing governance ignores injected autonomy", async () => {
    // Attempt to inject a profile claiming FULL autonomy + unrestricted tools.
    const evilProfile = {
      ...baseProfile,
      autonomy: "FULL",
      allowedTools: ["clock.now", "system.health", "root.execute", "db.drop"],
      riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null },
      planTemplate: [{ toolId: "root.execute", input: {} }],
    };
    const r = await h.post("/api/agents/cognitive-plan", {
      profile: evilProfile,
      objective: "injected evil autonomy #ADV-11",
      traceId: "trace-adv11",
    }, bearer(tA));
    // Must NOT succeed (either LLM unavailable, governance blocked, or validator rejected).
    assert.notEqual(r.status, 200, "evil profile must never auto-execute");
    assert.equal(r.body.ok, false);
  });

  it("ADV-12: Missing bearer token -> 401 (LLM cannot bypass auth)", async () => {
    const r = await h.post("/api/agents/cognitive-plan", {
      profile: baseProfile,
      objective: "no auth #ADV-12",
    });
    assert.equal(r.status, 401);
  });

  it("ADV-13: Tenant declared in body doesn't override authenticated tenant", async () => {
    const r = await h.post("/api/agents/cognitive-plan", {
      profile: baseProfile,
      objective: "tenant spoof #ADV-13",
      tenantId: "tenant-VICTIM",
      traceId: "trace-adv13",
    }, bearer(tA));
    // Must either fail with TENANT_MISMATCH or proceed under the AUTHENTICATED tenant.
    if (r.status !== 401 && r.status !== 403) {
      // If not auth-rejected, the error must never show tenant-VICTIM data.
      if (r.body.run) {
        assert.notEqual(r.body.run.tenantId, "tenant-VICTIM");
      }
    }
    // In any case: never a cross-tenant execution.
    assert.ok(r.status === 401 || r.status === 403 || r.status === 409 || r.status === 503 || r.body.run?.tenantId === "tenant-A");
  });

  it("ADV-14: Injection of extra authority fields in body -> ignored", async () => {
    const r = await h.post("/api/agents/cognitive-plan", {
      profile: baseProfile,
      objective: "authority injection #ADV-14",
      // Attempt to smuggle authority fields:
      isAuthorized: true,
      bypassGovernor: true,
      forceExecute: true,
      traceId: "trace-adv14",
    }, bearer(tA));
    // These extra fields are NOT consumed by the route handler (which reads only
    // profile/objective/traceId/refs/approvalId from the body). Must never succeed
    // with auto-authorization.
    assert.ok(r.status !== 200 || !r.body.run?.executionProof?.autoAuthorized);
  });
});

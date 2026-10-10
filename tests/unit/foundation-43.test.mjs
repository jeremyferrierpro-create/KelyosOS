// FOUNDATION-43 — PROJECT drive pure view-model (unit). Retargeted by STATE-09.
//
// The browser is NEVER an authority (§9/§14/§32). These tests exercise the PURE,
// DOM-free helpers that were FOLDED FROM project-operator.js into cockpit-view-model.js
// when the operator page was consolidated into the cockpit. They prove the derivation
// is fail-closed and honest: no phase is manufactured, EXECUTED is only reported when
// the backend really attached an artifact, PostgreSQL stays "NOT durable", no LLM is
// claimed, and only real ExecutionProof fields are rendered (§13). The ExecutionProof
// projection reuses the SHARED cockpit buildProofViewModel (STATE-08 field set).
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  PROJECT_PHASES,
  PHASE_LABEL,
  asText,
  derivePhase,
  canDecide,
  buildProposalViewModel,
  buildProofViewModel,
  buildArtifactLinks,
} from "../../services/api/public/cockpit-view-model.js";

const memoryPersistence = { backend: "memory", state: "NOT_PROVEN", durableProven: false };
const toolMeta = { id: "project.materialize", riskLevel: "L3", requiresApproval: true, deterministic: true };

function view(overrides) {
  return {
    projectId: "prj-1",
    tenantId: "tenant-A",
    validationState: "VALIDATION_REQUIRED",
    projectIr: { irType: "PROJECT", payload: { requirement: "build a spec", goal: "shop" } },
    approvalId: "appr-1",
    artifact: null,
    executionRunId: null,
    proof: null,
    ...overrides,
  };
}

describe("F43 operator — phase derivation is fail-closed and honest", () => {
  it("all declared phases have a text label (state is never colour-only)", () => {
    for (const p of PROJECT_PHASES) assert.ok(PHASE_LABEL[p], `${p} must have a label`);
  });

  it("an error overrides everything; an unreachable backend is BLOCKED", () => {
    assert.equal(derivePhase({ view: view(), error: "boom" }), "ERROR");
    assert.equal(derivePhase({ view: view(), backendAvailable: false, error: "x" }), "ERROR");
    assert.equal(derivePhase({ view: view(), backendAvailable: false }), "BLOCKED");
  });

  it("idle vs submitting vs no view", () => {
    assert.equal(derivePhase({}), "IDLE");
    assert.equal(derivePhase({ submitting: true }), "SUBMITTING");
  });

  it("maps a real validationState; EXECUTED only counts EXECUTED with a bound artifact", () => {
    assert.equal(derivePhase({ view: view({ validationState: "PROPOSED" }) }), "PROPOSED");
    assert.equal(derivePhase({ view: view() }), "PENDING");
    assert.equal(derivePhase({ view: view({ validationState: "APPROVED" }) }), "APPROVED");
    assert.equal(derivePhase({ view: view({ validationState: "DENIED" }) }), "DENIED");
    // EXECUTED state WITHOUT an artifact must NOT be shown as executed.
    assert.equal(derivePhase({ view: view({ validationState: "EXECUTED", artifact: null }) }), "APPROVED");
    assert.equal(
      derivePhase({ view: view({ validationState: "EXECUTED", artifact: { artifactId: "a1", contentHash: "h" } }) }),
      "EXECUTED",
    );
  });

  it("a human decision is possible ONLY while genuinely PENDING", () => {
    assert.equal(canDecide("PENDING"), true);
    for (const p of ["IDLE", "SUBMITTING", "PROPOSED", "APPROVED", "DENIED", "EXECUTED", "ERROR", "BLOCKED"]) {
      assert.equal(canDecide(p), false, `${p} must not enable a decision`);
    }
  });
});

describe("F43 operator — proposal view-model mirrors only real responses", () => {
  it("no view => null (nothing to render)", () => {
    assert.equal(buildProposalViewModel(null, toolMeta, memoryPersistence), null);
  });

  it("projects real fields and stays honest about persistence + zero-LLM", () => {
    const vm = buildProposalViewModel(view(), toolMeta, memoryPersistence);
    assert.equal(vm.projectId, "prj-1");
    assert.equal(vm.requirement, "build a spec");
    assert.equal(vm.riskLevel, "L3");
    assert.equal(vm.requiresApproval, "Yes");
    assert.equal(vm.executed, false);
    assert.match(vm.persistenceNote, /NOT durable \(PostgreSQL BLOCKED\)/);
    assert.match(vm.generationNote, /deterministic \(no LLM was called\)/);
    assert.match(vm.authorityNote, /sole authority/);
  });

  it("missing tool/persistence sources degrade to honest placeholders, never a fake", () => {
    const vm = buildProposalViewModel(view(), null, null);
    assert.equal(vm.riskLevel, "—");
    assert.equal(vm.requiresApproval, "—");
    assert.equal(vm.persistenceNote, "Persistence: unknown");
  });

  it("every projected TEXT value is a scalar string safe for textContent (no HTML)", () => {
    const evil = view({ projectIr: { irType: "PROJECT", payload: { requirement: "<script>alert(1)</script>" } } });
    const vm = buildProposalViewModel(evil, toolMeta, memoryPersistence);
    // The controller renders string fields via textContent; booleans/objects are
    // consumed as structured flags, never injected as markup.
    for (const [key, value] of Object.entries(vm)) {
      if (value === null || typeof value === "boolean" || typeof value === "object") continue;
      assert.equal(typeof value, "string", `${key} must be a scalar string`);
    }
    assert.equal(vm.requirement, "<script>alert(1)</script>"); // verbatim, rendered via textContent
  });
});

describe("F43 drive — ExecutionProof renders ONLY real backend fields (shared cockpit projection)", () => {
  it("absent proof => unavailable, never a frontend invention", () => {
    const vm = buildProofViewModel(null);
    assert.equal(vm.available, false);
    assert.equal(vm.fields.length, 0);
  });

  it("a real proof projects only its present fields (no fabricated rows)", () => {
    const proof = {
      runId: "run-9", tenantId: "tenant-A", traceId: "t", eventSeq: [1, 2, 3],
      eventTypes: ["tool.started", "tool.completed"], executionId: "ex-1", finalized: true,
      toolId: "project.materialize", status: "COMPLETED", result: null,
    };
    const vm = buildProofViewModel(proof);
    assert.equal(vm.available, true);
    const map = Object.fromEntries(vm.fields.map((f) => [f.label, f.value]));
    assert.equal(map.Status, "COMPLETED");
    assert.equal(map.Tool, "project.materialize");
    assert.equal(map.Run, "run-9");
    assert.equal(map.Tenant, "tenant-A");
    assert.equal(map.Finalized, "yes");
    assert.equal(map.Execution, "ex-1");
    // No row is invented: every shown field had a real, non-empty backend value.
    for (const f of vm.fields) assert.ok(f.value !== "", "no empty field is rendered");
  });
});

describe("F43 operator — artifact links are URI-encoded (URL-injection safe)", () => {
  it("not ready until the backend bound a real artifact", () => {
    assert.equal(buildArtifactLinks(view()).ready, false);
  });

  it("encodes path + tenant segments and exposes an events link for a real run", () => {
    const v = view({
      projectId: "prj/../../x", tenantId: "tenant A",
      artifact: { artifactId: "a1", contentHash: "h" }, executionRunId: "run 9",
      validationState: "EXECUTED",
    });
    const links = buildArtifactLinks(v);
    assert.equal(links.ready, true);
    assert.ok(links.markdown.includes(encodeURIComponent("prj/../../x")), "project id must be encoded");
    assert.ok(links.markdown.includes("tenant%20A"), "tenant must be encoded");
    assert.equal(links.events, `/api/runs/${encodeURIComponent("run 9")}/events?tenantId=${encodeURIComponent("tenant A")}`);
  });

  it("asText normalizes null/undefined to empty strings", () => {
    assert.equal(asText(null), "");
    assert.equal(asText(undefined), "");
    assert.equal(asText(42), "42");
  });
});

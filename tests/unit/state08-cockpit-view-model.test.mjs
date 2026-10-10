// STATE-08 — AGENCY COCKPIT pure view-model unit tests (no DOM, no HTTP, no mock).
// The cockpit owns NO authority; these tests prove its projection layer only
// REFLECTS the backend rules (crm-vertical isLegalAdvance + convertLead) and maps
// a real HTTP outcome honestly. They never assert on invented state.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  CRM_STAGES,
  STAGE_LABEL,
  legalActionsFor,
  isTerminal,
  httpStatusToUiState,
  formatError,
  buildDashboardViewModel,
  buildPersistenceNote,
  buildPipelineViewModel,
  buildLeadViewModel,
  buildProofViewModel,
} from "../../services/api/public/cockpit-view-model.js";

describe("STATE-08 cockpit view-model — CRM transition legality mirrors the backend", () => {
  it("NEW offers only QUALIFIED (needs owner) or LOST; never CLIENT", () => {
    const acts = legalActionsFor("NEW");
    assert.deepEqual(acts.map((a) => a.stage).sort(), ["LOST", "QUALIFIED"]);
    assert.ok(acts.find((a) => a.stage === "QUALIFIED").needs.includes("owner"));
    assert.ok(!acts.some((a) => a.kind === "convert"));
  });

  it("QUALIFIED offers OPPORTUNITY (needs value+currency) or LOST", () => {
    const acts = legalActionsFor("QUALIFIED");
    const opp = acts.find((a) => a.stage === "OPPORTUNITY");
    assert.ok(opp, "opportunity advance offered");
    assert.deepEqual(opp.needs, ["value", "currency"]);
  });

  it("OPPORTUNITY offers ONLY the approval-gated convert decision (approve/deny)", () => {
    const acts = legalActionsFor("OPPORTUNITY");
    assert.equal(acts.length, 2);
    assert.deepEqual(acts.map((a) => a.decision).sort(), ["APPROVED", "DENIED"]);
    assert.ok(acts.every((a) => a.kind === "convert"));
  });

  it("CLIENT and LOST are terminal — no action is offered", () => {
    assert.deepEqual(legalActionsFor("CLIENT"), []);
    assert.deepEqual(legalActionsFor("LOST"), []);
    assert.equal(isTerminal("CLIENT"), true);
    assert.equal(isTerminal("OPPORTUNITY"), false);
  });

  it("CLIENT is never offered as an advance target (only reachable via convert)", () => {
    for (const s of CRM_STAGES) {
      assert.ok(!legalActionsFor(s).some((a) => a.kind === "advance" && a.stage === "CLIENT"));
    }
  });
});

describe("STATE-08 cockpit view-model — honest HTTP outcome mapping", () => {
  it("maps status codes to the distinct UI states required by §8", () => {
    assert.equal(httpStatusToUiState(201), "success");
    assert.equal(httpStatusToUiState(400), "validation");
    assert.equal(httpStatusToUiState(401), "unauthorized");
    assert.equal(httpStatusToUiState(403), "forbidden");
    assert.equal(httpStatusToUiState(404), "notfound");
    assert.equal(httpStatusToUiState(409), "conflict");
    assert.equal(httpStatusToUiState(422), "unprocessable");
    assert.equal(httpStatusToUiState(500), "server");
    assert.equal(httpStatusToUiState(503), "server");
  });

  it("formatError turns a backend code into a readable message and never fakes success", () => {
    assert.match(formatError(403, { error: "SCOPE_DENIED" }), /does not permit/i);
    assert.match(formatError(400, { error: "LEAD_INVALID_EMAIL" }), /email/i);
    // Unknown code still yields an honest, non-empty message with the status.
    assert.match(formatError(500, { error: "WEIRD" }), /WEIRD \(HTTP 500\)/);
  });
});

describe("STATE-08 cockpit view-model — dashboard projection reads the real HUD", () => {
  const hud = {
    ok: true,
    system: { backend: "memory", coreState: "IDLE" },
    authorityNote: "READ MODEL ONLY",
    capabilities: [
      { id: "crm", label: "CRM", state: "RUNTIME-PROVEN", detail: "pipeline", source: "crm-vertical" },
      { id: "erp", label: "ERP", state: "NOT_IMPLEMENTED", detail: "none", source: "none" },
      { id: "postgres", label: "PostgreSQL", state: "BLOCKED", detail: "env-blocked", source: "selectPersistencePlan" },
    ],
  };

  it("projects capability rows verbatim (never upgrades a state)", () => {
    const vm = buildDashboardViewModel(hud);
    assert.equal(vm.available, true);
    assert.equal(vm.rows.length, 3);
    assert.equal(vm.rows.find((r) => r.id === "crm").state, "RUNTIME-PROVEN");
    assert.equal(vm.rows.find((r) => r.id === "erp").state, "NOT_IMPLEMENTED");
    assert.equal(vm.rows.find((r) => r.id === "postgres").state, "BLOCKED");
  });

  it("memory runtime is reported as NOT durable", () => {
    const note = buildPersistenceNote(hud);
    assert.equal(note.durable, false);
    assert.match(note.text, /not persistent/i);
    assert.equal(buildPersistenceNote({ system: { backend: "postgres" } }).durable, true);
  });

  it("an absent/unhealthy HUD yields no rows (no fabricated dashboard)", () => {
    assert.equal(buildDashboardViewModel(null).available, false);
    assert.deepEqual(buildDashboardViewModel({ ok: false }).rows, []);
  });
});

describe("STATE-08 cockpit view-model — pipeline + lead + proof projections", () => {
  it("groups real pipeline rows into the five stage columns", () => {
    const vm = buildPipelineViewModel([
      { leadId: "lead_a", company: "A", email: "a@a.com", stage: "NEW" },
      { leadId: "lead_b", company: "B", email: "b@b.com", stage: "CLIENT", value: 10, currency: "EUR" },
    ]);
    assert.equal(vm.total, 2);
    assert.equal(vm.columns.NEW.length, 1);
    assert.equal(vm.columns.CLIENT.length, 1);
    assert.equal(vm.empty, false);
  });

  it("empty pipeline is honestly empty", () => {
    assert.equal(buildPipelineViewModel([]).empty, true);
  });

  it("lead view includes only fields the real CrmView carries", () => {
    const vm = buildLeadViewModel({ leadId: "lead_x", company: "X", email: "x@x.com", source: "web", stage: "OPPORTUNITY", value: 42, currency: "USD", conversionApprovalId: "appr_1", stageHistory: ["NEW", "QUALIFIED", "OPPORTUNITY"] });
    const labels = vm.pairs.map((p) => p[0]);
    assert.ok(labels.includes("Company"));
    assert.ok(labels.includes("Conversion approval"));
    assert.ok(!labels.includes("Contract ref")); // not present until CLIENT
    assert.equal(vm.canConvert, true);
    assert.equal(buildLeadViewModel(null), null);
  });

  it("absent proof is reported, never fabricated", () => {
    assert.equal(buildProofViewModel(null).available, false);
    const vm = buildProofViewModel({ runId: "lead_x", tenantId: "t", finalized: true, toolId: "crm.convert_to_client" });
    assert.equal(vm.available, true);
    const fields = Object.fromEntries(vm.fields.map((f) => [f.label, f.value]));
    assert.equal(fields.Finalized, "yes");
    assert.equal(fields.Tool, "crm.convert_to_client");
  });

  it("STAGE_LABEL covers every governed stage", () => {
    for (const s of CRM_STAGES) assert.equal(typeof STAGE_LABEL[s], "string");
  });
});

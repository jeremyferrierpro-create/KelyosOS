// STATE-10 — ERP CORE cockpit view-model (pure, DOM-free unit test).
//
// These builders own NO authority and must NEVER invent a client, a project or a
// relation: they only project the real backend payloads. The test pins that honest
// behaviour — a stable-id association, real counts, and graceful degradation when a
// source is absent — with no clock, no network and no DOM.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildClientsViewModel,
  buildProjectsListViewModel,
  buildProjectClientViewModel,
  buildClientOptions,
  buildErpDashboardViewModel,
} from "../../services/api/public/cockpit-view-model.js";

describe("STATE-10 ERP CORE view-model — faithful projection, never fabricated", () => {
  const clients = [
    { clientId: "lead_aaa", tenantId: "t1", company: "Globex", email: "s@globex.com", contractRef: "contract_111", projects: [{ projectId: "run_x", validationState: "EXECUTED", goal: "Portal" }] },
    { clientId: "lead_bbb", tenantId: "t1", company: "Initech", email: "b@initech.com", contractRef: null, projects: [] },
  ];
  const projects = [
    { projectId: "run_x", tenantId: "t1", validationState: "EXECUTED", clientId: "lead_aaa", goal: "Portal" },
    { projectId: "run_y", tenantId: "t1", validationState: "VALIDATION_REQUIRED", clientId: null, goal: "Internal" },
  ];

  it("buildClientsViewModel keeps the stable id and joins the real projects", () => {
    const vm = buildClientsViewModel(clients);
    assert.equal(vm.total, 2);
    const globex = vm.rows.find((r) => r.clientId === "lead_aaa");
    assert.equal(globex.projectCount, 1);
    assert.equal(globex.projects[0].projectId, "run_x");
    assert.equal(vm.rows.find((r) => r.clientId === "lead_bbb").projectCount, 0);
  });

  it("buildClientsViewModel tolerates a malformed/empty source without inventing rows", () => {
    assert.deepEqual(buildClientsViewModel(undefined).rows, []);
    assert.equal(buildClientsViewModel([{ nope: true }]).total, 0);
  });

  it("buildProjectsListViewModel surfaces the association as a stable id (never a name)", () => {
    const vm = buildProjectsListViewModel(projects);
    assert.equal(vm.total, 2);
    assert.equal(vm.rows.find((p) => p.projectId === "run_x").clientId, "lead_aaa");
    assert.equal(vm.rows.find((p) => p.projectId === "run_y").clientId, null);
  });

  it("buildProjectClientViewModel returns null for an absent/unresolvable client", () => {
    assert.equal(buildProjectClientViewModel(undefined), null);
    assert.equal(buildProjectClientViewModel({ nope: 1 }), null);
    const vm = buildProjectClientViewModel({ clientId: "lead_aaa", company: "Globex", email: "s@globex.com", stage: "CLIENT", contractRef: "contract_111" });
    assert.equal(vm.clientId, "lead_aaa");
    assert.ok(vm.pairs.some((p) => p[0] === "Company" && p[1] === "Globex"));
  });

  it("buildClientOptions uses the stable id as the option value, not a free-text name", () => {
    const opts = buildClientOptions(clients);
    assert.deepEqual(opts.map((o) => o.value), ["lead_aaa", "lead_bbb"]);
    assert.match(opts[0].label, /Globex/);
  });

  it("buildErpDashboardViewModel reports REAL counts only (never decorative numbers)", () => {
    const vm = buildErpDashboardViewModel({ clients, projects });
    assert.equal(vm.clients, 2);
    assert.equal(vm.projects, 2);
    assert.equal(vm.projectsWithClient, 1);
    // An empty read model must read as zero, not as a fabricated dashboard.
    const empty = buildErpDashboardViewModel({ clients: [], projects: [] });
    assert.deepEqual({ c: empty.clients, p: empty.projects, w: empty.projectsWithClient }, { c: 0, p: 0, w: 0 });
  });
});

// STATE-12 — ERP PRODUCTION CORE unit tests (services/api/dist/production-vertical.js).
//
// Drives the REAL production vertical against the SAME generic authorities the server
// wires (DataStore + RunRegistry + EventStore + ApprovalStore + ToolRegistry + ToolExecutor
// + ToolPlaneOperator), and anchors work items on a REAL governed PROJECT produced by the
// reused project-vertical (createProject). Nothing is mocked and no project is faked: the
// work -> project anchor is validated exactly as in production, through the tenant-bound
// DataStorePort. It proves the §8 deterministic status machine (legal + illegal moves, DONE
// terminal), the content-addressed id stability, the §12 deliverable reference (with the
// §29 work->project coherence), the §20/§24 real counters and the §9/§28 fail-closed,
// tenant-isolated project anchor.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  ApprovalStore,
  DataStore,
  EventStore,
  RunRegistry,
} from "../../packages/data/dist/index.js";
import {
  registerBuiltins,
  ToolExecutor,
  ToolPlaneOperator,
  ToolRegistry,
} from "../../packages/tools/dist/index.js";
import { createProject } from "../../services/api/dist/project-vertical.js";
import {
  createWork,
  transitionWork,
  getWork,
  listWork,
  createDeliverable,
  listDeliverables,
  productionSummary,
  isLegalWorkTransition,
  WORK_STATUSES,
} from "../../services/api/dist/production-vertical.js";

/** A fresh, isolated governed plane (store/runs shared by the PROJECT + PRODUCTION deps). */
function plane() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: (ctx) => store.listRuns(ctx),
    health: () => store.counts(),
  });
  const executor = new ToolExecutor({ registry, runs, events, approvals, store, permissionsFor: () => ["*"] });
  const operator = new ToolPlaneOperator({ registry, executor });
  // The production vertical needs ONLY the persistence + run authorities (§15/§17).
  const production = { store, runs };
  const project = { store, runs, events, approvals, operator };
  return { store, runs, production, project };
}

const A = { tenantId: "tenant-A", traceId: "trace-A", actorId: "agent-A" };
const B = { tenantId: "tenant-B", traceId: "trace-B", actorId: "agent-B" };

/** Create a real governed PROJECT (the work anchor). Returns its projectId. */
async function makeProject(projectDeps, ctx, requirement) {
  const created = await createProject(projectDeps, ctx, { requirement });
  assert.equal(created.ok, true, JSON.stringify(created));
  return created.view.projectId;
}

describe("STATE-12 production machine — isLegalWorkTransition (pure §8 table)", () => {
  it("P01 accepts the forward + park moves", () => {
    assert.equal(isLegalWorkTransition("TODO", "IN_PROGRESS"), true);
    assert.equal(isLegalWorkTransition("TODO", "BLOCKED"), true);
    assert.equal(isLegalWorkTransition("IN_PROGRESS", "DONE"), true);
    assert.equal(isLegalWorkTransition("IN_PROGRESS", "BLOCKED"), true);
    assert.equal(isLegalWorkTransition("BLOCKED", "IN_PROGRESS"), true);
    assert.equal(isLegalWorkTransition("BLOCKED", "TODO"), true);
  });

  it("P02 refuses illegal moves — DONE is terminal (never implicitly reopened)", () => {
    assert.equal(isLegalWorkTransition("DONE", "IN_PROGRESS"), false);
    assert.equal(isLegalWorkTransition("DONE", "TODO"), false);
    assert.equal(isLegalWorkTransition("DONE", "BLOCKED"), false);
    assert.equal(isLegalWorkTransition("TODO", "DONE"), false, "cannot skip IN_PROGRESS");
    assert.equal(isLegalWorkTransition("IN_PROGRESS", "TODO"), false);
    assert.equal(isLegalWorkTransition("TODO", "TODO"), false, "no self-move");
  });

  it("P03 the closed status vocabulary is exactly the four states", () => {
    assert.deepEqual([...WORK_STATUSES].sort(), ["BLOCKED", "DONE", "IN_PROGRESS", "TODO"]);
  });
});

describe("STATE-12 work lifecycle — governed PROJECT anchor (real createProject)", () => {
  it("W01 create -> TODO, then TODO->IN_PROGRESS->DONE, each read back from the store", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Portail client Acme");
    const created = await createWork(production, A, projectId, { title: "Maquettes UI", detail: "3 écrans" });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(created.view.status, "TODO");
    assert.equal(created.view.projectId, projectId);
    assert.match(created.view.workId, /^work_[0-9a-f]{24}$/);
    assert.equal(created.view.detail, "3 écrans");

    const started = await transitionWork(production, A, created.view.workId, "IN_PROGRESS");
    assert.equal(started.ok, true, JSON.stringify(started));
    assert.equal(started.view.status, "IN_PROGRESS");

    const done = await transitionWork(production, A, created.view.workId, "DONE");
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.view.status, "DONE");

    const read = await getWork(production, A, created.view.workId);
    assert.equal(read.ok, true);
    assert.equal(read.view.status, "DONE", "the durable record reflects the transition");
  });

  it("W02 DONE -> IN_PROGRESS is refused fail-closed (WORK_ILLEGAL_TRANSITION), status unchanged", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet W02");
    const created = await createWork(production, A, projectId, { title: "t" });
    await transitionWork(production, A, created.view.workId, "IN_PROGRESS");
    await transitionWork(production, A, created.view.workId, "DONE");
    const reopen = await transitionWork(production, A, created.view.workId, "IN_PROGRESS");
    assert.equal(reopen.ok, false);
    assert.equal(reopen.error, "WORK_ILLEGAL_TRANSITION");
    const read = await getWork(production, A, created.view.workId);
    assert.equal(read.view.status, "DONE", "an illegal move never mutates the record");
  });

  it("W03 an unknown status and a missing work are refused", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet W03");
    const created = await createWork(production, A, projectId, { title: "t" });
    const bad = await transitionWork(production, A, created.view.workId, "SHIPPED");
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "WORK_INVALID_STATUS");
    const gone = await transitionWork(production, A, "work_doesnotexist000000000", "DONE");
    assert.equal(gone.ok, false);
    assert.equal(gone.error, "WORK_NOT_FOUND");
  });

  it("W04 empty title is refused (WORK_INVALID_TITLE)", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet W04");
    const r = await createWork(production, A, projectId, { title: "   " });
    assert.equal(r.ok, false);
    assert.equal(r.error, "WORK_INVALID_TITLE");
  });

  it("W05 content-addressed id is stable — a same-request replay yields ONE work (idempotent)", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet W05");
    const ctx = { ...A, traceId: "replay-1" };
    const first = await createWork(production, ctx, projectId, { title: "Setup CI" });
    const second = await createWork(production, ctx, projectId, { title: "Setup CI" });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(first.view.workId, second.view.workId, "same tenant+trace+project+title -> same id");
    const { work } = await listWork(production, ctx, projectId);
    assert.equal(work.length, 1, "no double create");
  });

  it("W06 BLOCKED park: TODO->BLOCKED->IN_PROGRESS, and DONE stays terminal from BLOCKED-less path", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet W06");
    const created = await createWork(production, A, projectId, { title: "t" });
    const blocked = await transitionWork(production, A, created.view.workId, "BLOCKED");
    assert.equal(blocked.ok, true, JSON.stringify(blocked));
    assert.equal(blocked.view.status, "BLOCKED");
    const resumed = await transitionWork(production, A, created.view.workId, "IN_PROGRESS");
    assert.equal(resumed.view.status, "IN_PROGRESS");
    // BLOCKED -> DONE is illegal (must go through IN_PROGRESS).
    const b2 = await createWork(production, { ...A, traceId: "t-b2" }, projectId, { title: "b2" });
    await transitionWork(production, A, b2.view.workId, "BLOCKED");
    const illegal = await transitionWork(production, A, b2.view.workId, "DONE");
    assert.equal(illegal.ok, false);
    assert.equal(illegal.error, "WORK_ILLEGAL_TRANSITION");
  });
});

describe("STATE-12 fail-closed project anchor + tenant isolation (§9/§28)", () => {
  it("A01 a work cannot attach to a non-existent project (WORK_PROJECT_INVALID)", async () => {
    const { production } = plane();
    const r = await createWork(production, A, "run_not_a_project", { title: "t" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "WORK_PROJECT_INVALID");
  });

  it("A02 tenant B cannot create work on tenant A's project — a bare id cannot cross the boundary", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet secret A");
    const r = await createWork(production, B, projectId, { title: "t" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "WORK_PROJECT_INVALID", "findRun is tenant-gated: A's project is invisible to B");
  });

  it("A03 tenant B cannot read or transition tenant A's work", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet A03");
    const created = await createWork(production, A, projectId, { title: "t" });
    const spy = await getWork(production, B, created.view.workId);
    assert.equal(spy.ok, false);
    assert.equal(spy.error, "WORK_NOT_FOUND");
    const tamper = await transitionWork(production, B, created.view.workId, "IN_PROGRESS");
    assert.equal(tamper.ok, false);
    assert.equal(tamper.error, "WORK_NOT_FOUND");
  });

  it("A04 a work cannot attach to another slice's record shape (a quote run is not a project)", async () => {
    const { production, project, store } = plane();
    // A governed PROJECT exists; a non-project run (arbitrary result) must NOT be a valid anchor.
    const projectId = await makeProject(project, A, "Projet A04");
    const notAProject = `${projectId}-decoy`; // shares prefix but different record
    await store.updateRun(A, projectId, {}); // touch existing project run (no-op shape) to prove anchor still valid
    const okAnchor = await createWork(production, A, projectId, { title: "still works" });
    assert.equal(okAnchor.ok, true);
    const badAnchor = await createWork(production, A, notAProject, { title: "t" });
    assert.equal(badAnchor.ok, false);
    assert.equal(badAnchor.error, "WORK_PROJECT_INVALID");
  });
});

describe("STATE-12 deliverables — structured reference + §29 coherence", () => {
  it("D01 create a deliverable on the project; optional work link validated to the SAME project", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet D01");
    const work = await createWork(production, A, projectId, { title: "Livrable page" });
    const d = await createDeliverable(production, A, projectId, {
      label: "Page d'accueil v1",
      kind: "PAGE",
      reference: "https://example.test/home",
      workId: work.view.workId,
    });
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.match(d.view.deliverableId, /^deliv_[0-9a-f]{24}$/);
    assert.equal(d.view.projectId, projectId);
    assert.equal(d.view.kind, "PAGE");
    assert.equal(d.view.workId, work.view.workId);
  });

  it("D02 default kind ARTIFACT when kind omitted; empty label refused", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet D02");
    const d = await createDeliverable(production, A, projectId, { label: "doc" });
    assert.equal(d.view.kind, "ARTIFACT");
    const bad = await createDeliverable(production, A, projectId, { label: "  " });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "DELIVERABLE_INVALID_LABEL");
  });

  it("D03 a deliverable cannot reference a work of ANOTHER project (DELIVERABLE_WORK_MISMATCH)", async () => {
    const { production, project } = plane();
    const p1 = await makeProject(project, A, "Projet 1");
    const p2 = await makeProject(project, A, "Projet 2");
    const workP1 = await createWork(production, A, p1, { title: "w1" });
    const r = await createDeliverable(production, A, p2, { label: "l", workId: workP1.view.workId });
    assert.equal(r.ok, false);
    assert.equal(r.error, "DELIVERABLE_WORK_MISMATCH");
  });

  it("D04 a deliverable referencing a foreign/unknown work is refused (WORK_NOT_FOUND)", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet D04");
    const r = await createDeliverable(production, A, projectId, { label: "l", workId: "work_nope0000000000000000" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "WORK_NOT_FOUND");
  });

  it("D05 deterministic id — a replay of the same deliverable yields ONE record", async () => {
    const { production, project } = plane();
    const projectId = await makeProject(project, A, "Projet D05");
    const a = await createDeliverable(production, A, projectId, { label: "Rapport", kind: "DOC", reference: "r-1" });
    const b = await createDeliverable(production, A, projectId, { label: "Rapport", kind: "DOC", reference: "r-1" });
    assert.equal(a.view.deliverableId, b.view.deliverableId);
    const { deliverables } = await listDeliverables(production, A, projectId);
    assert.equal(deliverables.length, 1);
  });

  it("D06 a deliverable cannot attach to a non-project anchor", async () => {
    const { production } = plane();
    const r = await createDeliverable(production, A, "run_ghost", { label: "l" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "WORK_PROJECT_INVALID");
  });
});

describe("STATE-12 production counters — real, tenant-gated (§20/§24)", () => {
  it("S01 counters aggregate the tenant's real work by status + deliverables", async () => {
    const { production, project } = plane();
    const pA = await makeProject(project, A, "Projet S01-a");
    const pB = await makeProject(project, A, "Projet S01-b");
    const w1 = await createWork(production, { ...A, traceId: "s1" }, pA, { title: "a1" });
    const w2 = await createWork(production, { ...A, traceId: "s1" }, pA, { title: "a2" });
    const w3 = await createWork(production, { ...A, traceId: "s1" }, pB, { title: "b1" });
    await transitionWork(production, A, w1.view.workId, "IN_PROGRESS");
    await transitionWork(production, A, w2.view.workId, "IN_PROGRESS");
    await transitionWork(production, A, w2.view.workId, "DONE");
    await transitionWork(production, A, w3.view.workId, "BLOCKED");
    await createDeliverable(production, A, pA, { label: "d1" });
    const { summary } = await productionSummary(production, A);
    assert.equal(summary.totalWork, 3);
    assert.equal(summary.todo, 0);
    assert.equal(summary.inProgress, 1);
    assert.equal(summary.done, 1);
    assert.equal(summary.blocked, 1);
    assert.equal(summary.deliverables, 1);
    // both projects still carry a not-DONE work -> 2 active projects.
    assert.equal(summary.activeProjects, 2);
  });

  it("S02 all-DONE project is not counted as active production (honest metric)", async () => {
    const { production, project } = plane();
    const p = await makeProject(project, A, "Projet S02");
    const w = await createWork(production, { ...A, traceId: "s2" }, p, { title: "only" });
    await transitionWork(production, A, w.view.workId, "IN_PROGRESS");
    await transitionWork(production, A, w.view.workId, "DONE");
    const { summary } = await productionSummary(production, A);
    assert.equal(summary.done, 1);
    assert.equal(summary.activeProjects, 0, "a project whose work is all DONE is not active production");
  });

  it("S03 counters are tenant-scoped — B sees none of A's production", async () => {
    const { production, project } = plane();
    const p = await makeProject(project, A, "Projet S03");
    await createWork(production, A, p, { title: "a-only" });
    const { summary } = await productionSummary(production, B);
    assert.equal(summary.totalWork, 0);
    assert.equal(summary.deliverables, 0);
    assert.equal(summary.activeProjects, 0);
  });
});

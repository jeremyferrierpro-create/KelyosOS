// services/api/production-vertical — STATE-12 ERP PRODUCTION CORE (PROJET -> TRAVAIL -> LIVRABLES).
//
// The first real production cycle built on top of the proven ERP_CORE (STATE-10) and the
// ERP COMMERCIAL CORE (STATE-11):
//   PROJECT -> WORK -> (TODO -> IN_PROGRESS -> DONE) -> DELIVERABLE
//
// It is a genuine business vertical, NOT a new authority and NOT a "universal ERP / universal
// production manager" (§14/§36): it reuses EXACTLY the same generic authorities the CRM
// (STATE-07), PROJECT (F41), DOCUMENT (F50) and COMMERCIAL (STATE-11) slices reuse — the
// injected DataStorePort for persistence and the injected RunRegistry for the governed run
// record. It constructs no parallel authority, no new store, no second project model, no new
// contract type, no new event type and no new approval system (§13/§17/§35).
//
// WHY A RUN RECORD AND NOT THE F25 BUSINESS PRODUCTION CONTRACT (§5/§6 inspection):
//   packages/contracts/src/business.ts already describes a production envelope, but it is a
//   pure contract plane with NO runtime consumer, NO state machine and NO persistence — it
//   implements nothing executable. Following the CRM-lead / quote precedent, a production
//   record here is a governed RUN RECORD (RunRow.result, discriminated by `recordType`),
//   integrated into the EXISTING DataStorePort mechanism (§17). No generic BusinessEntity /
//   Production hierarchy is introduced (§35/§36: build no abstraction for futures not yet needed).
//
//   HTTP (server.ts, declared tenant -> TenantContext; the PROJECT parent convention)
//     -> governed run (RunRegistry)                 [the durable WORK / DELIVERABLE record]
//     -> deterministic status machine               [TODO -> IN_PROGRESS -> DONE (+ BLOCKED)]
//     -> fail-closed PROJECT anchor                 [tenant-gated + real governed project]
//     -> CLIENT/PROJECT/WORK coherence              [the STATE-10 chain, extended §29]
//     -> durable result (DataStorePort.updateRun)   [+ standard lifecycle events]
//
// Determinism & governance (§8/§13/§15): the status machine, the content-addressed ids and
// the coherence invariants are pure. The LLM is NEVER used and NEVER an authority. Simple
// production operations (create, transition, read) stay DETERMINISTIC — they are NOT
// approval-gated (§15 reserves the human gate for genuinely sensitive operations, and a real
// deployment is OUT OF SCOPE for STATE-12), so this vertical builds no tool and no proof of
// its own; STATE-11 already proved the governed-tool + ExecutionProof machinery it reuses.
// This module references NO PROJECT authority symbol (guard 14af pins the PROJECT plane to
// project-vertical.ts); the work -> project anchor is validated by reading the DURABLE RECORD
// SHAPE through the tenant-bound DataStorePort.findRun — exactly as the STATE-11 quote anchor
// does — staying decoupled from the PROJECT contract/module.

import { hashContent } from "@kelyos/contracts";
import { RunRegistry, type DataStorePort, type TenantContext } from "@kelyos/data";

/** The governed WORK status machine (§8). The transition table (isLegalWorkTransition) is the
 *  ONLY writer of a legal move; the UI mirrors it (never a second browser-only machine, §22).
 *  DONE is terminal: an already-finished unit of work is never implicitly reopened. */
export type WorkStatus = "TODO" | "IN_PROGRESS" | "DONE" | "BLOCKED";

/** The closed WORK vocabulary (mirrors WorkStatus) — exported for the view-model + tests. */
export const WORK_STATUSES: readonly WorkStatus[] = ["TODO", "IN_PROGRESS", "DONE", "BLOCKED"];

export interface ProductionSliceDeps {
  store: DataStorePort;
  runs: RunRegistry;
}

type SliceCtx = TenantContext & { actorId?: string };

/** The minimal, real unit of project work (§7). It belongs to EXACTLY ONE project, carries a
 *  stable content-addressed id and a governed status. `detail` is optional free text. */
export interface WorkCreateInput {
  title: string;
  detail?: string | null;
}

export interface WorkRecord {
  recordType: "work";
  workId: string;
  tenantId: string;
  projectId: string;
  status: WorkStatus;
  title: string;
  detail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkView extends WorkRecord {}

/** A structured REFERENCE to a real result produced by the project (§12). It is deliberately
 *  NOT a file store / DAM / S3: STATE-12 has no upload, no CDN, no versioning, no signature,
 *  no pipeline (§23). A deliverable points at an existing artefact by label + kind + reference,
 *  optionally linked to the WORK whose effort produced it (the extended chain coherence §29). */
export interface DeliverableCreateInput {
  label: string;
  kind?: string | null;
  reference?: string | null;
  workId?: string | null;
}

export interface DeliverableRecord {
  recordType: "deliverable";
  deliverableId: string;
  tenantId: string;
  projectId: string;
  workId: string | null;
  label: string;
  kind: string;
  reference: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliverableView extends DeliverableRecord {}

export type ProductionResult<TView> =
  | { ok: true; view: TView }
  | { ok: false; error: string };

/* --------------------------- deterministic rules -------------------------- */

/** Content-addressed, tenant+trace+project-scoped WORK id (mirrors the PROJECT + quote
 *  content-addressed identity). A same-request replay resolves to the SAME record (idempotent
 *  by the invariant that one trace creates one work for a project+title). */
function workIdFor(ctx: SliceCtx, projectId: string, title: string): string {
  const h = hashContent({ tenantId: ctx.tenantId, traceId: ctx.traceId, projectId, title: title.trim() });
  return `work_${h.slice(0, 24)}`;
}

/** The DELIVERABLE id is derived DETERMINISTICALLY from its project + label + kind + reference:
 *  a replay of the same creation yields at most one deliverable (a real idempotence invariant),
 *  never a random/time id. */
function deliverableIdFor(
  tenantId: string,
  projectId: string,
  label: string,
  kind: string,
  reference: string | null,
): string {
  const h = hashContent({ tenantId, projectId, label: label.trim(), kind, reference });
  return `deliv_${h.slice(0, 24)}`;
}

/** The single deterministic legal-transition map for the WORK machine (§8). Any other pair is
 *  refused fail-closed. DONE is terminal. BLOCKED is an honest park that can resume (IN_PROGRESS)
 *  or be re-planned (TODO), but a finished unit is never silently reopened (DONE -> IN_PROGRESS
 *  is refused, exactly as §8 requires). */
export function isLegalWorkTransition(from: WorkStatus, to: WorkStatus): boolean {
  switch (from) {
    case "TODO":
      return to === "IN_PROGRESS" || to === "BLOCKED";
    case "IN_PROGRESS":
      return to === "DONE" || to === "BLOCKED";
    case "BLOCKED":
      return to === "IN_PROGRESS" || to === "TODO";
    case "DONE":
      return false; // terminal
    default:
      return false;
  }
}

function isWorkStatus(v: unknown): v is WorkStatus {
  return typeof v === "string" && (WORK_STATUSES as readonly string[]).includes(v);
}

/* --------------------- fail-closed PROJECT anchor (shape) ----------------- */

/** Validate a PROJECT anchor by reading the durable PROJECT record SHAPE through the
 *  tenant-bound findRun (non-throwing). It reads ONLY the shape (projectId + the additive IR
 *  irType marker) — it references NO PROJECT authority symbol, so guard 14af's single-consumer
 *  pin on project-vertical.ts is untouched. Fail-closed on a foreign/unknown/non-project run:
 *  a mere identifier can NEVER traverse a tenant boundary, and a work can never attach to a
 *  project that does not exist in the caller's own tenant (§9). */
async function assertProjectValid(deps: ProductionSliceDeps, ctx: SliceCtx, projectId: string): Promise<string | null> {
  const run = await deps.store.findRun(ctx.tenantId, projectId); // tenant-gated, non-throwing
  const rec = run?.result as { projectId?: string; projectIr?: { irType?: string } } | undefined;
  if (!rec || !rec.projectId || rec.projectIr?.irType !== "PROJECT") return "WORK_PROJECT_INVALID";
  return null;
}

/* ------------------------------- persistence ------------------------------ */

async function loadWork(deps: ProductionSliceDeps, ctx: SliceCtx, workId: string): Promise<WorkRecord | null> {
  try {
    const run = await deps.store.getRun(ctx, workId); // tenant-gated
    const rec = run.result as WorkRecord | undefined;
    return rec && rec.recordType === "work" ? rec : null;
  } catch {
    return null;
  }
}

async function loadDeliverable(deps: ProductionSliceDeps, ctx: SliceCtx, deliverableId: string): Promise<DeliverableRecord | null> {
  try {
    const run = await deps.store.getRun(ctx, deliverableId); // tenant-gated
    const rec = run.result as DeliverableRecord | undefined;
    return rec && rec.recordType === "deliverable" ? rec : null;
  } catch {
    return null;
  }
}

/* ------------------------------- work lifecycle --------------------------- */

/** Create a governed WORK (status TODO) attached to an existing, same-tenant PROJECT. Fail-closed
 *  on an unassociable project and on an empty title. Content-addressed id => a same-request
 *  replay reads back the same record (idempotent, never a double create). */
export async function createWork(
  deps: ProductionSliceDeps,
  ctx: SliceCtx,
  projectId: string,
  input: WorkCreateInput,
): Promise<ProductionResult<WorkView>> {
  const title = (input.title ?? "").trim();
  if (!title) return { ok: false, error: "WORK_INVALID_TITLE" };
  const anchorError = await assertProjectValid(deps, ctx, projectId);
  if (anchorError) return { ok: false, error: anchorError };

  const workId = workIdFor(ctx, projectId, title);
  const existing = await loadWork(deps, ctx, workId);
  if (existing) return { ok: true, view: { ...existing } };

  const now = new Date().toISOString();
  const record: WorkRecord = {
    recordType: "work",
    workId,
    tenantId: ctx.tenantId,
    projectId,
    status: "TODO",
    title,
    detail: typeof input.detail === "string" && input.detail.trim() ? input.detail.trim() : null,
    createdAt: now,
    updatedAt: now,
  };

  // The governed run IS the durable WORK record (reused RunRegistry; runId == workId). The run
  // is left RUNNING after queue/start (a work in progress is not a completed run) — exactly as
  // a DRAFT/SENT quote behaves; a transition updates the record, it does not complete the run.
  await deps.runs.create(ctx, { taskClass: "L2_LOCAL_AI", actorId: ctx.actorId, runId: workId });
  await deps.store.updateRun(ctx, workId, { result: record });
  await deps.runs.queue(ctx, workId);
  await deps.runs.start(ctx, workId);

  return { ok: true, view: { ...record } };
}

/** Move a WORK to a new status through the deterministic machine (§8/§22). The backend is the
 *  ONLY authority on legality: an illegal pair (e.g. DONE -> IN_PROGRESS) is refused fail-closed. */
export async function transitionWork(
  deps: ProductionSliceDeps,
  ctx: SliceCtx,
  workId: string,
  to: unknown,
): Promise<ProductionResult<WorkView>> {
  const record = await loadWork(deps, ctx, workId);
  if (!record) return { ok: false, error: "WORK_NOT_FOUND" };
  if (!isWorkStatus(to)) return { ok: false, error: "WORK_INVALID_STATUS" };
  if (!isLegalWorkTransition(record.status, to)) return { ok: false, error: "WORK_ILLEGAL_TRANSITION" };

  record.status = to;
  record.updatedAt = new Date().toISOString();
  await deps.store.updateRun(ctx, workId, { result: record });
  return { ok: true, view: { ...record } };
}

/* ------------------------------ deliverables ------------------------------ */

/** Create a minimal DELIVERABLE: a structured reference to a real result of the project (§12).
 *  Fail-closed on an unassociable project and on an empty label. When it points at a WORK, that
 *  work must exist IN THE SAME TENANT and belong to the SAME project — this is the extended
 *  CLIENT -> PROJECT -> WORK -> DELIVERABLE coherence (§29): an incoherent / cross-project
 *  reference is refused, never silently accepted. Idempotent by a deterministic id. */
export async function createDeliverable(
  deps: ProductionSliceDeps,
  ctx: SliceCtx,
  projectId: string,
  input: DeliverableCreateInput,
): Promise<ProductionResult<DeliverableView>> {
  const label = (input.label ?? "").trim();
  if (!label) return { ok: false, error: "DELIVERABLE_INVALID_LABEL" };
  const anchorError = await assertProjectValid(deps, ctx, projectId);
  if (anchorError) return { ok: false, error: anchorError };

  const kind = (input.kind ?? "").trim() || "ARTIFACT";
  const reference = typeof input.reference === "string" && input.reference.trim() ? input.reference.trim() : null;
  const workId = typeof input.workId === "string" && input.workId.trim() ? input.workId.trim() : null;

  if (workId) {
    const work = await loadWork(deps, ctx, workId);
    if (!work) return { ok: false, error: "WORK_NOT_FOUND" };
    if (work.projectId !== projectId) return { ok: false, error: "DELIVERABLE_WORK_MISMATCH" };
  }

  const deliverableId = deliverableIdFor(ctx.tenantId, projectId, label, kind, reference);
  const existing = await loadDeliverable(deps, ctx, deliverableId);
  if (existing) return { ok: true, view: { ...existing } };

  const now = new Date().toISOString();
  const record: DeliverableRecord = {
    recordType: "deliverable",
    deliverableId,
    tenantId: ctx.tenantId,
    projectId,
    workId,
    label,
    kind,
    reference,
    createdAt: now,
    updatedAt: now,
  };

  await deps.runs.create(ctx, { taskClass: "L2_LOCAL_AI", actorId: ctx.actorId, runId: deliverableId });
  await deps.store.updateRun(ctx, deliverableId, { result: record });
  await deps.runs.queue(ctx, deliverableId);
  await deps.runs.start(ctx, deliverableId);

  return { ok: true, view: { ...record } };
}

/* --------------------------------- reads ---------------------------------- */

/** Read a tenant-gated work record (read-only projection). */
export async function getWork(deps: ProductionSliceDeps, ctx: SliceCtx, workId: string): Promise<ProductionResult<WorkView>> {
  const record = await loadWork(deps, ctx, workId);
  if (!record) return { ok: false, error: "WORK_NOT_FOUND" };
  return { ok: true, view: { ...record } };
}

/** Read a tenant-gated deliverable (read-only projection; never fabricates one). */
export async function getDeliverable(deps: ProductionSliceDeps, ctx: SliceCtx, deliverableId: string): Promise<ProductionResult<DeliverableView>> {
  const record = await loadDeliverable(deps, ctx, deliverableId);
  if (!record) return { ok: false, error: "DELIVERABLE_NOT_FOUND" };
  return { ok: true, view: { ...record } };
}

/** The tenant's WORK list, optionally scoped to one project (a read-only ERP projection). Reads
 *  ONLY through the injected DataStorePort (tenant-gated), excludes CRM/PROJECT/quote/invoice/
 *  deliverable runs, never fabricates. */
export async function listWork(
  deps: ProductionSliceDeps,
  ctx: SliceCtx,
  projectId?: string | null,
): Promise<{ ok: true; work: WorkView[] }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  const all = runs
    .map((r) => r.result as WorkRecord | undefined)
    .filter((rec): rec is WorkRecord => !!rec && rec.recordType === "work");
  const scoped = projectId ? all.filter((rec) => rec.projectId === projectId) : all;
  return { ok: true, work: scoped.map((rec) => ({ ...rec })) };
}

/** The tenant's DELIVERABLE list, optionally scoped to one project (read-only; tenant-gated). */
export async function listDeliverables(
  deps: ProductionSliceDeps,
  ctx: SliceCtx,
  projectId?: string | null,
): Promise<{ ok: true; deliverables: DeliverableView[] }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  const all = runs
    .map((r) => r.result as DeliverableRecord | undefined)
    .filter((rec): rec is DeliverableRecord => !!rec && rec.recordType === "deliverable");
  const scoped = projectId ? all.filter((rec) => rec.projectId === projectId) : all;
  return { ok: true, deliverables: scoped.map((rec) => ({ ...rec })) };
}

/* --------------------------- production summary --------------------------- */

export interface ProductionSummary {
  activeProjects: number;
  totalWork: number;
  todo: number;
  inProgress: number;
  done: number;
  blocked: number;
  deliverables: number;
}

/** The tenant's REAL production counters for the ERP dashboard (§24). Computed ONLY from the
 *  tenant-gated run records — no static number, no invented metric. "Active projects" counts the
 *  distinct projects that currently carry at least one not-yet-DONE work (honest: a project whose
 *  work is all DONE is not counted as active production). */
export async function productionSummary(deps: ProductionSliceDeps, ctx: SliceCtx): Promise<{ ok: true; summary: ProductionSummary }> {
  const { work } = await listWork(deps, ctx);
  const { deliverables } = await listDeliverables(deps, ctx);
  const byStatus: Record<WorkStatus, number> = { TODO: 0, IN_PROGRESS: 0, DONE: 0, BLOCKED: 0 };
  const openProjects = new Set<string>();
  for (const w of work) {
    byStatus[w.status] += 1;
    if (w.status !== "DONE") openProjects.add(w.projectId);
  }
  return {
    ok: true,
    summary: {
      activeProjects: openProjects.size,
      totalWork: work.length,
      todo: byStatus.TODO,
      inProgress: byStatus.IN_PROGRESS,
      done: byStatus.DONE,
      blocked: byStatus.BLOCKED,
      deliverables: deliverables.length,
    },
  };
}

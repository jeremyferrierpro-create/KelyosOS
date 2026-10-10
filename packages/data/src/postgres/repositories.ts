// @kelyos/data/postgres/repositories — explicit SQL + thin, typed,
// tenant-gated mappers (mission §6). NO ORM. Every business statement binds
// tenant_id as a parameter (never string-concatenated) and, at the pool layer,
// also sets app.tenant_id so RLS applies (defense in depth). These functions
// operate on a PgClient so they run inside a caller-managed transaction.

import { DataError, type TenantContext } from "../context.js";
import {
  newId,
  type ApprovalRow,
  type RunEventRow,
  type RunRow,
  type ToolExecutionRow,
  type ToolRow,
  type TenantRow,
  type UserRow,
} from "../store.js";
import type { IdempotencyRow } from "../port.js";
import type { PgClient, QueryResultRow } from "./pool.js";

type Row = QueryResultRow;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ""));
const nz = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function rowToRun(r: Row): RunRow {
  return {
    runId: String(r.run_id),
    tenantId: String(r.tenant_id),
    traceId: String(r.trace_id),
    actorId: nz(r.actor_id),
    taskClass: String(r.task_class),
    toolName: nz(r.tool_name),
    status: r.status as RunRow["status"],
    createdAt: iso(r.created_at),
    startedAt: r.started_at == null ? null : iso(r.started_at),
    finishedAt: r.finished_at == null ? null : iso(r.finished_at),
    result: r.result ?? undefined,
    idempotencyKey: nz(r.idempotency_key),
  };
}

function rowToEvent(r: Row): RunEventRow {
  const payload = typeof r.payload === "string" ? (JSON.parse(r.payload) as Record<string, unknown>) : ((r.payload ?? {}) as Record<string, unknown>);
  return {
    seq: Number(r.run_seq ?? r.seq ?? 0),
    eventId: String(r.event_id),
    runId: String(r.run_id),
    tenantId: String(r.tenant_id),
    traceId: String(r.trace_id),
    type: String(r.type),
    at: iso(r.at),
    payload,
  };
}

function rowToApproval(r: Row): ApprovalRow {
  return {
    approvalId: String(r.approval_id),
    tenantId: String(r.tenant_id),
    traceId: String(r.trace_id),
    runId: nz(r.run_id),
    toolId: String(r.tool_id),
    actorId: String(r.actor_id),
    status: r.status as ApprovalRow["status"],
    requestedAt: iso(r.requested_at),
    resolvedAt: r.resolved_at == null ? null : iso(r.resolved_at),
    ttlMs: Number(r.ttl_ms ?? 900000),
  };
}

function rowToExecution(r: Row): ToolExecutionRow {
  return {
    executionId: String(r.execution_id),
    runId: String(r.run_id),
    tenantId: String(r.tenant_id),
    traceId: String(r.trace_id),
    toolId: String(r.tool_id),
    status: r.status as ToolExecutionRow["status"],
    startedAt: iso(r.started_at),
    finishedAt: r.finished_at == null ? null : iso(r.finished_at),
    error: nz(r.error),
  };
}

function rowToIdempotency(r: Row): IdempotencyRow {
  return {
    tenantId: String(r.tenant_id),
    scope: String(r.scope),
    idempotencyKey: String(r.idempotency_key),
    requestHash: String(r.request_hash),
    runId: nz(r.run_id),
    createdAt: iso(r.created_at),
  };
}

// -- tenants / users ---------------------------------------------------------

export async function ensureTenant(client: PgClient, tenantId: string): Promise<TenantRow> {
  if (!tenantId || !tenantId.trim()) throw new DataError("TENANT_MISSING", "tenantId is required");
  const res = await client.query<Row>(
    "INSERT INTO tenants(tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING RETURNING tenant_id, created_at",
    [tenantId],
  );
  if (res.rows[0]) return { tenantId: String(res.rows[0].tenant_id), createdAt: iso(res.rows[0].created_at) };
  const existing = await client.query<Row>("SELECT tenant_id, created_at FROM tenants WHERE tenant_id = $1", [tenantId]);
  if (!existing.rows[0]) throw new DataError("TENANT_UNAVAILABLE", "tenant could not be ensured");
  return { tenantId: String(existing.rows[0].tenant_id), createdAt: iso(existing.rows[0].created_at) };
}

export async function createUser(client: PgClient, ctx: TenantContext, userId?: string): Promise<UserRow> {
  const id = userId ?? newId("user");
  const res = await client.query<Row>(
    "INSERT INTO users(user_id, tenant_id) VALUES ($1, $2) RETURNING user_id, tenant_id, created_at",
    [id, ctx.tenantId],
  );
  return { userId: id, tenantId: ctx.tenantId, createdAt: iso(res.rows[0]?.created_at) };
}

// -- runs --------------------------------------------------------------------

export async function insertRun(client: PgClient, row: RunRow): Promise<RunRow> {
  if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "run requires tenantId");
  if (!row.traceId || !row.traceId.trim()) throw new DataError("TRACE_MISSING", "run requires traceId");
  const res = await client.query<Row>(
    `INSERT INTO runs(run_id, tenant_id, trace_id, actor_id, task_class, tool_name, status, started_at, finished_at, result, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
     ON CONFLICT (run_id) DO NOTHING
     RETURNING *`,
    [
      row.runId,
      row.tenantId,
      row.traceId,
      row.actorId,
      row.taskClass,
      row.toolName,
      row.status,
      row.startedAt,
      row.finishedAt,
      row.result === undefined ? null : JSON.stringify(row.result),
      row.idempotencyKey ?? null,
    ],
  );
  if (!res.rows[0]) throw new DataError("RUN_CONFLICT", `run ${row.runId} already exists`);
  return rowToRun(res.rows[0]);
}

export async function findRun(client: PgClient, tenantId: string, runId: string): Promise<RunRow | null> {
  const res = await client.query<Row>("SELECT * FROM runs WHERE run_id = $1 AND tenant_id = $2", [runId, tenantId]);
  return res.rows[0] ? rowToRun(res.rows[0]) : null;
}

export async function getRun(client: PgClient, ctx: TenantContext, runId: string): Promise<RunRow> {
  const mine = await findRun(client, ctx.tenantId, runId);
  if (mine) return mine;
  // Distinguish NOT_FOUND from a cross-tenant attempt without leaking content.
  const any = await client.query<Row>("SELECT tenant_id FROM runs WHERE run_id = $1", [runId]);
  if (any.rows[0] && String(any.rows[0].tenant_id) !== ctx.tenantId) {
    throw new DataError("TENANT_DENY", "cross-tenant run access denied");
  }
  throw new DataError("RUN_NOT_FOUND", `run ${runId} not found`);
}

const RUN_COLUMNS: Record<string, string> = {
  status: "status",
  traceId: "trace_id",
  actorId: "actor_id",
  taskClass: "task_class",
  toolName: "tool_name",
  startedAt: "started_at",
  finishedAt: "finished_at",
  result: "result",
};

export async function updateRun(client: PgClient, ctx: TenantContext, runId: string, patch: Partial<RunRow>): Promise<RunRow> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of Object.keys(RUN_COLUMNS)) {
    if (key in patch && patch[key as keyof RunRow] !== undefined) {
      const isResult = key === "result";
      params.push(isResult ? JSON.stringify(patch.result) : (patch as Record<string, unknown>)[key]);
      sets.push(`${RUN_COLUMNS[key]} = $${params.length}${isResult ? "::jsonb" : ""}`);
    }
  }
  if (sets.length === 0) return getRun(client, ctx, runId);
  params.push(runId, ctx.tenantId);
  const res = await client.query<Row>(
    `UPDATE runs SET ${sets.join(", ")} WHERE run_id = $${params.length - 1} AND tenant_id = $${params.length} RETURNING *`,
    params,
  );
  if (!res.rows[0]) return getRun(client, ctx, runId); // surfaces NOT_FOUND / TENANT_DENY
  return rowToRun(res.rows[0]);
}

export async function listRuns(client: PgClient, ctx: TenantContext): Promise<RunRow[]> {
  const res = await client.query<Row>(
    "SELECT * FROM runs WHERE tenant_id = $1 ORDER BY created_at",
    [ctx.tenantId],
  );
  return res.rows.map(rowToRun);
}

// -- events (append-only) ----------------------------------------------------

export async function appendEvent(
  client: PgClient,
  args: { runId: string; tenantId: string; traceId: string; type: string; payload?: Record<string, unknown> },
): Promise<RunEventRow> {
  if (!args.tenantId || !args.tenantId.trim()) throw new DataError("TENANT_MISSING", "event requires tenantId");
  if (!args.traceId || !args.traceId.trim()) throw new DataError("TRACE_MISSING", "event requires traceId");
  const eventId = newId("evt");
  // run_seq is monotone within the run; computed inside the same transaction.
  const seqRes = await client.query<Row>(
    "SELECT COALESCE(MAX(run_seq), 0) + 1 AS next FROM run_events WHERE run_id = $1",
    [args.runId],
  );
  const nextSeq = Number(seqRes.rows[0]?.next ?? 1);
  const res = await client.query<Row>(
    `INSERT INTO run_events(event_id, run_id, tenant_id, trace_id, type, payload, run_seq)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING *`,
    [eventId, args.runId, args.tenantId, args.traceId, args.type, JSON.stringify(args.payload ?? {}), nextSeq],
  );
  return rowToEvent(res.rows[0]!);
}

export async function listEvents(client: PgClient, ctx: TenantContext, runId: string): Promise<RunEventRow[]> {
  await getRun(client, ctx, runId); // tenant gate first
  const res = await client.query<Row>(
    "SELECT * FROM run_events WHERE run_id = $1 AND tenant_id = $2 ORDER BY run_seq",
    [runId, ctx.tenantId],
  );
  return res.rows.map(rowToEvent);
}

// -- approvals ---------------------------------------------------------------

export async function insertApproval(client: PgClient, row: ApprovalRow): Promise<ApprovalRow> {
  if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "approval requires tenantId");
  const res = await client.query<Row>(
    `INSERT INTO approvals(approval_id, tenant_id, trace_id, run_id, tool_id, actor_id, status, requested_at, resolved_at, ttl_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      row.approvalId,
      row.tenantId,
      row.traceId,
      row.runId,
      row.toolId,
      row.actorId,
      row.status,
      row.requestedAt,
      row.resolvedAt,
      row.ttlMs,
    ],
  );
  return rowToApproval(res.rows[0]!);
}

export async function getApproval(client: PgClient, ctx: TenantContext, approvalId: string): Promise<ApprovalRow> {
  const res = await client.query<Row>(
    "SELECT * FROM approvals WHERE approval_id = $1 AND tenant_id = $2",
    [approvalId, ctx.tenantId],
  );
  if (res.rows[0]) return rowToApproval(res.rows[0]);
  const any = await client.query<Row>("SELECT tenant_id FROM approvals WHERE approval_id = $1", [approvalId]);
  if (any.rows[0] && String(any.rows[0].tenant_id) !== ctx.tenantId) {
    throw new DataError("TENANT_DENY", "cross-tenant approval access denied");
  }
  throw new DataError("APPROVAL_NOT_FOUND", `approval ${approvalId} not found`);
}

export async function updateApproval(
  client: PgClient,
  ctx: TenantContext,
  approvalId: string,
  patch: Partial<ApprovalRow>,
): Promise<ApprovalRow> {
  const cols: Record<string, string> = { status: "status", resolvedAt: "resolved_at", ttlMs: "ttl_ms" };
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of Object.keys(cols)) {
    if (key in patch && patch[key as keyof ApprovalRow] !== undefined) {
      params.push((patch as Record<string, unknown>)[key]);
      sets.push(`${cols[key]} = $${params.length}`);
    }
  }
  if (sets.length === 0) return getApproval(client, ctx, approvalId);
  params.push(approvalId, ctx.tenantId);
  const res = await client.query<Row>(
    `UPDATE approvals SET ${sets.join(", ")} WHERE approval_id = $${params.length - 1} AND tenant_id = $${params.length} RETURNING *`,
    params,
  );
  if (!res.rows[0]) return getApproval(client, ctx, approvalId);
  return rowToApproval(res.rows[0]);
}

// -- tools registry ----------------------------------------------------------

export async function registerToolRow(
  client: PgClient,
  toolId: string,
  version: string,
  tenantId: string | null = null,
): Promise<ToolRow> {
  const res = await client.query<Row>(
    `INSERT INTO tools(tool_id, version, tenant_id) VALUES ($1,$2,$3)
     ON CONFLICT (tool_id, COALESCE(tenant_id, '')) DO UPDATE SET version = EXCLUDED.version
     RETURNING tool_id, version, tenant_id, registered_at`,
    [toolId, version, tenantId],
  );
  const r = res.rows[0] ?? { tool_id: toolId, version, tenant_id: tenantId, registered_at: "" };
  return { toolId, version, tenantId: nz(r.tenant_id), registeredAt: iso(r.registered_at) };
}

// -- tool executions ---------------------------------------------------------

export async function insertExecution(client: PgClient, row: ToolExecutionRow): Promise<ToolExecutionRow> {
  if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "execution requires tenantId");
  const res = await client.query<Row>(
    `INSERT INTO tool_executions(execution_id, run_id, tenant_id, trace_id, tool_id, status, started_at, finished_at, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [
      row.executionId,
      row.runId,
      row.tenantId,
      row.traceId,
      row.toolId,
      row.status,
      row.startedAt,
      row.finishedAt,
      row.error,
    ],
  );
  return rowToExecution(res.rows[0]!);
}

export async function updateExecution(
  client: PgClient,
  ctx: TenantContext,
  executionId: string,
  patch: Partial<ToolExecutionRow>,
): Promise<ToolExecutionRow> {
  const cols: Record<string, string> = { status: "status", finishedAt: "finished_at", error: "error" };
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of Object.keys(cols)) {
    if (key in patch && patch[key as keyof ToolExecutionRow] !== undefined) {
      params.push((patch as Record<string, unknown>)[key]);
      sets.push(`${cols[key]} = $${params.length}`);
    }
  }
  params.push(executionId, ctx.tenantId);
  const res = await client.query<Row>(
    `UPDATE tool_executions SET ${sets.join(", ")} WHERE execution_id = $${params.length - 1} AND tenant_id = $${params.length} RETURNING *`,
    params,
  );
  if (!res.rows[0]) throw new DataError("EXECUTION_NOT_FOUND", `execution ${executionId} not found`);
  return rowToExecution(res.rows[0]);
}

// -- idempotency ledger (FOUNDATION-05 §9) -----------------------------------

export async function reserveIdempotency(
  client: PgClient,
  row: IdempotencyRow,
): Promise<{ created: boolean; existing: IdempotencyRow }> {
  if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "idempotency requires tenantId");
  if (!row.scope || !row.idempotencyKey) throw new DataError("INVALID_IDEMPOTENCY", "scope and idempotencyKey are required");
  const res = await client.query<Row>(
    `INSERT INTO application_idempotency(tenant_id, scope, idempotency_key, request_hash, run_id)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, scope, idempotency_key) DO NOTHING
     RETURNING *`,
    [row.tenantId, row.scope, row.idempotencyKey, row.requestHash, row.runId],
  );
  if (res.rows[0]) return { created: true, existing: rowToIdempotency(res.rows[0]) };
  const existing = await client.query<Row>(
    "SELECT * FROM application_idempotency WHERE tenant_id = $1 AND scope = $2 AND idempotency_key = $3",
    [row.tenantId, row.scope, row.idempotencyKey],
  );
  if (!existing.rows[0]) throw new DataError("IDEMPOTENCY_UNAVAILABLE", "idempotency reservation could not be read");
  return { created: false, existing: rowToIdempotency(existing.rows[0]) };
}

// -- observability (service role / owner bypasses RLS) -----------------------

export async function counts(client: PgClient): Promise<{
  tenants: number;
  runs: number;
  events: number;
  approvals: number;
  executions: number;
}> {
  const one = async (sql: string): Promise<number> => Number((await client.query<Row>(sql)).rows[0]?.c ?? 0);
  return {
    tenants: await one("SELECT COUNT(*)::int AS c FROM tenants"),
    runs: await one("SELECT COUNT(*)::int AS c FROM runs"),
    events: await one("SELECT COUNT(*)::int AS c FROM run_events"),
    approvals: await one("SELECT COUNT(*)::int AS c FROM approvals"),
    executions: await one("SELECT COUNT(*)::int AS c FROM tool_executions"),
  };
}

// services/api/memory-vertical — FOUNDATION-57 DURABLE COGNITIVE MEMORY.
//
// The FIRST real durable cognitive memory: an authenticated, tenant-bound record
// that persists through the SINGLE existing DataStorePort, survives a full process
// restart, and re-injects into the CognitiveContext with provenance — WITHOUT
// becoming a new authority.
//
// IT REUSES EXACTLY the generic authorities the CRM (STATE-07), PROJECT (F41),
// DOCUMENT (F50), COMMERCIAL (STATE-11) and PRODUCTION (STATE-12) slices reuse:
//   * the injected DataStorePort for persistence, and
//   * the injected RunRegistry for the governed run record.
// A memory is a governed RUN RECORD (RunRow.result, discriminated by
// `recordType: "memory"`), integrated into the EXISTING DataStorePort mechanism —
// the SAME pattern as a WORK / DELIVERABLE. NO new table, NO new migration, NO
// new persistence authority, NO second event log, NO new store, NO new contract
// hierarchy, NO new approval system, NO new execution door (§1). Durability comes
// from PostgreSQL being the DataStorePort backend (the vertical never fakes it).
//
// §8 AUTHORITY RULE: memory INFORMS, CONTEXTUALIZES, CONSERVES. It NEVER decides,
// NEVER authorizes, NEVER executes. This module owns no Map presented as durable
// memory and performs no LLM call. On the in-memory backend it is genuinely
// volatile (the seam honestly reports NOT_AVAILABLE there — see the assembler).
//
// §7 PROVENANCE: every record answers QUI (actorId, from the identity), QUAND
// (a persisted createdAt, never re-read at render), POUR QUEL TENANT (tenantId,
// from the identity), À PARTIR DE QUOI (source + sourceRef; an unasserted origin
// stays the UNKNOWN sentinel / null, never a guess) and DANS QUEL CONTEXTE
// (contextTraceId). A write with no usable origin (no actor) is refused fail-closed.
//
// DETERMINISM & IDEMPOTENCE: the memoryId is CONTENT-ADDRESSED (hashContent over
// tenant+actor+type+content+source), so a replay of the same memory resolves to the
// SAME record (never a duplicate), exactly like the WORK/DELIVERABLE/quote ids. The
// contentHash fingerprints the content core (excludes ids/timestamps) and is
// recomputed on read for tamper detection (§18 M10).

import {
  hashContent,
  isSerializable,
  UNKNOWN,
  MEMORY_RECORD_TYPES,
  MEMORY_RECORD_STATUSES,
  canTransitionMemory,
  type CognitiveMemoryProvenance,
  type CognitiveMemoryRecordView,
  type MemoryRecordType,
  type MemoryRecordStatus,
} from "@kelyos/contracts";
import { type RunRegistry, type DataStorePort, type TenantContext } from "@kelyos/data";

export interface MemorySliceDeps {
  store: DataStorePort;
  runs: RunRegistry;
}

type SliceCtx = TenantContext & { actorId?: string };

/** The stored, durable memory record (a run.result discriminator). */
export interface MemoryRecord {
  recordType: "memory";
  memoryId: string;
  tenantId: string;
  actorId: string;
  type: MemoryRecordType;
  content: unknown;
  source: string;
  sourceRef: string | null;
  createdAt: string;
  updatedAt: string;
  importance: number;
  status: MemoryRecordStatus;
  contentHash: string;
  metadata: Record<string, unknown>;
  /** The durable provenance (QUI/QUAND/TENANT/À PARTIR DE QUOI/CONTEXTE). */
  provenance: CognitiveMemoryProvenance;
}

export type MemoryView = MemoryRecord;

export interface MemoryCreateInput {
  type: unknown;
  content: unknown;
  /** À PARTIR DE QUOI — origin kind; absent/empty => UNKNOWN (never invented). */
  source?: string | null;
  sourceRef?: string | null;
  importance?: number;
  metadata?: Record<string, unknown>;
  /** A producer timestamp string; absent => the write stamps it once (persisted). */
  createdAt?: string;
  /** FOUNDATION-69 (additive): the durable conversation this memory derives from.
   *  When supplied it is written into the provenance link ONLY (never into the
   *  content-addressed memoryId or the contentHash), so idempotency is unchanged. */
  conversationId?: string;
  /** FOUNDATION-69 (additive): the specific turn the memory derives from. */
  turnId?: string;
}

export type MemoryResult<T> = { ok: true; view: T } | { ok: false; error: string };

/* ---------------------------- pure helpers -------------------------------- */

function trim(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** The content core hashed for integrity: EXCLUDES ids/timestamps so a memory's
 *  fingerprint depends only on its semantic content (stable across restart). */
function memoryCore(rec: {
  tenantId: string;
  actorId: string;
  type: MemoryRecordType;
  content: unknown;
  source: string;
  sourceRef: string | null;
  importance: number;
}): unknown {
  return {
    tenantId: rec.tenantId,
    actorId: rec.actorId,
    type: rec.type,
    content: rec.content,
    source: rec.source,
    sourceRef: rec.sourceRef,
    importance: rec.importance,
  };
}

/** Content-addressed, idempotent memoryId (same memory -> same id; never a random
 *  or time id). Excludes status/importance-at-rest so identity depends on content. */
function memoryIdFor(tenantId: string, actorId: string, type: MemoryRecordType, content: unknown, source: string, sourceRef: string | null): string {
  const h = hashContent({ tenantId, actorId, type, content, source, sourceRef });
  return `mem_${h.slice(0, 24)}`;
}

/** Recompute the contentHash from the durable core (single F18 authority). */
function computeContentHash(rec: MemoryRecord): string {
  return hashContent(memoryCore(rec));
}

/* ------------------------------ persistence ------------------------------- */

async function loadMemory(deps: MemorySliceDeps, ctx: SliceCtx, memoryId: string): Promise<MemoryRecord | null> {
  try {
    const run = await deps.store.getRun(ctx, memoryId); // tenant-gated
    const rec = run.result as MemoryRecord | undefined;
    return rec && rec.recordType === "memory" ? rec : null;
  } catch {
    return null;
  }
}

/* --------------------------------- write ---------------------------------- */

/** Create a durable, authenticated, tenant-bound memory. Fail-closed: an unknown
 *  type, a non-serializable/empty content, or a missing actor (no usable QUI) is
 *  refused. Idempotent by a content-addressed memoryId (a replay never duplicates).
 *  Persists ONLY through the reused RunRegistry + DataStorePort (no new authority). */
export async function createMemory(deps: MemorySliceDeps, ctx: SliceCtx, input: MemoryCreateInput): Promise<MemoryResult<MemoryView>> {
  const type = input.type;
  if (typeof type !== "string" || !(MEMORY_RECORD_TYPES as readonly string[]).includes(type)) {
    return { ok: false, error: "MEMORY_INVALID_TYPE" };
  }
  if (input.content === undefined || input.content === null || !isSerializable(input.content)) {
    return { ok: false, error: "MEMORY_INVALID_CONTENT" };
  }
  const actorId = trim(ctx.actorId);
  if (!actorId) {
    // §7 QUI is essential — a memory with no attributable author is refused, not stored.
    return { ok: false, error: "MEMORY_PROVENANCE_MISSING" };
  }
  const source = trim(input.source) || UNKNOWN; // À PARTIR DE QUOI: UNKNOWN, never guessed
  const sourceRef = trim(input.sourceRef) || null;
  const importance = typeof input.importance === "number" && Number.isFinite(input.importance) ? input.importance : 0;

  const memoryId = memoryIdFor(ctx.tenantId, actorId, type as MemoryRecordType, input.content, source, sourceRef);
  const existing = await loadMemory(deps, ctx, memoryId);
  if (existing) return { ok: true, view: { ...existing } }; // idempotent replay

  const when = trim(input.createdAt) || new Date().toISOString();
  const record: MemoryRecord = {
    recordType: "memory",
    memoryId,
    tenantId: ctx.tenantId,
    actorId,
    type: type as MemoryRecordType,
    content: input.content,
    source,
    sourceRef,
    createdAt: when,
    updatedAt: when,
    importance,
    status: "ACTIVE",
    contentHash: "", // computed below over the core (excludes contentHash itself)
    metadata: isSerializable(input.metadata ?? {}) ? (input.metadata as Record<string, unknown>) : {},
    provenance: {
      actorId,
      tenantId: ctx.tenantId,
      createdAt: when,
      source,
      sourceRef,
      contextTraceId: trim(ctx.traceId) || UNKNOWN,
      // FOUNDATION-69 (additive): the explicit memory -> turn -> conversation link,
      // carried ONLY when supplied. Excluded from memoryId + contentHash cores, so
      // a conversation-derived memory replays to the SAME durable id (§20).
      ...(trim(input.conversationId) ? { conversationId: trim(input.conversationId) } : {}),
      ...(trim(input.turnId) ? { turnId: trim(input.turnId) } : {}),
    },
  };
  record.contentHash = computeContentHash(record);

  // The governed run IS the durable memory record (runId == memoryId). Left RUNNING
  // after queue/start — a stored memory is not a "completed run", exactly like a
  // WORK/quote draft; a later archive is a record update, not a run completion.
  await deps.runs.create(ctx, { taskClass: "L2_LOCAL_AI", actorId, runId: memoryId });
  await deps.store.updateRun(ctx, memoryId, { result: record });
  await deps.runs.queue(ctx, memoryId);
  await deps.runs.start(ctx, memoryId);

  return { ok: true, view: { ...record } };
}

/* ---------------------------------- read ---------------------------------- */

/** Read one tenant-gated memory and verify its integrity (tamper detection). A
 *  stored contentHash that no longer matches the recomputed core is refused
 *  fail-closed (MEMORY_TAMPER_DETECTED) — never silently returned as trustworthy. */
export async function getMemory(deps: MemorySliceDeps, ctx: SliceCtx, memoryId: string): Promise<MemoryResult<MemoryView>> {
  const rec = await loadMemory(deps, ctx, memoryId);
  if (!rec) return { ok: false, error: "MEMORY_NOT_FOUND" };
  if (computeContentHash(rec) !== rec.contentHash) {
    return { ok: false, error: "MEMORY_TAMPER_DETECTED" };
  }
  return { ok: true, view: { ...rec } };
}

/** The tenant's ACTIVE memories, deterministically ordered by memoryId (a
 *  read-only projection over the SAME tenant-gated DataStorePort.listRuns — NO
 *  new query plane, NO fabrication). Non-memory runs are excluded. */
export async function listMemories(deps: MemorySliceDeps, ctx: SliceCtx): Promise<{ ok: true; memories: MemoryView[] }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  const memories = runs
    .map((r) => r.result as MemoryRecord | undefined)
    .filter((rec): rec is MemoryRecord => !!rec && rec.recordType === "memory" && rec.status === "ACTIVE")
    .sort((a, b) => (a.memoryId < b.memoryId ? -1 : a.memoryId > b.memoryId ? 1 : 0));
  return { ok: true, memories: memories.map((rec) => ({ ...rec })) };
}

/** §14 integration projection: the tenant's durable memories mapped onto the
 *  public CognitiveMemoryRecordView shape the CognitiveContext carries. Returns
 *  null when the plane is NOT durable (the seam must then stay NOT_AVAILABLE) —
 *  an empty list is only ever produced for a REAL durable backend with no rows. */
export async function projectMemoryForContext(deps: MemorySliceDeps, ctx: SliceCtx): Promise<CognitiveMemoryRecordView[] | null> {
  const { memories } = await listMemories(deps, ctx);
  return memories.map((m) => ({
    memoryId: m.memoryId,
    tenantId: m.tenantId,
    type: m.type,
    content: m.content,
    source: m.source,
    sourceRef: m.sourceRef,
    status: m.status,
    importance: m.importance,
    contentHash: m.contentHash,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    provenance: m.provenance,
  }));
}

/** Archive (withdraw) a memory: a status transition, not a run completion. The
 *  record stays durable but is excluded from the ACTIVE context projection. */
export async function archiveMemory(deps: MemorySliceDeps, ctx: SliceCtx, memoryId: string): Promise<MemoryResult<MemoryView>> {
  const rec = await loadMemory(deps, ctx, memoryId);
  if (!rec) return { ok: false, error: "MEMORY_NOT_FOUND" };
  if (!(MEMORY_RECORD_STATUSES as readonly string[]).includes("ARCHIVED")) return { ok: false, error: "MEMORY_INVALID_STATUS" };
  rec.status = "ARCHIVED";
  rec.updatedAt = trim(rec.updatedAt) || new Date().toISOString();
  await deps.store.updateRun(ctx, memoryId, { result: rec });
  return { ok: true, view: { ...rec } };
}

/** FOUNDATION-69 (§7): the SINGLE governed memory lifecycle transition. It moves
 *  a durable memory along the deterministic F57 machine (ACTIVE -> SUPERSEDED /
 *  ARCHIVED, SUPERSEDED -> ARCHIVED; a self-transition is an idempotent no-op).
 *  Every other move is refused FAIL-CLOSED and NEVER persisted — a blocked
 *  transition never becomes a silent success. The record stays durable; only
 *  ACTIVE memories are re-injected, so a SUPERSEDED memory is excluded from the
 *  default recall exactly like an ARCHIVED one. NO new authority, NO second
 *  store: it reuses the SAME tenant-gated updateRun as archiveMemory. */
export async function transitionMemory(
  deps: MemorySliceDeps,
  ctx: SliceCtx,
  memoryId: string,
  to: MemoryRecordStatus,
): Promise<MemoryResult<MemoryView>> {
  const rec = await loadMemory(deps, ctx, memoryId);
  if (!rec) return { ok: false, error: "MEMORY_NOT_FOUND" };
  if (!canTransitionMemory(rec.status, to)) {
    return { ok: false, error: "MEMORY_ILLEGAL_TRANSITION" };
  }
  if (rec.status === to) return { ok: true, view: { ...rec } }; // idempotent no-op
  rec.status = to;
  rec.updatedAt = trim(rec.updatedAt) || new Date().toISOString();
  await deps.store.updateRun(ctx, memoryId, { result: rec });
  return { ok: true, view: { ...rec } };
}

/** FOUNDATION-69: supersede a memory (a newer record replaced it). A thin, named
 *  wrapper over the ONE governed transition — not a parallel write path. */
export async function supersedeMemory(deps: MemorySliceDeps, ctx: SliceCtx, memoryId: string): Promise<MemoryResult<MemoryView>> {
  return transitionMemory(deps, ctx, memoryId, "SUPERSEDED");
}

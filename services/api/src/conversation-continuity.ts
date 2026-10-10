// services/api/conversation-continuity — FOUNDATION-69 COGNITIVE MEMORY &
// CONVERSATION CONTINUITY.
//
// It REUSES EXACTLY the SAME authorities the durable memory vertical (FOUNDATION-57)
// reuses — the injected DataStorePort for persistence and the injected RunRegistry
// for the governed run record. A CONVERSATION and a TURN are governed RUN RECORDS
// (RunRow.result, discriminated by `recordType: "conversation"` / `"turn"`),
// integrated into the EXISTING DataStorePort mechanism — the SAME pattern as a
// MEMORY / WORK / DELIVERABLE. This module creates:
//   NO new table, NO new migration, NO new persistence authority, NO second event
//   log, NO new store, NO new contract hierarchy, NO new approval system, NO new
//   execution door, NO new retrieval engine and NO new vector plane (§3/§24).
// Durability comes from PostgreSQL being the DataStorePort backend — the vertical
// never fakes it (mirrors FOUNDATION-57 exactly).
//
// §8 PROVENANCE / §11 MEMORY != KNOWLEDGE: a conversation is a chain of turns; a
// memory derived from a turn carries the explicit memory -> turn -> conversation
// link in its provenance (threaded through the ONE existing memory writer, never a
// parallel write path). Memory (interaction/event) is kept SEPARATE from Knowledge
// (document/source): this module touches NO knowledge contracts at all.
//
// §10/§14 RECALL IS A BOUNDED DETERMINISTIC SELECTION, NOT AN AUTHORITY: recall is
// a pure ranking + budget applied over the EXISTING tenant-gated ACTIVE memory list
// (listMemories). It owns no store, no query plane, no embedding model, no LLM. It
// informs the CognitiveContext; it never authorizes, approves or executes (§24).
//
// §15/§22/§23 MEMORY IS DATA: extraction persists ONLY through createMemory's
// parse -> validate -> provenance -> lifecycle -> persistence chain. A recalled
// memory is untrusted context DATA, never an instruction and never a permission.
//
// DETERMINISM & IDEMPOTENCE: conversationId is derived from (tenant, actor, caller
// key) and turnId is CONTENT-ADDRESSED over (conversation, role, content, optional
// external ref), so a replay of the same conversation / turn resolves to the SAME
// durable record (never a duplicate) — exactly like the F57 content-addressed
// memoryId. The contentHash fingerprints a turn's content core for tamper evidence.

import {
  hashContent,
  isSerializable,
  UNKNOWN,
  TURN_ROLES,
  MEMORY_RECALL_DEFAULTS,
  type CognitiveConversation,
  type ConversationStatus,
  type CognitiveTurn,
  type TurnRole,
  type CognitiveMemoryProvenance,
  type CognitiveMemoryRecordView,
  type MemoryRecallBudget,
  type MemoryRecordType,
} from "@kelyos/contracts";
import { type RunRegistry, type DataStorePort, type TenantContext, type RunRow } from "@kelyos/data";
import {
  createMemory,
  listMemories,
  type MemoryRecord,
} from "./memory-vertical.js";

export interface ContinuityDeps {
  store: DataStorePort;
  runs: RunRegistry;
}

type SliceCtx = TenantContext & { actorId?: string };

/** The stored, durable conversation (a run.result discriminator). */
export interface ConversationRecord extends CognitiveConversation {
  recordType: "conversation";
}

/** The stored, durable turn (a run.result discriminator). */
export interface TurnRecord extends CognitiveTurn {
  recordType: "turn";
}

export interface ConversationCreateInput {
  /** Caller-supplied stable identifier hashed into the deterministic id. */
  key: string;
  title?: string | null;
  /** A producer timestamp string; absent => the write stamps it once (persisted). */
  createdAt?: string;
}

export interface TurnAppendInput {
  role: unknown;
  content: unknown;
  /** An optional stable token distinguishing a genuine repeat of identical
   *  content; absent => an identical (conversation, role, content) append is a
   *  replay of the SAME turn (idempotency, §20). */
  externalRef?: string | null;
  createdAt?: string;
}

export type ContinuityResult<T> = { ok: true; view: T } | { ok: false; error: string };

/* ---------------------------- pure helpers -------------------------------- */

function trim(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Deterministic conversationId (same tenant+actor+key -> same id; never random). */
function conversationIdFor(tenantId: string, actorId: string, key: string): string {
  const h = hashContent({ tenantId, actorId, key });
  return `conv_${h.slice(0, 24)}`;
}

/** The turn content core hashed for integrity: EXCLUDES ids/timestamps so a turn's
 *  fingerprint depends only on its semantic content (stable across restart). */
function turnCore(rec: { conversationId: string; role: TurnRole; content: unknown; externalRef: string | null }): unknown {
  return {
    conversationId: rec.conversationId,
    role: rec.role,
    content: rec.content,
    externalRef: rec.externalRef,
  };
}

/** Content-addressed, idempotent turnId (same turn -> same id; never a time id). */
function turnIdFor(conversationId: string, role: TurnRole, content: unknown, externalRef: string | null): string {
  const h = hashContent({ conversationId, role, content, externalRef });
  return `turn_${h.slice(0, 24)}`;
}

function computeTurnHash(rec: { conversationId: string; role: TurnRole; content: unknown; externalRef: string | null }): string {
  return hashContent(turnCore(rec));
}

/** A stable serialized size used purely to bound the recall char budget. */
function contentChars(content: unknown): number {
  try {
    return typeof content === "string" ? content.length : JSON.stringify(content ?? "").length;
  } catch {
    return 0;
  }
}

/* ---------------------------- generic run-record IO ----------------------- */

async function loadRecord<T>(deps: ContinuityDeps, ctx: SliceCtx, id: string, discriminator: string): Promise<T | null> {
  try {
    const run = await deps.store.getRun(ctx, id); // tenant-gated
    const rec = run.result as T | undefined;
    return rec && (rec as { recordType?: string }).recordType === discriminator ? rec : null;
  } catch {
    return null;
  }
}

/** Persist a run record as a governed run whose runId IS the record id, reusing
 *  the SAME queue/start lifecycle a F57 memory uses (a stored record stays RUNNING;
 *  it is not a "completed run"). Idempotent: a pre-existing runId is not re-created
 *  (RunRegistry.create replays), and the caller supplies a deterministic id. */
async function persistRecord(deps: ContinuityDeps, ctx: SliceCtx, runId: string, result: unknown): Promise<void> {
  await deps.runs.create(ctx, { taskClass: "L1_LOCAL", actorId: ctx.actorId, runId });
  await deps.store.updateRun(ctx, runId, { result });
  await deps.runs.queue(ctx, runId);
  await deps.runs.start(ctx, runId);
}

/** All run rows whose result carries the given discriminator + conversationId,
 *  tenant-gated through the SINGLE listRuns (NO new query plane, NO fabrication). */
async function scanDiscriminator<R>(deps: ContinuityDeps, ctx: SliceCtx, discriminator: string): Promise<R[]> {
  const runs: RunRow[] = await deps.store.listRuns(ctx); // tenant-gated
  return runs
    .map((r) => r.result as R | undefined)
    .filter((rec): rec is R => !!rec && (rec as { recordType?: string }).recordType === discriminator);
}

/* ------------------------------- conversation ----------------------------- */

/** Create (or replay) a durable, tenant-bound, authenticated conversation. Fail-
 *  closed: a missing actor (no QUI) or an empty key is refused. Idempotent by the
 *  deterministic conversationId — the same (tenant, actor, key) never duplicates. */
export async function createConversation(
  deps: ContinuityDeps,
  ctx: SliceCtx,
  input: ConversationCreateInput,
): Promise<ContinuityResult<ConversationRecord>> {
  const actorId = trim(ctx.actorId);
  if (!actorId) return { ok: false, error: "CONVERSATION_PROVENANCE_MISSING" };
  const key = trim(input.key);
  if (!key) return { ok: false, error: "CONVERSATION_INVALID_KEY" };

  const conversationId = conversationIdFor(ctx.tenantId, actorId, key);
  const existing = await loadRecord<ConversationRecord>(deps, ctx, conversationId, "conversation");
  if (existing) return { ok: true, view: { ...existing } }; // idempotent replay

  const when = trim(input.createdAt) || new Date().toISOString();
  const record: ConversationRecord = {
    recordType: "conversation",
    conversationId,
    tenantId: ctx.tenantId,
    actorId,
    key,
    status: "ACTIVE",
    title: trim(input.title) || null,
    createdAt: when,
    updatedAt: when,
  };
  await persistRecord(deps, ctx, conversationId, record);
  return { ok: true, view: { ...record } };
}

/** Read one tenant-gated conversation (null when absent / cross-tenant / forged). */
export async function getConversation(deps: ContinuityDeps, ctx: SliceCtx, conversationId: string): Promise<ContinuityResult<ConversationRecord>> {
  const rec = await loadRecord<ConversationRecord>(deps, ctx, trim(conversationId), "conversation");
  if (!rec) return { ok: false, error: "CONVERSATION_NOT_FOUND" };
  return { ok: true, view: { ...rec } };
}

/** The tenant's conversations, deterministically ordered by conversationId. */
export async function listConversations(deps: ContinuityDeps, ctx: SliceCtx): Promise<{ ok: true; conversations: ConversationRecord[] }> {
  const records = await scanDiscriminator<ConversationRecord>(deps, ctx, "conversation");
  const conversations = records
    .filter((r) => r.tenantId === ctx.tenantId)
    .sort((a, b) => (a.conversationId < b.conversationId ? -1 : a.conversationId > b.conversationId ? 1 : 0));
  return { ok: true, conversations: conversations.map((r) => ({ ...r })) };
}

/** Withdraw (archive) a conversation. A lifecycle transition, not a run
 *  completion; the record stays durable. ACTIVE -> ARCHIVED only (fail-closed). */
export async function archiveConversation(deps: ContinuityDeps, ctx: SliceCtx, conversationId: string): Promise<ContinuityResult<ConversationRecord>> {
  const rec = await loadRecord<ConversationRecord>(deps, ctx, trim(conversationId), "conversation");
  if (!rec) return { ok: false, error: "CONVERSATION_NOT_FOUND" };
  if (rec.status === "ARCHIVED") return { ok: true, view: { ...rec } }; // idempotent
  rec.status = "ARCHIVED" as ConversationStatus;
  rec.updatedAt = trim(rec.updatedAt) || new Date().toISOString();
  await deps.store.updateRun(ctx, rec.conversationId, { result: rec });
  return { ok: true, view: { ...rec } };
}

/* ---------------------------------- turn ---------------------------------- */

/** The current max sequence across a conversation's durable turns (0 when none). */
async function maxSequence(deps: ContinuityDeps, ctx: SliceCtx, conversationId: string): Promise<number> {
  const turns = await scanDiscriminator<TurnRecord>(deps, ctx, "turn");
  let max = 0;
  for (const t of turns) if (t.conversationId === conversationId && t.sequence > max) max = t.sequence;
  return max;
}

/** Append (or replay) a durable, content-addressed turn to an ACTIVE conversation.
 *  Fail-closed: an unknown role, a non-serializable content, a missing actor, or a
 *  conversation that does not exist / is not ACTIVE is refused. The monotone
 *  `sequence` is assigned ONLY on first append; an identical replay returns the
 *  SAME turn with its original sequence (idempotency, §20). */
export async function appendTurn(
  deps: ContinuityDeps,
  ctx: SliceCtx,
  conversationId: string,
  input: TurnAppendInput,
): Promise<ContinuityResult<TurnRecord>> {
  const actorId = trim(ctx.actorId);
  if (!actorId) return { ok: false, error: "TURN_PROVENANCE_MISSING" };
  if (typeof input.role !== "string" || !(TURN_ROLES as readonly string[]).includes(input.role)) {
    return { ok: false, error: "TURN_INVALID_ROLE" };
  }
  if (input.content === undefined || input.content === null || !isSerializable(input.content)) {
    return { ok: false, error: "TURN_INVALID_CONTENT" };
  }
  const conversation = await loadRecord<ConversationRecord>(deps, ctx, trim(conversationId), "conversation");
  if (!conversation) return { ok: false, error: "TURN_CONVERSATION_NOT_FOUND" };
  if (conversation.status !== "ACTIVE") return { ok: false, error: "TURN_CONVERSATION_NOT_ACTIVE" };

  const role = input.role as TurnRole;
  const externalRef = trim(input.externalRef) || null;
  const turnId = turnIdFor(conversation.conversationId, role, input.content, externalRef);
  const existing = await loadRecord<TurnRecord>(deps, ctx, turnId, "turn");
  if (existing) return { ok: true, view: { ...existing } }; // idempotent replay

  const when = trim(input.createdAt) || new Date().toISOString();
  const sequence = (await maxSequence(deps, ctx, conversation.conversationId)) + 1;
  const sourceRef = conversation.conversationId;
  const record: TurnRecord = {
    recordType: "turn",
    turnId,
    conversationId: conversation.conversationId,
    tenantId: ctx.tenantId,
    actorId,
    sequence,
    role,
    content: input.content,
    contentHash: computeTurnHash({ conversationId: conversation.conversationId, role, content: input.content, externalRef }),
    createdAt: when,
    provenance: {
      actorId,
      tenantId: ctx.tenantId,
      createdAt: when,
      source: "CONVERSATION_TURN",
      sourceRef,
      contextTraceId: trim(ctx.traceId) || UNKNOWN,
      conversationId: conversation.conversationId,
      turnId,
    },
  };
  await persistRecord(deps, ctx, turnId, record);
  // Advance the conversation's updatedAt (a durable read-model touch).
  conversation.updatedAt = when;
  await deps.store.updateRun(ctx, conversation.conversationId, { result: conversation });
  return { ok: true, view: { ...record } };
}

/** The conversation's durable turns, ordered by ascending sequence (the read
 *  projection behind conversation continuity). Tenant-gated, deterministic. */
export async function listTurns(deps: ContinuityDeps, ctx: SliceCtx, conversationId: string): Promise<{ ok: true; turns: TurnRecord[] }> {
  const cid = trim(conversationId);
  const turns = await scanDiscriminator<TurnRecord>(deps, ctx, "turn");
  const ordered = turns
    .filter((t) => t.tenantId === ctx.tenantId && t.conversationId === cid)
    .sort((a, b) => (a.sequence - b.sequence) || (a.turnId < b.turnId ? -1 : a.turnId > b.turnId ? 1 : 0));
  return { ok: true, turns: ordered.map((t) => ({ ...t })) };
}

/* ----------------------- memory derived from a turn ----------------------- */

export interface MemoryFromTurnInput {
  type: unknown;
  content: unknown;
  source?: string | null;
  importance?: number;
  createdAt?: string;
}

/** Persist a durable memory EXPLICITLY derived from a conversation turn, threading
 *  the memory -> turn -> conversation provenance link through the ONE existing
 *  memory writer (createMemory). This is not a second write path: validation,
 *  content-addressed idempotency, provenance, lifecycle and persistence all stay
 *  F57's. It never authorizes, approves or executes (§15/§24). */
export async function createMemoryFromTurn(
  deps: ContinuityDeps,
  ctx: SliceCtx,
  conversationId: string,
  turnId: string,
  input: MemoryFromTurnInput,
): Promise<{ ok: true; view: MemoryRecord } | { ok: false; error: string }> {
  const turn = await loadRecord<TurnRecord>(deps, ctx, trim(turnId), "turn");
  if (!turn) return { ok: false, error: "MEMORY_TURN_NOT_FOUND" };
  if (turn.conversationId !== trim(conversationId)) return { ok: false, error: "MEMORY_TURN_CONVERSATION_MISMATCH" };
  const memDeps = { store: deps.store, runs: deps.runs };
  return createMemory(memDeps, ctx, {
    type: input.type,
    content: input.content,
    source: trim(input.source) || "CONVERSATION_TURN",
    sourceRef: turnId,
    importance: input.importance,
    createdAt: input.createdAt,
    conversationId: turn.conversationId,
    turnId: turn.turnId,
  });
}

/* ------------------------------- recall (10/14) --------------------------- */

export interface RecallInput {
  query?: string;
  budget?: MemoryRecallBudget;
}

/** Deterministic lowercase token set of a value (query or content). */
function tokenize(v: unknown): Set<string> {
  const s = typeof v === "string" ? v : (() => { try { return JSON.stringify(v ?? ""); } catch { return ""; } })();
  return new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));
}

/** Relevance of a memory to a query: query-token overlap with the memory's
 *  serialized content + type/source (a pure, deterministic score; NO embeddings,
 *  NO vector plane, NO LLM). Empty query => 0 (rank on importance/recency only). */
function relevance(mem: MemoryRecord, queryTokens: Set<string>): number {
  if (queryTokens.size === 0) return 0;
  const hay = tokenize(mem.content);
  const src = tokenize(mem.source);
  const typeTok = tokenize(mem.type);
  let score = 0;
  for (const t of queryTokens) {
    if (hay.has(t)) score += 3;
    else if (typeTok.has(t)) score += 2;
    else if (src.has(t)) score += 1;
  }
  return score;
}

/** A governed, bounded memory recall (§10/§14) over the EXISTING tenant-gated
 *  ACTIVE list. Ordering: relevance desc (when a query), then importance desc, then
 *  recency (createdAt desc), then memoryId asc for TOTAL determinism. The budget
 *  caps BOTH the record count and the total recalled characters so a long
 *  conversation never yields an unbounded context. Superseded / archived memories
 *  are already excluded by listMemories (ACTIVE only) — this is the SINGLE default
 *  recall filter, never a second one. It owns no store and grants no authority. */
export async function recallMemories(deps: ContinuityDeps, ctx: SliceCtx, input: RecallInput = {}): Promise<MemoryRecord[]> {
  const memDeps = { store: deps.store, runs: deps.runs };
  const { memories } = await listMemories(memDeps, ctx); // ACTIVE only, tenant-gated
  const budget: MemoryRecallBudget = {
    maxRecords: input.budget?.maxRecords ?? MEMORY_RECALL_DEFAULTS.maxRecords,
    maxChars: input.budget?.maxChars ?? MEMORY_RECALL_DEFAULTS.maxChars,
  };
  const queryTokens = tokenize(input.query ?? "");
  const ranked = memories
    .map((m) => ({ m, rel: relevance(m, queryTokens) }))
    .sort((a, b) => {
      if (b.rel !== a.rel) return b.rel - a.rel;
      if (b.m.importance !== a.m.importance) return b.m.importance - a.m.importance;
      const at = a.m.createdAt, bt = b.m.createdAt;
      if (at !== bt) return at < bt ? 1 : -1; // recency desc
      return a.m.memoryId < b.m.memoryId ? -1 : a.m.memoryId > b.m.memoryId ? 1 : 0;
    });

  const out: MemoryRecord[] = [];
  let total = 0;
  for (const { m } of ranked) {
    if (out.length >= budget.maxRecords) break;
    const size = contentChars(m.content);
    if (total + size > budget.maxChars) continue; // deterministically skip over-budget
    total += size;
    out.push({ ...m });
  }
  return out;
}

/** Map recalled memories onto the CognitiveContext's public record view (reusing
 *  the exact F57 projection shape, with the conversation/turn link carried ONLY when
 *  present). */
export function recalledToContextView(memories: readonly MemoryRecord[]): CognitiveMemoryRecordView[] {
  return memories.map((m) => ({
    memoryId: m.memoryId,
    tenantId: m.tenantId,
    type: m.type as MemoryRecordType,
    content: m.content,
    source: m.source,
    sourceRef: m.sourceRef,
    status: m.status,
    importance: m.importance,
    contentHash: m.contentHash,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    provenance: m.provenance as CognitiveMemoryProvenance,
  }));
}

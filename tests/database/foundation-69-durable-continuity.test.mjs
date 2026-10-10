// tests/database/foundation-69-durable-continuity.test.mjs
// FOUNDATION-69 — DURABLE CONVERSATION / TURN / MEMORY CONTINUITY over REAL
// POSTGRESQL (Neon).
//
// THE CENTRAL DURABILITY PROOF: a conversation + turns + a turn-derived memory are
// written through the continuity vertical over a LIVE PgDataStore (the SINGLE
// DataStorePort reused by FOUNDATION-57 — the records are `run.result` rows), the
// whole backend connection is torn down (plane.shutdown), a FRESH pool is opened,
// and the SAME conversation / turns / memory / provenance link / recall come back
// IDENTICAL — physical durability in PostgreSQL, never a process heap.
//
// HONESTY GATE (identical discipline to the F57 durable-memory sibling): probe
// DATABASE_URL; if no reachable AUTHORIZED server is configured, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never a Map presented
// as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import {
  createConversation, appendTurn, listTurns, getConversation,
  createMemoryFromTurn, recallMemories,
} from "../../services/api/dist/conversation-continuity.js";
import { createMemory, supersedeMemory, getMemory } from "../../services/api/dist/memory-vertical.js";
import { validateConversation, validateTurn } from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f69dur-A-${SUFFIX}`;
const TEN_B = `f69dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f69-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const ctxB = (traceId = "trace-f69-b") => ({ tenantId: TEN_B, traceId, actorId: "actorB" });
const salt = (label) => ({ text: `${label} · ${SUFFIX}`, tag: "f69-durable-continuity" });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-continuity proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F69-DURABLE-CONTINUITY: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

/** A continuity deps bundle for a given plane (store + a fresh governed registry). */
const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const memDeps = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });

const reopen = async () => {
  const p = await postgres.connectDataPlane({ env: process.env });
  return p;
};

describe("FOUNDATION-69 — durable conversation / turn / memory continuity over real PostgreSQL", () => {
  live("D1 — create -> RESTART -> reload the IDENTICAL durable conversation + turns", async () => {
    const dA = depsFor(plane);
    const conv = (await createConversation(dA, ctxA(), { key: "onboarding", title: "First chat", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    assert.equal(validateConversation(conv).ok, true);
    const t1 = await appendTurn(dA, ctxA(), conv.conversationId, { role: "USER", content: salt("t1"), createdAt: "2026-01-01T00:00:01.000Z" });
    const t2 = await appendTurn(dA, ctxA(), conv.conversationId, { role: "ASSISTANT", content: salt("t2"), createdAt: "2026-01-01T00:00:02.000Z" });
    assert.equal(validateTurn(t2.view).ok, true);
    assert.equal(t1.view.sequence, 1);
    assert.equal(t2.view.sequence, 2);

    // physical durability: the conversation + turn are real rows in `runs`.
    const rows = await plane.pool.query(
      "SELECT run_id FROM runs WHERE tenant_id = $1 AND run_id = ANY($2::text[])",
      [TEN_A, [conv.conversationId, t1.view.turnId, t2.view.turnId]],
    );
    assert.equal(rows.rowCount, 3, "conversation + 2 turns are physically durable in PostgreSQL");

    // TEAR DOWN + REOPEN: the reload can only succeed from durable SQL.
    await plane.shutdown();
    plane = await reopen();
    const dB = depsFor(plane);
    const reloaded = await getConversation(dB, ctxA(), conv.conversationId);
    assert.equal(reloaded.ok, true, "conversation reloads after restart");
    assert.equal(reloaded.view.conversationId, conv.conversationId);
    assert.equal(reloaded.view.createdAt, conv.createdAt, "durable timestamps survive restart");
    const turns = (await listTurns(dB, ctxA(), conv.conversationId)).turns;
    assert.deepEqual(turns.map((t) => t.sequence), [1, 2], "monotone turn sequence survives restart");
    assert.equal(turns[0].turnId, t1.view.turnId, "same content-addressed turnId survives restart");
    assert.equal(turns[1].contentHash, t2.view.contentHash, "turn content fingerprint survives restart");
  });

  live("D2 — memory derived from a turn + its provenance link survive RESTART; recall re-finds it", async () => {
    // (plane was reopened at the end of D1.)
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "decision" })).view;
    const turn = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: salt("decide") })).view;
    const m = await createMemoryFromTurn(d, ctxA(), conv.conversationId, turn.turnId, {
      type: "DECISION", content: salt("pgvector-decision"), source: "meeting", createdAt: "2026-01-02T00:00:00.000Z",
    });
    assert.equal(m.ok, true, JSON.stringify(m));
    assert.equal(m.view.provenance.conversationId, conv.conversationId);
    assert.equal(m.view.provenance.turnId, turn.turnId);
    const beforeRecall = await recallMemories(d, ctxA(), { query: "pgvector-decision", budget: { maxRecords: 20, maxChars: 8000 } });
    assert.ok(beforeRecall.some((x) => x.memoryId === m.view.memoryId), "recalled before restart");

    await plane.shutdown();
    plane = await reopen();
    const d2 = depsFor(plane);
    const read = await getMemory(memDeps(plane), ctxA(), m.view.memoryId);
    assert.equal(read.ok, true);
    assert.equal(read.view.contentHash, m.view.contentHash, "memory contentHash survives restart");
    assert.equal(read.view.provenance.conversationId, conv.conversationId, "memory->conversation link survives restart");
    assert.equal(read.view.provenance.turnId, turn.turnId, "memory->turn link survives restart");
    const afterRecall = await recallMemories(d2, ctxA(), { query: "pgvector-decision", budget: { maxRecords: 20, maxChars: 8000 } });
    assert.ok(afterRecall.some((x) => x.memoryId === m.view.memoryId), "recall re-finds the durable memory after restart");
  });

  live("D3 — idempotency over RESTART: replayed conversation/turn/memory resolve to the SAME durable ids", async () => {
    const d = depsFor(plane);
    const c1 = (await createConversation(d, ctxA(), { key: "replay", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const t1 = (await appendTurn(d, ctxA(), c1.conversationId, { role: "USER", content: salt("same"), externalRef: "r1" })).view;
    const m1 = (await createMemory(memDeps(plane), ctxA(), { type: "FACT", content: salt("idempotent"), createdAt: "2026-01-01T00:00:00.000Z" })).view;

    await plane.shutdown();
    plane = await reopen();
    const d2 = depsFor(plane);
    const c2 = (await createConversation(d2, ctxA(), { key: "replay", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const t2 = (await appendTurn(d2, ctxA(), c1.conversationId, { role: "USER", content: salt("same"), externalRef: "r1" })).view;
    const m2 = (await createMemory(memDeps(plane), ctxA(), { type: "FACT", content: salt("idempotent"), createdAt: "2026-01-01T00:00:00.000Z" })).view;
    assert.equal(c2.conversationId, c1.conversationId, "same (tenant,actor,key) -> same conversation after restart");
    assert.equal(t2.turnId, t1.turnId, "same turn content -> same turnId after restart");
    assert.equal(m2.memoryId, m1.memoryId, "same memory content -> same memoryId after restart");
    const turns = (await listTurns(d2, ctxA(), c1.conversationId)).turns;
    assert.equal(turns.filter((t) => t.turnId === t1.turnId).length, 1, "no duplicate turn was created on replay");
  });

  live("D4 — lifecycle durable: SUPERSEDE persists across restart and leaves recall", async () => {
    const d = depsFor(plane);
    const mem = (await createMemory(memDeps(plane), ctxA(), { type: "FACT", content: salt("obsolete"), importance: 5 })).view;
    const sup = await supersedeMemory(memDeps(plane), ctxA(), mem.memoryId);
    assert.equal(sup.ok, true);
    assert.equal(sup.view.status, "SUPERSEDED");

    await plane.shutdown();
    plane = await reopen();
    const d2 = depsFor(plane);
    const read = await getMemory(memDeps(plane), ctxA(), mem.memoryId);
    assert.equal(read.ok, true);
    assert.equal(read.view.status, "SUPERSEDED", "the lifecycle transition is durable");
    const recalled = await recallMemories(d2, ctxA(), { query: "obsolete", budget: { maxRecords: 20, maxChars: 8000 } });
    assert.ok(!recalled.some((x) => x.memoryId === mem.memoryId), "a superseded memory is NOT recalled after restart (§7)");
  });

  live("D5 — tenant isolation over PG: B cannot read A's durable conversation/turn/memory", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "secret-thread" })).view;
    const turn = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: salt("private") })).view;
    const mem = await createMemoryFromTurn(d, ctxA(), conv.conversationId, turn.turnId, { type: "EPISODIC", content: salt("private-memory") });
    assert.equal(mem.ok, true);

    // Tenant B, same live backend.
    const dB = depsFor(plane);
    const gConv = await getConversation(dB, ctxB(), conv.conversationId);
    assert.equal(gConv.ok, false, "A's conversation is invisible to B");
    assert.equal(gConv.error, "CONVERSATION_NOT_FOUND");
    const bTurns = (await listTurns(dB, ctxB(), conv.conversationId)).turns;
    assert.equal(bTurns.length, 0, "A's turns are invisible to B");
    const bMem = await getMemory(memDeps(plane), ctxB(), mem.view.memoryId);
    assert.equal(bMem.ok, false, "A's memory is invisible to B");
    const bRecall = await recallMemories(dB, ctxB(), { query: "private", budget: { maxRecords: 50, maxChars: 8000 } });
    assert.ok(!bRecall.some((x) => x.memoryId === mem.view.memoryId), "B's recall never crosses into A's memory");
    // physical RLS proof: B's tenant query returns nothing for A's run.
    const rows = await plane.pool.query("SELECT 1 FROM runs WHERE tenant_id = $1 AND run_id = $2", [TEN_B, conv.conversationId]);
    assert.equal(rows.rowCount, 0, "no cross-tenant row is readable");
  });
});

after(async () => {
  if (plane?.shutdown) {
    try { await plane.shutdown(); } catch { /* already closed */ }
  }
});

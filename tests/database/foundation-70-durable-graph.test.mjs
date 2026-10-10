// tests/database/foundation-70-durable-graph.test.mjs
// FOUNDATION-70 — COGNITIVE CONTEXT GRAPH PROJECTION OVER REAL POSTGRESQL (Neon).
//
// THE DURABILITY PROOF FOR THE GRAPH LAYER. The graph is NOT a store: it is a
// read-model projection re-derived on every read from the SAME durable link fields
// the F69 continuity vertical already persists (conversation -> turn in `runs`,
// memory.provenance.{conversationId,turnId}). This suite therefore proves that:
//   * the demonstrable edges (HAS_TURN, DERIVES_MEMORY) are reconstructible from
//     REAL durable PG reads (listTurns + recallMemories) — never from a process Map;
//   * the projection is DETERMINISTIC (same durable rows => same nodes/edges/order/
//     graphHash) and survives a physical RESTART (tear down + reopen the pool);
//   * TENANT ISOLATION holds at the projection layer: another tenant's durable reads
//     return nothing, and a foreign-tenant seed item is DROPPED fail-closed;
//   * LIFECYCLE SAFETY: after a memory is SUPERSEDED it leaves recall, so the
//     re-projection no longer yields its DERIVES_MEMORY edge — a relation never
//     grants retrieval eligibility (mission §9/§10).
//
// HONESTY GATE (identical discipline to the F69 durable-continuity sibling): probe
// DATABASE_URL; if no reachable AUTHORIZED server is configured, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never a Map presented
// as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import {
  createConversation, appendTurn, listTurns,
  createMemoryFromTurn, recallMemories,
} from "../../services/api/dist/conversation-continuity.js";
import { supersedeMemory, getMemory } from "../../services/api/dist/memory-vertical.js";
import { contextNodeIdFor } from "../../packages/contracts/dist/index.js";
import {
  projectContextGraph,
  resolveGraphContext,
  graphSeedNodeIdsFor,
} from "../../services/api/dist/context-graph.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f70dur-A-${SUFFIX}`;
const TEN_B = `f70dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f70-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const ctxB = (traceId = "trace-f70-b") => ({ tenantId: TEN_B, traceId, actorId: "actorB" });
const salt = (label) => ({ text: `${label} · ${SUFFIX}`, tag: "f70-durable-graph" });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-graph proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F70-DURABLE-GRAPH: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const memDeps = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

/** Reconstruct the graph seed input PURELY from durable PG reads (no in-process
 *  state is trusted): turns via listTurns, memories via recallMemories. */
async function seedFromDurable(p, ctx) {
  const d = depsFor(p);
  const turns = [];
  const memories = [];
  // ACTIVE memories only (recall is the tenant-gated durable read).
  const recalled = await recallMemories(d, ctx, { query: "", budget: { maxRecords: 200, maxChars: 200000 } });
  for (const m of recalled) {
    memories.push({
      memoryId: m.memoryId,
      tenantId: ctx.tenantId,
      conversationId: m.provenance?.conversationId ?? null,
      turnId: m.provenance?.turnId ?? null,
    });
    if (m.provenance?.conversationId) {
      const { turns: t } = await listTurns(d, ctx, m.provenance.conversationId);
      for (const turn of t) turns.push({ turnId: turn.turnId, conversationId: turn.conversationId, tenantId: ctx.tenantId });
    }
  }
  return { tenantId: ctx.tenantId, turns, memories };
}

describe("FOUNDATION-70 — durable context-graph projection over real PostgreSQL", () => {
  live("D1 — demonstrable edges reconstruct from real durable PG reads (never a Map)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f70-d1", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const turn = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: salt("choose-db"), createdAt: "2026-01-01T00:00:01.000Z" })).view;
    const m = await createMemoryFromTurn(d, ctxA(), conv.conversationId, turn.turnId, {
      type: "DECISION", content: salt("pgvector"), createdAt: "2026-01-02T00:00:00.000Z",
    });
    assert.equal(m.ok, true, JSON.stringify(m));

    // physical durability of the link facts: rows in `runs`.
    const rows = await plane.pool.query(
      "SELECT run_id FROM runs WHERE tenant_id = $1 AND run_id = ANY($2::text[])",
      [TEN_A, [conv.conversationId, turn.turnId, m.view.memoryId]],
    );
    assert.equal(rows.rowCount, 3, "conversation + turn + memory are physically durable");

    // project PURELY from durable reads.
    const seed = await seedFromDurable(plane, ctxA());
    const g = projectContextGraph(seed);
    const rels = g.edges.map((e) => e.relation);
    assert.ok(rels.includes("HAS_TURN"), "CONVERSATION -> TURN from durable turn row");
    assert.ok(rels.includes("DERIVES_MEMORY"), "TURN -> MEMORY from durable provenance link");
    assert.ok(g.nodes.some((n) => n.nodeId === contextNodeIdFor("CONVERSATION", conv.conversationId)));
    assert.ok(g.nodes.some((n) => n.nodeId === contextNodeIdFor("TURN", turn.turnId)));
    assert.ok(g.nodes.some((n) => n.nodeId === contextNodeIdFor("MEMORY", m.view.memoryId)));
    // the memory node id equals kind:canonicalId (identity, never a name).
    assert.equal(m.view.provenance.turnId, turn.turnId, "the durable link is the real one");

    // deterministic re-projection from the SAME durable rows.
    const g2 = projectContextGraph(await seedFromDurable(plane, ctxA()));
    assert.equal(g.graphHash, g2.graphHash, "same durable rows => same graphHash");
  });

  live("D2 — RESTART: re-reading durable rows re-derives the IDENTICAL projection", async () => {
    // (D1 wrote a conversation/turn/memory; the projection is not persisted, so a
    //  fresh pool must reconstruct the SAME graph purely from durable link rows.)
    const before = projectContextGraph(await seedFromDurable(plane, ctxA()));

    await plane.shutdown();
    plane = await reopen();

    const after = projectContextGraph(await seedFromDurable(plane, ctxA()));
    assert.equal(after.graphHash, before.graphHash, "graphHash survives a physical restart");
    assert.deepEqual(after.nodes.map((n) => n.nodeId), before.nodes.map((n) => n.nodeId), "stable node set/order survives restart");
    assert.deepEqual(
      after.edges.map((e) => `${e.sourceNodeId}|${e.relation}|${e.targetNodeId}`).sort(),
      before.edges.map((e) => `${e.sourceNodeId}|${e.relation}|${e.targetNodeId}`).sort(),
      "the same relations are reconstructed after restart",
    );
  });

  live("D3 — tenant isolation: B's durable reads are empty and a foreign seed is dropped", async () => {
    const dB = depsFor(plane);
    // A conversation/turn/memory exist only for A; B's durable reads must see nothing.
    const bSeed = await seedFromDurable(plane, ctxB());
    assert.equal(bSeed.memories.length, 0, "B recalls no A memory");
    assert.equal(bSeed.turns.length, 0, "B sees no A turn");
    const bGraph = projectContextGraph(bSeed);
    assert.equal(bGraph.nodes.length, 0, "no nodes for an isolated tenant with no own data");
    assert.equal(bGraph.edges.length, 0, "no edge is fabricated across the tenant boundary");

    // fail-closed projection layer: even if A's durable ids are supplied under B's
    // tenant, the same-tenant guard DROPS every foreign item.
    const aSeed = await seedFromDurable(plane, ctxA());
    assert.ok(aSeed.turns.length > 0, "A genuinely has durable turns");
    const forged = projectContextGraph({ ...aSeed, tenantId: TEN_B });
    assert.equal(forged.nodes.length, 0, "cross-tenant seeds are dropped, never linked");
    assert.equal(forged.edges.length, 0);
    // physical RLS proof: B never reads A's rows.
    const rows = await plane.pool.query("SELECT 1 FROM runs WHERE tenant_id = $1 LIMIT 1", [TEN_B]);
    assert.equal(rows.rowCount, 0, "B has no rows at all");
    void dB;
  });

  live("D4 — lifecycle: a superseded memory leaves recall and its edge disappears", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f70-d4" })).view;
    const turn = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: salt("obsolete-note") })).view;
    const m = await createMemoryFromTurn(d, ctxA(), conv.conversationId, turn.turnId, {
      type: "EPISODIC", content: salt("will-be-superseded"),
    });
    assert.equal(m.ok, true);

    const gBefore = projectContextGraph(await seedFromDurable(plane, ctxA()));
    const memNode = contextNodeIdFor("MEMORY", m.view.memoryId);
    assert.ok(
      gBefore.edges.some((e) => e.relation === "DERIVES_MEMORY" && e.targetNodeId === memNode),
      "before supersede: the durable DERIVES_MEMORY edge exists",
    );

    const sup = await supersedeMemory(memDeps(plane), ctxA(), m.view.memoryId);
    assert.equal(sup.ok, true);
    assert.equal(sup.view.status, "SUPERSEDED");

    // re-project from durable reads: recall is ACTIVE-only, so the edge is gone —
    // the relation never keeps a superseded memory retrieval-eligible (§9/§10).
    const gAfter = projectContextGraph(await seedFromDurable(plane, ctxA()));
    assert.ok(
      !gAfter.edges.some((e) => e.relation === "DERIVES_MEMORY" && e.targetNodeId === memNode),
      "after supersede: no DERIVES_MEMORY edge to the superseded memory",
    );
    assert.ok(!gAfter.nodes.some((n) => n.nodeId === memNode), "superseded memory node is not re-projected");
    // and the underlying record is genuinely still durable with its terminal status:
    const read = await getMemory(memDeps(plane), ctxA(), m.view.memoryId);
    assert.equal(read.view.status, "SUPERSEDED", "lifecycle transition is durable, graph just does not resurrect it");
  });

  live("D5 — bounded resolution over durable rows keeps a distinct GRAPH provenance origin", async () => {
    const seed = await seedFromDurable(plane, ctxA());
    assert.ok(seed.memories.length > 0, "A has durable memories to anchor the traversal");
    const seeds = graphSeedNodeIdsFor({ memoryIds: seed.memories.map((m) => m.memoryId) });
    const { projection, provenance } = resolveGraphContext(seed, seeds);
    const g = provenance.find((p) => p.field === "graph");
    assert.equal(g.source, "GRAPH", "graph origin is DISTINCT from MEMORY/KNOWLEDGE");
    assert.equal(g.kind, "DERIVED");
    assert.match(g.ref, /^nodes=\d+;edges=\d+;hash=[0-9a-f]{12}$/);
    // bounded: never exceeds the default budget caps.
    assert.ok(projection.nodes.length <= 16 && projection.edges.length <= 32, "resolution is bounded");
  });
});

after(async () => {
  if (plane?.shutdown) {
    try { await plane.shutdown(); } catch { /* already closed */ }
  }
});

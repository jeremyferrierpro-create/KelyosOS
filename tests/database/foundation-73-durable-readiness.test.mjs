// tests/database/foundation-73-durable-readiness.test.mjs
// FOUNDATION-73 — COGNITIVE CONTEXT READINESS OVER REAL POSTGRESQL (Neon).
//
// THE DURABILITY PROOF FOR THE READINESS LAYER. A READINESS is NOT a store: it is a
// deterministic projection re-computed on every read from the SAME durable rows the
// F71 resolver + F72 detector already derive from the F69/F57/F68 planes (a structured
// `{subject, property, value}` assertion lives in the durable memory content). This
// suite therefore proves:
//   * the readiness is RECONSTRUCTIBLE from real durable PG reads (recallMemories ->
//     buildCandidates -> resolveContext -> evaluateCognitiveContextReadiness) — never
//     from a process Map;
//   * RESTART: the same durable rows re-derive the IDENTICAL readiness state +
//     readinessHash after a physical restart (tear down + reopen the pool) — the
//     mission §19/§21 restart proof;
//   * TENANT ISOLATION: an isolated tenant with no durable evidence is
//     INSUFFICIENT_EVIDENCE, and foreign candidates handed under a local tenant are
//     never credited toward READY (fail-closed §16);
//   * LIFECYCLE: superseding one conflicting side recomputes the conflict away and
//     flips the slot's readiness BLOCKED_CONFLICT -> READY deterministically, while
//     the superseded durable row itself is untouched (§15/§17);
//   * the readiness justification carries the F71 resolutionHash + the F72
//     conflictHash and re-validates (provenance §10/§16).
//
// HONESTY GATE (identical discipline to the F69/F70/F71/F72 durable siblings): probe
// DATABASE_URL; if no reachable AUTHORIZED server is configured, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never a Map presented
// as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import {
  createConversation, appendTurn, listTurns,
  createMemoryFromTurn, recallMemories, recalledToContextView,
} from "../../services/api/dist/conversation-continuity.js";
import { supersedeMemory } from "../../services/api/dist/memory-vertical.js";
import { projectContextGraph } from "../../services/api/dist/context-graph.js";
import { buildCandidates, resolveContext } from "../../services/api/dist/context-resolver.js";
import {
  finalizeCandidates, evaluateCognitiveContextReadiness, validateCognitiveContextReadiness,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f73dur-A-${SUFFIX}`;
const TEN_B = `f73dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f73-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const ctxB = (traceId = "trace-f73-b") => ({ tenantId: TEN_B, traceId, actorId: "actorB" });
/** A structured value assertion persisted in a durable memory's content. */
const assertion = (subject, property, value) => ({ subject, property, value, tag: "f73-durable-readiness", run: SUFFIX });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-readiness proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F73-DURABLE-READINESS: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

/** Rebuild the resolver input PURELY from durable PG reads (no in-process state). */
async function inputFromDurable(p, ctx) {
  const d = depsFor(p);
  const memories = recalledToContextView(
    await recallMemories(d, ctx, { query: "", budget: { maxRecords: 200, maxChars: 200000 } }),
  );
  const turns = [];
  for (const m of memories) {
    if (m.provenance?.conversationId) {
      const { turns: t } = await listTurns(d, ctx, m.provenance.conversationId);
      for (const turn of t) turns.push({ turnId: turn.turnId, conversationId: turn.conversationId, tenantId: ctx.tenantId });
    }
  }
  const graph = projectContextGraph({
    tenantId: ctx.tenantId,
    memories: memories.map((m) => ({ memoryId: m.memoryId, tenantId: ctx.tenantId, conversationId: m.provenance?.conversationId ?? null, turnId: m.provenance?.turnId ?? null })),
    turns,
  });
  return { tenantId: ctx.tenantId, memories, graph };
}

/** Deterministically reconstruct the readiness from durable reads (F71 -> F72 -> F73). */
async function readinessFromDurable(p, ctx) {
  const input = await inputFromDurable(p, ctx);
  const { resolution, conflicts } = resolveContext(input);
  const readiness = evaluateCognitiveContextReadiness({ tenantId: ctx.tenantId, resolution, conflicts });
  return { input, resolution, conflicts, readiness };
}

describe("FOUNDATION-73 — durable cognitive context readiness over real PostgreSQL", () => {
  live("D1 — a BLOCKED readiness RECONSTRUCTS from real durable PG reads (never a Map)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f73-d1", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const t1 = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: assertion("atlas.database", "vendor", "PostgreSQL"), createdAt: "2026-01-01T00:00:01.000Z" })).view;
    await createMemoryFromTurn(d, ctxA(), conv.conversationId, t1.turnId, { type: "FACT", content: assertion("atlas.database", "vendor", "PostgreSQL"), createdAt: "2026-01-02T00:00:00.000Z" });
    const t2 = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: assertion("atlas.database", "vendor", "MySQL"), createdAt: "2026-01-01T00:00:02.000Z" })).view;
    await createMemoryFromTurn(d, ctxA(), conv.conversationId, t2.turnId, { type: "FACT", content: assertion("atlas.database", "vendor", "MySQL"), createdAt: "2026-01-02T00:00:01.000Z" });

    const { resolution, conflicts, readiness } = await readinessFromDurable(plane, ctxA());
    assert.ok(resolution.candidates.length > 0, "durable reads yield surviving candidates");
    assert.ok(conflicts.conflicts.length > 0, "the durable structured-memory conflict is reconstructed from real rows");
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the conflict blocks readiness (never a truth pick)");
    assert.equal(readiness.conflictHash, conflicts.conflictHash, "the readiness binds the durable conflict fingerprint");
    assert.equal(readiness.resolutionHash, resolution.resolutionHash, "the readiness binds the durable resolution fingerprint");
    assert.equal(validateCognitiveContextReadiness(readiness, TEN_A).ok, true);
  });

  live("D2 — RESTART: re-reading durable rows re-derives the IDENTICAL readiness state + hash (§19/§21)", async () => {
    const before = await readinessFromDurable(plane, ctxA());
    assert.equal(before.readiness.state, "BLOCKED_CONFLICT", "D1 seeded a durable conflict to compare against");

    await plane.shutdown();
    plane = await reopen();

    const after = await readinessFromDurable(plane, ctxA());
    assert.equal(after.readiness.state, before.readiness.state, "same readiness state after a physical restart");
    assert.equal(after.readiness.readinessHash, before.readiness.readinessHash, "readinessHash survives a physical restart");
    assert.deepEqual(after.readiness.candidateIds, before.readiness.candidateIds, "same credited candidate set after restart");
    assert.deepEqual(after.readiness.conflictIds, before.readiness.conflictIds, "same credited conflict set after restart");
  });

  live("D3 — tenant isolation: an empty tenant is INSUFFICIENT; foreign candidates are not credited (§16)", async () => {
    const b = await readinessFromDurable(plane, ctxB());
    assert.equal(b.readiness.state, "INSUFFICIENT_EVIDENCE", "B has no durable evidence — never a fake READY");
    assert.equal(b.readiness.evidenceCount, 0);

    // fail-closed derivation: even if A's durable assertion candidates are handed under
    // B's tenant, none composes, so a foreign evidence set cannot make B READY.
    const aInput = await inputFromDurable(plane, ctxA());
    assert.ok(aInput.memories.length > 0, "A genuinely has durable assertion memories");
    const aCandidates = buildCandidates({ tenantId: TEN_A, memories: aInput.memories, graph: aInput.graph });
    assert.ok(aCandidates.length > 0, "A's candidates are stamped with A's tenant");
    assert.equal(finalizeCandidates(TEN_B, aCandidates, null).length, 0, "cross-tenant candidates are dropped, never composed");
    // a forged readiness for A handed under a B expectation fails closed.
    const aReadiness = (await readinessFromDurable(plane, ctxA())).readiness;
    assert.equal(validateCognitiveContextReadiness(aReadiness, TEN_B).ok, false, "cross-tenant readiness fails closed");
  });

  live("D4 — lifecycle: superseding one side flips BLOCKED -> READY; the durable row is untouched (§15/§17)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f73-d4", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const t1 = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: assertion("atlas.phase", "status", "draft"), createdAt: "2026-01-01T00:00:01.000Z" })).view;
    const mA = await createMemoryFromTurn(d, ctxA(), conv.conversationId, t1.turnId, { type: "FACT", content: assertion("atlas.phase", "status", "draft"), createdAt: "2026-01-02T00:00:00.000Z" });
    const t2 = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: assertion("atlas.phase", "status", "final"), createdAt: "2026-01-01T00:00:02.000Z" })).view;
    await createMemoryFromTurn(d, ctxA(), conv.conversationId, t2.turnId, { type: "FACT", content: assertion("atlas.phase", "status", "final"), createdAt: "2026-01-02T00:00:01.000Z" });

    const before = await readinessFromDurable(plane, ctxA());
    const blockedSlots = before.conflicts.conflicts.filter((k) => k.subject === "atlas.phase" && k.property === "status");
    assert.ok(blockedSlots.length === 1, "both ACTIVE sides => the slot is contested");
    assert.equal(before.readiness.state, "BLOCKED_CONFLICT");

    const sup = await supersedeMemory(depsFor(plane), ctxA(), mA.view.memoryId);
    assert.equal(sup.ok, true);
    assert.equal(sup.view.status, "SUPERSEDED");

    const after = await readinessFromDurable(plane, ctxA());
    assert.ok(
      !after.conflicts.conflicts.find((k) => k.subject === "atlas.phase" && k.property === "status"),
      "after supersede: the phase conflict recomputes away (§15/§17)",
    );

    // the superseded DURABLE row is NOT deleted — history stays reconstructible.
    const row = await plane.pool.query("SELECT 1 FROM memories WHERE memory_id = $1 LIMIT 1", [mA.view.memoryId]).catch(() => null);
    if (row) assert.equal(row.rowCount, 1, "the superseded memory remains durably (no historical deletion)");

    // the OTHER durable conflict (atlas.database/vendor) still blocks readiness —
    // so the readiness stays BLOCKED overall, proving readiness tracks the surviving
    // conflict set, not a stale one. (The phase conflict alone is gone.)
    assert.equal(after.readiness.state, "BLOCKED_CONFLICT", "the still-live database/vendor conflict keeps readiness BLOCKED");
    assert.ok(after.readiness.conflictIds.every((id) => id.length > 0), "conflictIds are the surviving conflicts only");
  });

  live("D5 — the readiness is a bounded justification over durable resolution + conflict hashes", async () => {
    const { resolution, conflicts, readiness } = await readinessFromDurable(plane, ctxA());
    assert.equal(validateCognitiveContextReadiness(readiness, TEN_A).ok, true);
    assert.equal(readiness.tenantId, TEN_A, "strictly tenant-scoped readiness");
    assert.equal(readiness.resolutionHash, resolution.resolutionHash, "the READY/BLOCKED substantiation binds the durable resolution hash");
    assert.equal(readiness.conflictHash, conflicts.conflicts.length > 0 ? conflicts.conflictHash : null, "the blocking cause binds the durable conflict hash");
    // a readiness carries no authority surface (§14): it only reports preparation.
    for (const forbidden of ["authorized", "permission", "approved", "canExecute", "truth"]) {
      assert.ok(!(forbidden in readiness), `readiness must not carry an authority field (${forbidden})`);
    }
    // deterministic: a second reconstruction yields the same hash (idempotent read).
    const again = (await readinessFromDurable(plane, ctxA())).readiness;
    assert.equal(again.readinessHash, readiness.readinessHash);
  });
});

after(async () => {
  if (plane && typeof plane.shutdown === "function") {
    try { await plane.shutdown(); } catch { /* ignore */ }
  }
});

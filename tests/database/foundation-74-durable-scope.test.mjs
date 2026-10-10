// tests/database/foundation-74-durable-scope.test.mjs
// FOUNDATION-74 — COGNITIVE OBJECTIVE & CONFLICT SCOPE OVER REAL POSTGRESQL (Neon).
//
// THE DURABILITY PROOF FOR THE SCOPE LAYER. A SCOPE is NOT a store: it is a
// deterministic projection re-computed on every read from the SAME durable rows the
// F71 resolver + F72 detector already derive (a structured {subject,property,value}
// assertion lives in the durable memory content). This suite therefore proves:
//   * the objective-aware readiness is RECONSTRUCTIBLE from real durable PG reads and a
//     structured objective — never from a process Map;
//   * RESTART: the same durable rows + the same objective re-derive the IDENTICAL state +
//     scopeHash + readinessHash after a physical restart (shutdown + reopen) — §17;
//   * PRECISION: the SAME durable conflict pool yields BLOCKED for a budget objective and
//     READY for a documents objective (structure, not data, drives the decision) — §2;
//   * TENANT ISOLATION: a foreign objective leaves every conflict UNKNOWN => BLOCKED, a
//     foreign readiness fails closed, and an empty tenant is INSUFFICIENT — §11;
//   * INTEGRITY: the scope view re-validates against the durable conflict and a forged
//     relevant->irrelevant scope is detectable (SCOPE_RESULT_MISMATCH) — §10/§11.
//
// HONESTY GATE (identical discipline to the F69-F73 durable siblings): probe DATABASE_URL;
// if no reachable AUTHORIZED server is configured, record BLOCKED and SKIP every check —
// never pg-mem, never a simulated restart, never a Map presented as durable, never a
// BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import {
  createConversation, appendTurn, listTurns,
  createMemoryFromTurn, recallMemories, recalledToContextView,
} from "../../services/api/dist/conversation-continuity.js";
import { projectContextGraph } from "../../services/api/dist/context-graph.js";
import { buildCandidates, resolveContext } from "../../services/api/dist/context-resolver.js";
import {
  buildCognitiveObjective, scopeConflictsToObjective, blockingConflictIds,
  validateCognitiveConflictScope, evaluateCognitiveContextReadiness, validateCognitiveContextReadiness,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f74dur-A-${SUFFIX}`;
const TEN_B = `f74dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f74-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const ctxB = (traceId = "trace-f74-b") => ({ tenantId: TEN_B, traceId, actorId: "actorB" });
const assertion = (subject, property, value) => ({ subject, property, value, tag: "f74-durable-scope", run: SUFFIX });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-scope proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F74-DURABLE-SCOPE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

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

/** Reconstruct the objective-aware readiness from durable reads (F71 -> F72 -> F74 -> F73). */
async function readinessFromDurable(p, ctx, objective) {
  const input = await inputFromDurable(p, ctx);
  const { resolution, conflicts } = resolveContext(input);
  const view = conflicts.conflicts.length > 0 && objective ? scopeConflictsToObjective(conflicts, objective) : null;
  const readiness = evaluateCognitiveContextReadiness({ tenantId: ctx.tenantId, resolution, conflicts }, objective ?? null);
  return { input, resolution, conflicts, view, readiness };
}

const objBudget = (tenant) => buildCognitiveObjective({ tenantId: tenant, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const objDocs = (tenant) => buildCognitiveObjective({ tenantId: tenant, taskType: "document_index", subject: "atlas.doc", slots: [{ subject: "atlas.doc", property: "title" }], scopeIsExhaustive: true });

describe("FOUNDATION-74 — durable cognitive objective & conflict scope over real PostgreSQL", () => {
  live("D1 — an objective-aware BLOCKED readiness RECONSTRUCTS from real durable PG reads (never a Map)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f74-d1", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    for (const [s, p, v] of [["atlas.budget", "total", "100"], ["atlas.budget", "total", "200"], ["atlas.database", "vendor", "PostgreSQL"], ["atlas.database", "vendor", "MySQL"]]) {
      const t = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: assertion(s, p, v), createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(d, ctxA(), conv.conversationId, t.turnId, { type: "FACT", content: assertion(s, p, v), createdAt: "2026-01-02T00:00:00.000Z" });
    }
    const { conflicts, readiness } = await readinessFromDurable(plane, ctxA(), objBudget(TEN_A));
    assert.ok(conflicts.conflicts.length >= 2, "two conflicting slots reconstruct from real rows");
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the relevant budget conflict blocks (never a truth pick)");
    assert.ok(readiness.conflictIds.length >= 2, "ALL detected conflicts remain in the set (none removed / resolved)");
    assert.ok(readiness.blockingConflictIds.length >= 1, "the budget slot blocks this objective");
    assert.equal(validateCognitiveContextReadiness(readiness, TEN_A).ok, true);
  });

  live("D2 — RESTART: the same durable rows + objective re-derive the IDENTICAL scopeHash + readinessHash (§17)", async () => {
    const before = await readinessFromDurable(plane, ctxA(), objBudget(TEN_A));
    assert.equal(before.readiness.state, "BLOCKED_CONFLICT", "D1 seeded a durable conflict to compare against");

    await plane.shutdown();
    plane = await reopen();

    const after = await readinessFromDurable(plane, ctxA(), objBudget(TEN_A));
    assert.equal(after.readiness.state, before.readiness.state, "same state after a physical restart");
    assert.equal(after.view.scopeHash, before.view.scopeHash, "scopeHash survives a physical restart");
    assert.equal(after.readiness.readinessHash, before.readiness.readinessHash, "readinessHash survives a physical restart");
    assert.deepEqual(after.readiness.blockingConflictIds, before.readiness.blockingConflictIds, "same blocking subset after restart");
    assert.equal(after.readiness.objectiveId, before.readiness.objectiveId, "same objective identity after restart");
  });

  live("D3 — PRECISION: the SAME durable pool is BLOCKED for the budget objective and READY for the documents objective (§2)", async () => {
    const budget = await readinessFromDurable(plane, ctxA(), objBudget(TEN_A));
    const docs = await readinessFromDurable(plane, ctxA(), objDocs(TEN_A));
    assert.equal(budget.readiness.state, "BLOCKED_CONFLICT");
    assert.equal(docs.readiness.state, "READY", "an out-of-scope conflict stops blocking THIS objective");
    assert.equal(docs.readiness.conflictIds.length, budget.readiness.conflictIds.length, "the conflict set is IDENTICAL (not deleted)");
    assert.deepEqual([...docs.readiness.blockingConflictIds], [], "none blocks the documents objective");
    assert.notEqual(docs.readiness.readinessHash, budget.readiness.readinessHash, "objective identity binds into the hash (§10)");
  });

  live("D4 — TENANT: a foreign objective leaves every conflict UNKNOWN => BLOCKED; an empty tenant is INSUFFICIENT (§11)", async () => {
    const b = await readinessFromDurable(plane, ctxB(), objBudget(TEN_B));
    assert.equal(b.readiness.state, "INSUFFICIENT_EVIDENCE", "B has no durable evidence — never a fake READY");
    assert.equal(b.readiness.evidenceCount, 0);

    // A foreign (tenant B) objective applied to A's durable conflicts scopes them all
    // UNKNOWN (TENANT_MISMATCH) and can NEVER make A READY.
    const aConflicts = (await resolveContext(await inputFromDurable(plane, ctxA()))).conflicts;
    assert.ok(aConflicts.conflicts.length >= 2, "A genuinely has durable conflicts");
    const view = scopeConflictsToObjective(aConflicts, objBudget(TEN_B));
    assert.ok(view.scopes.every((s) => s.scope === "UNKNOWN" && s.reason === "TENANT_MISMATCH"), "a foreign objective cannot unblock");
    const aReadiness = (await readinessFromDurable(plane, ctxA(), objBudget(TEN_B))).readiness;
    assert.equal(aReadiness.state, "BLOCKED_CONFLICT");
    assert.equal(validateCognitiveContextReadiness(aReadiness, TEN_B).ok, false, "cross-tenant readiness fails closed");
  });

  live("D5 — INTEGRITY: the scope view re-validates from the durable conflict; a forged relevant->irrelevant scope is detected (§10/§11)", async () => {
    const { conflicts } = await readinessFromDurable(plane, ctxA(), objBudget(TEN_A));
    const o = objBudget(TEN_A);
    const honest = scopeConflictsToObjective(conflicts, o);
    assert.equal(validateCognitiveConflictScope(honest, o, conflicts, TEN_A).ok, true, "the honest scope re-validates against the durable conflict");
    // forge: relabel every RELEVANT as IRRELEVANT to fake a bypass.
    const forged = { ...honest, scopes: honest.scopes.map((s) => ({ ...s, scope: "IRRELEVANT", reason: "OUT_OF_EXHAUSTIVE_SCOPE" })) };
    const v = validateCognitiveConflictScope(forged, o, conflicts, TEN_A);
    assert.equal(v.ok, false, "a relevant conflict cannot be forged as out-of-scope");
    assert.ok(v.errors.some((e) => e.startsWith("SCOPE_RESULT_MISMATCH")));
    // the readiness for the budget objective genuinely blocks a durable bypass attempt.
    assert.deepEqual(blockingConflictIds(honest).length >= 1, true, "the relevant budget conflict is in the blocking set");
  });
});

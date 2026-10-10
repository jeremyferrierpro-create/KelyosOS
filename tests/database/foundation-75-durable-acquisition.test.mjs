// tests/database/foundation-75-durable-acquisition.test.mjs
// FOUNDATION-75 — COGNITIVE OBJECTIVE ACQUISITION OVER REAL POSTGRESQL (Neon).
//
// THE DURABILITY PROOF FOR THE ACQUISITION LAYER. An ACQUISITION is NOT a store: F75
// persists NOTHING (NEW_TABLES/STORES/MIGRATIONS = 0). It is a deterministic projection
// re-computed on every read from durable rows that ALREADY exist (an F69 conversation
// TURN whose content is an ALREADY-STRUCTURED {subject, property} assertion). This suite
// therefore proves, over real durable PG reads and NEVER a process Map:
//   * RECONSTRUCT — an ACCEPTED canonical objective + acquisitionHash are re-derived
//     identically from the durable turn content via acquireObjectiveFromTurn (§17/§24);
//   * RESTART — after a physical shutdown + reopen, the SAME durable turn re-acquires the
//     IDENTICAL objectiveId + acquisitionHash and feeds the IDENTICAL F74/F73 readiness;
//   * FREE TEXT IS NEVER AN OBJECTIVE — a durable plain-text turn yields INSUFFICIENT,
//     the F74 gate stays null and the readiness is BYTE-IDENTICAL to the no-objective
//     default (§6/§12);
//   * TENANT ISOLATION — a foreign objective leaves A's durable conflicts UNKNOWN =>
//     BLOCKED, and a cross-tenant acquisition fails closed (§16);
//   * INTEGRITY — a modified durable turn content yields a DIFFERENT objective identity,
//     while a tampered acquisition record (forged hash / removed objective) is detected
//     by validateCognitiveObjectiveAcquisition (§8/§15).
//
// HONESTY GATE (identical discipline to the F69-F74 durable siblings): probe DATABASE_URL;
// if no reachable AUTHORIZED server is configured, record BLOCKED and SKIP every check —
// never pg-mem, never a simulated restart, never a Map presented as durable, never a
// BLOCKED reported as PASS. A skipped live test NEVER counts as a proof.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import {
  createConversation, appendTurn, listTurns,
  createMemoryFromTurn, recallMemories, recalledToContextView,
} from "../../services/api/dist/conversation-continuity.js";
import { projectContextGraph } from "../../services/api/dist/context-graph.js";
import { resolveContext } from "../../services/api/dist/context-resolver.js";
import {
  buildCognitiveObjective, scopeConflictsToObjective,
  evaluateCognitiveContextReadiness, validateCognitiveContextReadiness,
  // FOUNDATION-75 -----------------------------------------------------------------
  acquireObjectiveFromTurn, acquireCognitiveObjective, acceptedObjectiveForScope,
  validateCognitiveObjectiveAcquisition, computeAcquisitionHash,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f75dur-A-${SUFFIX}`;
const TEN_B = `f75dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f75-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const ctxB = (traceId = "trace-f75-b") => ({ tenantId: TEN_B, traceId, actorId: "actorB" });
const seedAssertion = (subject, property, value) => ({ subject, property, value, tag: "f75-durable-acq", run: SUFFIX });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-acquisition proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F75-DURABLE-ACQUISITION: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

/** Read the durable structured turn for a conversation key (real PG rows, never a Map). */
async function durableTurnByKey(p, ctx, key) {
  const d = depsFor(p);
  const conv = (await createConversation(d, ctx, { key, createdAt: "2026-01-01T00:00:00.000Z" })).view;
  const { turns } = await listTurns(d, ctx, conv.conversationId);
  return { conv, turns };
}

/** Rebuild the conflict-carrying durable input (F71 -> F72) for a tenant. */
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
  const readiness = evaluateCognitiveContextReadiness({ tenantId: ctx.tenantId, resolution, conflicts }, objective ?? null);
  return { input, resolution, conflicts, readiness };
}

describe("FOUNDATION-75 — durable cognitive objective acquisition over real PostgreSQL", () => {
  // -- D1: an ACCEPTED objective RECONSTRUCTS from a real durable turn ---------
  live("D1 — an ACCEPTED objective + acquisitionHash RECONSTRUCT from real durable PG turn reads (never a Map)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f75-d1-conflicts", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    for (const [s, p, v] of [["atlas.budget", "total", "100"], ["atlas.budget", "total", "200"], ["atlas.database", "vendor", "PostgreSQL"], ["atlas.database", "vendor", "MySQL"]]) {
      const t = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: seedAssertion(s, p, v), createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(d, ctxA(), conv.conversationId, t.turnId, { type: "FACT", content: seedAssertion(s, p, v), createdAt: "2026-01-02T00:00:00.000Z" });
    }
    // the objective-bearing turn: an ALREADY-STRUCTURED {subject, property} assertion.
    const objConv = (await createConversation(d, ctxA(), { key: "f75-d1-objective", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(d, ctxA(), objConv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" });

    const { turns } = await durableTurnByKey(plane, ctxA(), "f75-d1-objective");
    const src = turns.find((t) => t.content?.subject === "atlas.budget" && t.content?.property === "total");
    assert.ok(src, "the structured durable turn is read back from real PG rows");

    const acq = acquireObjectiveFromTurn(src, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.equal(acq.status, "ACCEPTED");
    assert.equal(acq.origin, "DERIVED");
    assert.equal(acq.provenance.turnId, src.turnId, "the durable turn identity is traceable (Turn != Objective)");
    assert.equal(validateCognitiveObjectiveAcquisition(acq, TEN_A).ok, true);

    // and it is a real, usable objective for the durable F74/F73 chain:
    const { conflicts, readiness } = await readinessFromDurable(plane, ctxA(), acceptedObjectiveForScope(acq));
    assert.ok(conflicts.conflicts.length >= 2, "durable conflicts reconstruct from real rows");
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the relevant budget conflict blocks");
    assert.ok(scopeConflictsToObjective(conflicts, acq.objective).scopes.some((s) => s.scope === "RELEVANT"));
  });

  // -- D2: RESTART invariance ---------------------------------------------------
  live("D2 — RESTART: the SAME durable turn re-acquires the IDENTICAL objectiveId + acquisitionHash (§17)", async () => {
    const before = await durableTurnByKey(plane, ctxA(), "f75-d1-objective");
    const beforeTurn = before.turns.find((t) => t.content?.subject === "atlas.budget");
    assert.ok(beforeTurn, "D1 seeded a durable objective turn to compare against");
    const acqBefore = acquireObjectiveFromTurn(beforeTurn, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    const readyBefore = await readinessFromDurable(plane, ctxA(), acceptedObjectiveForScope(acqBefore));

    await plane.shutdown();
    plane = await reopen();

    const after = await durableTurnByKey(plane, ctxA(), "f75-d1-objective");
    const afterTurn = after.turns.find((t) => t.content?.subject === "atlas.budget");
    const acqAfter = acquireObjectiveFromTurn(afterTurn, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.equal(acqAfter.objectiveId, acqBefore.objectiveId, "same objective identity after a physical restart");
    assert.equal(acqAfter.acquisitionHash, acqBefore.acquisitionHash, "acquisitionHash survives a physical restart");
    assert.equal(validateCognitiveObjectiveAcquisition(acqAfter, TEN_A).ok, true);
    const readyAfter = await readinessFromDurable(plane, ctxA(), acceptedObjectiveForScope(acqAfter));
    assert.equal(readyAfter.readiness.readinessHash, readyBefore.readiness.readinessHash, "the fed readinessHash survives the restart too");
  });

  // -- D3: a durable plain-text turn NEVER becomes an objective -----------------
  live("D3 — a durable free-text turn yields INSUFFICIENT; the F74 gate stays null and readiness is BYTE-IDENTICAL (§6/§12)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f75-d3-freetext", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: "Analyse le projet Dupont", createdAt: "2026-01-01T00:00:00.000Z" });

    const { turns } = await durableTurnByKey(plane, ctxA(), "f75-d3-freetext");
    const textTurn = turns.find((t) => typeof t.content === "string");
    assert.ok(textTurn, "the plain-text durable turn is read back");
    const acq = acquireObjectiveFromTurn(textTurn, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.equal(acq.status, "INSUFFICIENT", "free text NEVER fabricates project:Dupont");
    assert.equal(acq.objective, null);
    assert.equal(acceptedObjectiveForScope(acq), null, "F74 is NOT called as if an objective existed");

    const { conflicts } = await readinessFromDurable(plane, ctxA(), null);
    const gated = evaluateCognitiveContextReadiness({ tenantId: TEN_A, conflicts }, acceptedObjectiveForScope(acq));
    const legacy = evaluateCognitiveContextReadiness({ tenantId: TEN_A, conflicts });
    assert.equal(gated.readinessHash, legacy.readinessHash, "no objective => byte-identical to the pre-F74 default");
  });

  // -- D4: TENANT isolation -----------------------------------------------------
  live("D4 — TENANT: a foreign objective leaves A's durable conflicts UNKNOWN => BLOCKED; a cross-tenant acquisition fails closed (§16)", async () => {
    const { conflicts } = await readinessFromDurable(plane, ctxA(), null);
    assert.ok(conflicts.conflicts.length >= 2, "A genuinely has durable conflicts");
    const foreignObj = buildCognitiveObjective({ tenantId: TEN_B, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const view = scopeConflictsToObjective(conflicts, foreignObj);
    assert.ok(view.scopes.every((s) => s.scope === "UNKNOWN" && s.reason === "TENANT_MISMATCH"), "a foreign objective cannot unblock");
    const aReadiness = (await readinessFromDurable(plane, ctxA(), foreignObj)).readiness;
    assert.equal(aReadiness.state, "BLOCKED_CONFLICT");
    assert.equal(validateCognitiveContextReadiness(aReadiness, TEN_B).ok, false, "cross-tenant readiness fails closed");

    // a cross-tenant acquisition (provenance tenant != acquisition tenant) is INVALID.
    const prov = { actorId: "actorA", tenantId: TEN_B, contextTraceId: "t", source: "USER_INPUT", sourceRef: null, conversationId: null, turnId: null };
    const cross = acquireCognitiveObjective({ tenantId: TEN_A, provenance: prov, explicit: { tenantId: TEN_A, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true } });
    assert.equal(cross.status, "INVALID", "provenance/tenant incoherence is a hard, honest failure");
    assert.equal(acceptedObjectiveForScope(cross), null);
  });

  // -- D5: INTEGRITY — modified content / tampered record ----------------------
  live("D5 — INTEGRITY: a modified durable turn content => DIFFERENT objectiveId; a tampered acquisition is detected (§8/§15)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f75-d5-modify", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" });
    await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: "atlas.capex", property: "total" }, createdAt: "2026-01-01T00:00:01.000Z" });
    const { turns } = await durableTurnByKey(plane, ctxA(), "f75-d5-modify");
    const budgetTurn = turns.find((t) => t.content?.subject === "atlas.budget");
    const capexTurn = turns.find((t) => t.content?.subject === "atlas.capex");
    const a = acquireObjectiveFromTurn(budgetTurn, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    const b = acquireObjectiveFromTurn(capexTurn, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.notEqual(a.objectiveId, b.objectiveId, "a different durable subject => a different content-bound identity (§8)");

    // tamper 1: an ACCEPTED record that silently drops its carried objective -> STATE_INCONSISTENT.
    const dropped = { ...a, objective: null };
    const v1 = validateCognitiveObjectiveAcquisition(dropped, TEN_A);
    assert.equal(v1.ok, false, "an ACCEPTED record cannot silently drop its objective");
    assert.ok(v1.errors.some((e) => e.startsWith("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT")));
    // tamper 2: forge a suppressed state (ACCEPTED -> INSUFFICIENT) WITHOUT rebinding the hash.
    // status is inside the canonical core, so the bound acquisitionHash no longer matches.
    const forged = { ...a, status: "INSUFFICIENT" };
    const v2 = validateCognitiveObjectiveAcquisition(forged, TEN_A);
    assert.equal(v2.ok, false, "a suppressed acquisition cannot be forged over a valid hash");
    assert.ok(v2.errors.some((e) => e.startsWith("OBJECTIVE_ACQUISITION_HASH_MISMATCH")), "the tampered core no longer matches the bound hash");
    // the honest record re-binds identically via the ONE hash authority.
    const { acquisitionHash, ...honestCore } = a;
    assert.equal(computeAcquisitionHash(honestCore), acquisitionHash, "the canonical hash is the ONE fingerprint over the core");
  });
});

// tests/database/foundation-76-durable-boundary.test.mjs
// FOUNDATION-76 — COGNITIVE OBJECTIVE ACQUISITION BOUNDARY OVER REAL POSTGRESQL (Neon).
//
// THE DURABILITY PROOF FOR THE BOUNDARY. F76 persists NOTHING (NEW_TABLES/STORES/
// MIGRATIONS = 0); the candidate + proposal + acquisition are deterministic projections
// re-computed from data that ALREADY exists (an F69 conversation TURN whose content is an
// ALREADY-STRUCTURED {subject, property} assertion). This suite proves, over real durable
// PG reads and NEVER a process Map (mission §20 Scenario F + §21):
//   * RECONSTRUCT — classify -> propose -> admit yields an ACCEPTED objective + identical
//     candidateHash + acquisitionHash from a real durable PG turn (never a Map);
//   * RESTART — after a physical shutdown + reopen, the SAME durable turn re-produces the
//     IDENTICAL objectiveId + candidateHash + acquisitionHash through the whole boundary;
//   * FREE TEXT — a durable plain-text turn => UNSUPPORTED => no accepted objective =>
//     the F74-fed readiness is BYTE-IDENTICAL to the no-objective default (§9/§16);
//   * TENANT ISOLATION — a foreign turn is INVALID; a foreign objective leaves A's durable
//     conflicts UNKNOWN => BLOCKED (§13);
//   * INTEGRITY — a modified durable turn subject changes the identity; a forged
//     candidateHash fails validation AND is refused by the gate (no consumable objective).
//
// HONESTY GATE (identical discipline to the F69-F75 durable siblings): probe DATABASE_URL;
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
  acceptedObjectiveForScope, validateCognitiveObjectiveAcquisition,
  // FOUNDATION-76 -----------------------------------------------------------------
  classifyObjectiveAcquisitionSource, proposeObjectiveCandidate, admitObjectiveCandidate,
  runObjectiveAcquisitionBoundary, validateCognitiveObjectiveCandidate, computeCandidateHash,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f76dur-A-${SUFFIX}`;
const TEN_B = `f76dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f76-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const ctxB = (traceId = "trace-f76-b") => ({ tenantId: TEN_B, traceId, actorId: "actorB" });
const seedAssertion = (subject, property, value) => ({ subject, property, value, tag: "f76-durable-boundary", run: SUFFIX });
const provA = (o = {}) => ({ actorId: "actorA", tenantId: TEN_A, contextTraceId: "trace-f76-a", source: "USER_INPUT", sourceRef: null, conversationId: o.conversationId ?? null, turnId: o.turnId ?? null });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-boundary proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F76-DURABLE-BOUNDARY: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

async function durableTurnByKey(p, ctx, key) {
  const d = depsFor(p);
  const conv = (await createConversation(d, ctx, { key, createdAt: "2026-01-01T00:00:00.000Z" })).view;
  const { turns } = await listTurns(d, ctx, conv.conversationId);
  return { conv, turns };
}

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

async function readinessFromDurable(p, ctx, objective) {
  const input = await inputFromDurable(p, ctx);
  const { resolution, conflicts } = resolveContext(input);
  const readiness = evaluateCognitiveContextReadiness({ tenantId: ctx.tenantId, resolution, conflicts }, objective ?? null);
  return { input, resolution, conflicts, readiness };
}

describe("FOUNDATION-76 — durable cognitive objective acquisition boundary over real PostgreSQL", () => {
  // -- D1: the whole boundary RECONSTRUCTS from a real durable turn -------------
  live("D1 — classify->propose->admit RECONSTRUCTS an ACCEPTED objective from real durable PG turn reads (never a Map)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f76-d1-conflicts", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    for (const [s, p, v] of [["atlas.budget", "total", "100"], ["atlas.budget", "total", "200"], ["atlas.database", "vendor", "PostgreSQL"], ["atlas.database", "vendor", "MySQL"]]) {
      const t = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: seedAssertion(s, p, v), createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(d, ctxA(), conv.conversationId, t.turnId, { type: "FACT", content: seedAssertion(s, p, v), createdAt: "2026-01-02T00:00:00.000Z" });
    }
    const objConv = (await createConversation(d, ctxA(), { key: "f76-d1-objective", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(d, ctxA(), objConv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" });

    const { turns } = await durableTurnByKey(plane, ctxA(), "f76-d1-objective");
    const src = turns.find((t) => t.content?.subject === "atlas.budget" && t.content?.property === "total");
    assert.ok(src, "the structured durable turn is read back from real PG rows");
    assert.equal(classifyObjectiveAcquisitionSource({ turn: src }), "STRUCTURED_TURN");

    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN_A, provenance: provA({ conversationId: src.conversationId, turnId: src.turnId }), turn: src }, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.equal(bnd.candidate.status, "PROPOSED");
    assert.equal(bnd.candidate.provenance.turnId, src.turnId, "the durable turn origin is traceable (Turn != Objective)");
    assert.equal(bnd.acquisition.status, "ACCEPTED");
    assert.equal(validateCognitiveObjectiveCandidate(bnd.candidate, TEN_A).ok, true);
    assert.equal(validateCognitiveObjectiveAcquisition(bnd.acquisition, TEN_A).ok, true);

    const { conflicts, readiness } = await readinessFromDurable(plane, ctxA(), bnd.objective);
    assert.ok(conflicts.conflicts.length >= 2, "durable conflicts reconstruct from real rows");
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the relevant budget conflict blocks");
    assert.ok(scopeConflictsToObjective(conflicts, bnd.objective).scopes.some((s) => s.scope === "RELEVANT"));
  });

  // -- D2 (Scenario F): RESTART invariance across the whole boundary ------------
  live("D2 RESTART — the SAME durable turn re-produces the IDENTICAL candidateHash + objectiveId + acquisitionHash (§20 Scenario F)", async () => {
    const before = await durableTurnByKey(plane, ctxA(), "f76-d1-objective");
    const beforeTurn = before.turns.find((t) => t.content?.subject === "atlas.budget");
    assert.ok(beforeTurn, "D1 seeded a durable objective turn to compare against");
    const bndBefore = runObjectiveAcquisitionBoundary({ tenantId: TEN_A, provenance: provA(), turn: beforeTurn }, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);

    await plane.shutdown();
    plane = await reopen();

    const after = await durableTurnByKey(plane, ctxA(), "f76-d1-objective");
    const afterTurn = after.turns.find((t) => t.content?.subject === "atlas.budget");
    const bndAfter = runObjectiveAcquisitionBoundary({ tenantId: TEN_A, provenance: provA(), turn: afterTurn }, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.equal(bndAfter.candidate.candidateHash, bndBefore.candidate.candidateHash, "candidateHash survives a physical restart");
    assert.equal(bndAfter.objective?.objectiveId, bndBefore.objective?.objectiveId, "objective identity survives the restart");
    assert.equal(bndAfter.acquisition.acquisitionHash, bndBefore.acquisition.acquisitionHash, "acquisitionHash survives a physical restart");
    const readyBefore = await readinessFromDurable(plane, ctxA(), bndBefore.objective);
    const readyAfter = await readinessFromDurable(plane, ctxA(), bndAfter.objective);
    assert.equal(readyAfter.readiness.readinessHash, readyBefore.readiness.readinessHash, "the fed readinessHash survives the restart too");
  });

  // -- D3: a durable free-text turn is UNSUPPORTED, never fabricates -----------
  live("D3 — a durable free-text turn => UNSUPPORTED => no accepted objective => readiness BYTE-IDENTICAL (§9/§16)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f76-d3-freetext", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: "Analyse le projet Dupont", createdAt: "2026-01-01T00:00:00.000Z" });

    const { turns } = await durableTurnByKey(plane, ctxA(), "f76-d3-freetext");
    const textTurn = turns.find((t) => typeof t.content === "string");
    assert.ok(textTurn, "the plain-text durable turn is read back");
    assert.equal(classifyObjectiveAcquisitionSource({ turn: textTurn }), "FREE_TEXT");
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN_A, provenance: provA(), turn: textTurn }, { taskType: "budget_report" }, TEN_A);
    assert.equal(bnd.candidate.status, "UNSUPPORTED");
    assert.equal(bnd.objective, null, "no project:Dupont is invented from words");
    assert.equal(acceptedObjectiveForScope(bnd.acquisition), null, "F74 is NOT called as if an objective existed");

    const { conflicts } = await readinessFromDurable(plane, ctxA(), null);
    const gated = evaluateCognitiveContextReadiness({ tenantId: TEN_A, conflicts }, bnd.objective);
    const legacy = evaluateCognitiveContextReadiness({ tenantId: TEN_A, conflicts });
    assert.equal(gated.readinessHash, legacy.readinessHash, "no objective => byte-identical to the pre-F74 default");
  });

  // -- D4: TENANT isolation ----------------------------------------------------
  live("D4 — TENANT: a foreign objective leaves A's durable conflicts UNKNOWN => BLOCKED; a foreign turn candidate is INVALID (§13)", async () => {
    const { conflicts } = await readinessFromDurable(plane, ctxA(), null);
    assert.ok(conflicts.conflicts.length >= 2, "A genuinely has durable conflicts");
    const foreignObj = buildCognitiveObjective({ tenantId: TEN_B, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const view = scopeConflictsToObjective(conflicts, foreignObj);
    assert.ok(view.scopes.every((s) => s.scope === "UNKNOWN" && s.reason === "TENANT_MISMATCH"), "a foreign objective cannot unblock");
    const aReadiness = (await readinessFromDurable(plane, ctxA(), foreignObj)).readiness;
    assert.equal(aReadiness.state, "BLOCKED_CONFLICT");
    assert.equal(validateCognitiveContextReadiness(aReadiness, TEN_B).ok, false, "cross-tenant readiness fails closed");

    // a foreign (B) durable turn cannot supply an A objective through the boundary.
    const bConv = (await createConversation(depsFor(plane), ctxB(), { key: "f76-d4-b", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(depsFor(plane), ctxB(), bConv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" });
    const bTurns = (await durableTurnByKey(plane, ctxB(), "f76-d4-b")).turns;
    const foreignTurn = bTurns.find((t) => t.content?.subject === "atlas.budget");
    const c = proposeObjectiveCandidate({ tenantId: TEN_A, provenance: provA(), turn: foreignTurn }, { taskType: "budget_report" });
    assert.equal(c.status, "INVALID", "a foreign turn belongs to another tenant");
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(c, TEN_A)), null);
  });

  // -- D5: INTEGRITY — modified content / forged hash --------------------------
  live("D5 — INTEGRITY: a modified durable turn => different identity; a forged candidateHash fails validation AND the gate refuses it (§10/§14)", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f76-d5-modify", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" });
    await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: "atlas.capex", property: "total" }, createdAt: "2026-01-01T00:00:01.000Z" });
    const { turns } = await durableTurnByKey(plane, ctxA(), "f76-d5-modify");
    const budgetTurn = turns.find((t) => t.content?.subject === "atlas.budget");
    const capexTurn = turns.find((t) => t.content?.subject === "atlas.capex");
    const bA = runObjectiveAcquisitionBoundary({ tenantId: TEN_A, provenance: provA(), turn: budgetTurn }, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    const bB = runObjectiveAcquisitionBoundary({ tenantId: TEN_A, provenance: provA(), turn: capexTurn }, { taskType: "budget_report", scopeIsExhaustive: true }, TEN_A);
    assert.notEqual(bA.objective.objectiveId, bB.objective.objectiveId, "a different durable subject => a different content-bound identity (§8)");
    assert.notEqual(bA.candidate.candidateHash, bB.candidate.candidateHash, "a different source => a different candidate identity");

    // forged candidateHash -> validation fails AND the gate produces no consumable objective.
    const forged = { ...bA.candidate, candidateHash: "candidate_deadbeef" };
    const v = validateCognitiveObjectiveCandidate(forged, TEN_A);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("OBJECTIVE_CANDIDATE_HASH_MISMATCH")));
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(forged, TEN_A)), null, "a forged candidate can never reach F74");

    // the honest candidate re-binds via the ONE hash authority.
    const { candidateHash, ...honestCore } = bA.candidate;
    assert.equal(computeCandidateHash(honestCore), candidateHash, "the canonical hash is the ONE fingerprint over the core");
  });
});

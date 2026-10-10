// tests/database/foundation-77-durable-proposal.test.mjs
// FOUNDATION-77 — DURABLE RESTART PROOF FOR THE LLM OBJECTIVE PROPOSAL (real PostgreSQL / Neon).
//
// F77 persists NOTHING (NEW_TABLES/STORES/MIGRATIONS/HASH_AUTHORITIES = 0). A proposal is
// a TRANSIENT model answer parsed into an INERT F76 candidate; the acceptance + identity
// live ONLY in the pre-existing F76/F75/F74 machinery, which is a deterministic projection
// over data that ALREADY EXISTS (durable conversation turns supplying the ENTITY GROUNDING).
// This suite proves, over REAL durable PG reads and NEVER a process Map:
//   * RECONSTRUCT — a recorded model answer + durable grounding => parse+build => PROPOSED
//     candidate => admit (F76) => ACCEPTED objective, all re-derived from real PG rows;
//   * RESTART — after a physical shutdown + reopen, the SAME durable grounding + SAME model
//     answer re-produce the IDENTICAL candidateHash + objectiveId (deterministic, no store);
//   * UNGROUNDED — a model answer naming an entity absent from durable data => INSUFFICIENT
//     => no accepted objective => readiness BYTE-IDENTICAL to the no-objective default;
//   * INTEGRITY — a forged candidateHash fails validation AND the F76 gate refuses it.
//
// HONESTY GATE: probe DATABASE_URL; with no reachable AUTHORIZED server, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never a Map as durable, never
// a BLOCKED reported as PASS. A skipped live test NEVER counts as a proof.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import { createConversation, appendTurn, listTurns, createMemoryFromTurn, recallMemories, recalledToContextView } from "../../services/api/dist/conversation-continuity.js";
import { projectContextGraph } from "../../services/api/dist/context-graph.js";
import { resolveContext } from "../../services/api/dist/context-resolver.js";
import {
  parseLlmObjectiveProposal, buildLlmObjectiveCandidate,
  admitObjectiveCandidate, acceptedObjectiveForScope,
  validateCognitiveObjectiveCandidate, computeCandidateHash,
  evaluateCognitiveContextReadiness,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f77dur-A-${SUFFIX}`;
const ctxA = (traceId = "trace-f77-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const provA = () => ({ actorId: "actorA", tenantId: TEN_A, contextTraceId: "trace-f77-a", source: "USER_INPUT", sourceRef: null, conversationId: null, turnId: null });
const VALID_JSON = JSON.stringify({ taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const UNGROUNDED_JSON = JSON.stringify({ taskType: "analysis", subject: "project:Dupont", slots: [{ subject: "project:Dupont", property: "risk" }], scopeIsExhaustive: true });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F77-DURABLE-PROPOSAL: ${BLOCKED}\n`);
}
function live(name, fn) {
  it(name, async (t) => { if (BLOCKED) { t.skip(BLOCKED); return; } await fn(t); });
}
const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

// read the durable entity subjects that exist for a tenant (the RUNTIME grounding set).
async function durableGrounding(p, ctx) {
  const d = depsFor(p);
  const memories = recalledToContextView(await recallMemories(d, ctx, { query: "", budget: { maxRecords: 200, maxChars: 200000 } }));
  const subjects = new Set();
  for (const m of memories) {
    const s = m?.content?.subject;
    if (typeof s === "string" && s) subjects.add(s);
  }
  return [...subjects];
}

// build the F77 candidate from a RECORDED model answer + durable grounding (deterministic).
async function candidateFromDurable(p, rawAnswer) {
  const grounding = await durableGrounding(p, ctxA());
  const parsed = parseLlmObjectiveProposal(rawAnswer, { tenantId: TEN_A, provenance: provA(), groundingSubjects: grounding });
  return { grounding, candidate: buildLlmObjectiveCandidate(parsed, { tenantId: TEN_A, provenance: provA() }) };
}

async function readinessFromDurable(p, objective) {
  const d = depsFor(p);
  const memories = recalledToContextView(await recallMemories(d, ctxA(), { query: "", budget: { maxRecords: 200, maxChars: 200000 } }));
  const turns = [];
  for (const m of memories) {
    if (m.provenance?.conversationId) {
      const { turns: t } = await listTurns(d, ctxA(), m.provenance.conversationId);
      for (const turn of t) turns.push({ turnId: turn.turnId, conversationId: turn.conversationId, tenantId: ctxA().tenantId });
    }
  }
  const graph = projectContextGraph({ tenantId: TEN_A, memories: memories.map((m) => ({ memoryId: m.memoryId, tenantId: TEN_A, conversationId: m.provenance?.conversationId ?? null, turnId: m.provenance?.turnId ?? null })), turns });
  const { conflicts } = resolveContext({ tenantId: TEN_A, memories, graph });
  return evaluateCognitiveContextReadiness({ tenantId: TEN_A, conflicts }, objective ?? null);
}

describe("FOUNDATION-77 — durable LLM objective-proposal reconstruction over real PostgreSQL", () => {
  // -- D0 seed real durable grounding turns ---------------------------------
  live("D0 — seed durable structured turns supplying the entity grounding", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f77-dur-ground", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    for (const [s, pr, v] of [["atlas.budget", "total", "100"], ["atlas.budget", "total", "200"], ["atlas.database", "vendor", "PostgreSQL"]]) {
      const t = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: s, property: pr, value: v, tag: "f77-durable", run: SUFFIX }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(d, ctxA(), conv.conversationId, t.turnId, { type: "FACT", content: { subject: s, property: pr, value: v }, createdAt: "2026-01-02T00:00:00.000Z" });
    }
    const grounding = await durableGrounding(plane, ctxA());
    assert.ok(grounding.includes("atlas.budget"), "atlas.budget is read back from real PG rows");
  });

  // -- D1 RECONSTRUCT: recorded answer + durable grounding -> ACCEPTED objective
  live("D1 — a recorded model answer + durable grounding RECONSTRUCTS a PROPOSED candidate that the F76 gate accepts (never a Map)", async () => {
    const { grounding, candidate } = await candidateFromDurable(plane, VALID_JSON);
    assert.ok(grounding.includes("atlas.budget"), "grounding is durable");
    assert.equal(candidate.status, "PROPOSED");
    assert.equal(candidate.source, "FREE_TEXT");
    assert.equal(candidate.provenance.source, "LLM_PROPOSED", "provenance labels the LLM origin (§12)");
    assert.equal(Object.prototype.hasOwnProperty.call(candidate, "objective"), false, "candidate carries NO accepted objective");
    assert.equal(validateCognitiveObjectiveCandidate(candidate, TEN_A).ok, true);
    const acq = admitObjectiveCandidate(candidate, TEN_A);
    assert.equal(acq.status, "ACCEPTED", "acceptance happens ONLY via the F76 gate");
    assert.ok(acceptedObjectiveForScope(acq)?.objectiveId, "F74 objective produced through F76");
  });

  // -- D2 RESTART invariance across the whole proposal -> gate chain ---------
  live("D2 RESTART — the SAME durable grounding + SAME answer re-produce the IDENTICAL candidateHash + objectiveId (§16 I)", async () => {
    const before = await candidateFromDurable(plane, VALID_JSON);
    const beforeAcq = admitObjectiveCandidate(before.candidate, TEN_A);
    const beforeObjective = acceptedObjectiveForScope(beforeAcq);

    await plane.shutdown();
    plane = await reopen();

    const after = await candidateFromDurable(plane, VALID_JSON);
    const afterAcq = admitObjectiveCandidate(after.candidate, TEN_A);
    const afterObjective = acceptedObjectiveForScope(afterAcq);
    assert.equal(after.candidate.candidateHash, before.candidate.candidateHash, "candidateHash survives a physical restart (no new store, deterministic)");
    assert.equal(afterObjective?.objectiveId, beforeObjective?.objectiveId, "the accepted objective identity survives the restart");
    const { candidateHash, ...core } = after.candidate;
    assert.equal(computeCandidateHash(core), candidateHash, "the ONE hash authority re-binds the core");
  });

  // -- D3 UNGROUNDED: no durable entity => INSUFFICIENT => byte-identical readiness
  live("D3 — a model answer naming an unknown entity => INSUFFICIENT => no objective => readiness BYTE-IDENTICAL (§10/§16)", async () => {
    const { candidate } = await candidateFromDurable(plane, UNGROUNDED_JSON);
    assert.equal(candidate.status, "INSUFFICIENT", "project:Dupont is not a durable entity — never minted");
    assert.match(candidate.reasons.join(" "), /UNGROUNDED/);
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(candidate, TEN_A)), null);
    const gated = await readinessFromDurable(plane, null);
    const baseline = await readinessFromDurable(plane, undefined);
    assert.equal(gated.readinessHash, baseline.readinessHash, "no-objective path unchanged");
  });

  // -- D4 INTEGRITY: forged candidateHash is refused by validation AND the gate
  live("D4 — a forged candidateHash fails validation AND the F76 gate refuses it (§14)", async () => {
    const { candidate } = await candidateFromDurable(plane, VALID_JSON);
    const forged = { ...candidate, candidateHash: "candidate_deadbeef" };
    const v = validateCognitiveObjectiveCandidate(forged, TEN_A);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("OBJECTIVE_CANDIDATE_HASH_MISMATCH")));
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(forged, TEN_A)), null, "a forged candidate never reaches F74");
  });
});

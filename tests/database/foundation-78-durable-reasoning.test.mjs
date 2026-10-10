// tests/database/foundation-78-durable-reasoning.test.mjs
// FOUNDATION-78 — DURABLE REASONING-REQUEST RESTART PROOF (real PostgreSQL / Neon).
//
// F78 persists NOTHING (NEW_TABLES/STORES/MIGRATIONS/HASH_AUTHORITIES = 0). A
// ReasoningRequest is a PURE, deterministic projection of an ACCEPTED CognitiveObjective.
// The durability that IS pertinent to F78 is the durability of its INPUT: the accepted
// objective re-derived from the pre-existing F76/F75/F74 machinery over REAL durable PG
// rows (durable conversation turns supplying the entity grounding). This suite proves:
//   * RECONSTRUCT — durable grounding + a recorded model answer => candidate => admit
//     (F76) => accepted objective => F78 ReasoningRequest, all from real PG reads;
//   * RESTART — after a physical shutdown + reopen, the SAME durable data re-produces the
//     IDENTICAL objectiveId + requestHash + requestId (deterministic, time-independent,
//     no new store);
//   * INTEGRITY — a forged objectiveId is refused fail-closed by the F78 boundary;
//   * TENANT — a foreign expected tenant can never derive the request.
//
// HONESTY GATE: probe DATABASE_URL; with no reachable AUTHORIZED server, record BLOCKED and
// SKIP every check — never pg-mem, never a simulated restart, never a Map as durable, never
// a BLOCKED reported as PASS. A skipped live test NEVER counts as a proof.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import { createConversation, appendTurn, createMemoryFromTurn, recallMemories, recalledToContextView } from "../../services/api/dist/conversation-continuity.js";
import {
  parseLlmObjectiveProposal, buildLlmObjectiveCandidate,
  admitObjectiveCandidate, acceptedObjectiveForScope,
  toReasoningRequest,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f78dur-A-${SUFFIX}`;
const TEN_B = `f78dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f78-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const provA = () => ({ actorId: "actorA", tenantId: TEN_A, contextTraceId: "trace-f78-a", source: "LLM_PROPOSED", sourceRef: null, conversationId: null, turnId: null });
const VALID_JSON = JSON.stringify({ taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F78-DURABLE-REASONING: ${BLOCKED}\n`);
}
function live(name, fn) {
  it(name, async (t) => { if (BLOCKED) { t.skip(BLOCKED); return; } await fn(t); });
}
const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

async function durableGrounding(p) {
  const d = depsFor(p);
  const memories = recalledToContextView(await recallMemories(d, ctxA(), { query: "", budget: { maxRecords: 200, maxChars: 200000 } }));
  const subjects = new Set();
  for (const m of memories) {
    const s = m?.content?.subject;
    if (typeof s === "string" && s) subjects.add(s);
  }
  return [...subjects];
}

// reconstruct the ACCEPTED F74 objective from durable grounding + a recorded answer,
// then derive the F78 ReasoningRequest. Everything re-derives from real PG rows.
async function requestFromDurable(p, rawAnswer, expectedTenant = TEN_A) {
  const grounding = await durableGrounding(p);
  const parsed = parseLlmObjectiveProposal(rawAnswer, { tenantId: TEN_A, provenance: provA(), groundingSubjects: grounding });
  const candidate = buildLlmObjectiveCandidate(parsed, { tenantId: TEN_A, provenance: provA() });
  const objective = acceptedObjectiveForScope(admitObjectiveCandidate(candidate, TEN_A));
  const { request, errors } = toReasoningRequest(objective, { tenantId: expectedTenant, readiness: "READY", provenance: candidate.provenance });
  return { grounding, objective, request, errors };
}

describe("FOUNDATION-78 — durable reasoning-request reconstruction over real PostgreSQL", () => {
  // -- E0 seed durable grounding --------------------------------------------
  live("E0 — seed durable structured turns supplying the entity grounding", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f78-dur-ground", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    for (const [s, pr, v] of [["atlas.budget", "total", "100"], ["atlas.budget", "total", "200"]]) {
      const t = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: s, property: pr, value: v, tag: "f78-durable", run: SUFFIX }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(d, ctxA(), conv.conversationId, t.turnId, { type: "FACT", content: { subject: s, property: pr, value: v }, createdAt: "2026-01-02T00:00:00.000Z" });
    }
    const grounding = await durableGrounding(plane);
    assert.ok(grounding.includes("atlas.budget"), "atlas.budget is read back from real PG rows");
  });

  // -- E1 RECONSTRUCT: durable accepted objective -> F78 ReasoningRequest ------
  live("E1 — a durable accepted objective projects into a well-formed ReasoningRequest (never a Map)", async () => {
    const { objective, request, errors } = await requestFromDurable(plane, VALID_JSON);
    assert.ok(objective?.objectiveId, "the F76 gate produced a durable accepted objective");
    assert.deepEqual(errors, [], "a valid accepted objective builds without error");
    assert.equal(request.tenantId, TEN_A);
    assert.equal(request.objectiveId, objective.objectiveId, "the request is bound to the durable objective identity");
    assert.equal(request.readiness, "READY", "the carried readiness is verbatim");
  });

  // -- E2 RESTART invariance across the durable objective -> request chain -----
  live("E2 RESTART — the SAME durable data re-produce the IDENTICAL objectiveId + requestHash + requestId (§20)", async () => {
    const before = await requestFromDurable(plane, VALID_JSON);
    await plane.shutdown();
    plane = await reopen();
    const after = await requestFromDurable(plane, VALID_JSON);
    assert.equal(after.objective?.objectiveId, before.objective?.objectiveId, "the accepted objective identity survives a physical restart");
    assert.equal(after.request.requestHash, before.request.requestHash, "the reasoning-request hash survives the restart (deterministic, no new store)");
    assert.equal(after.request.requestId, before.request.requestId, "the content-bound request id is time-independent");
  });

  // -- E3 INTEGRITY: a forged objectiveId is refused fail-closed ---------------
  live("E3 — a forged objectiveId is refused by the F78 boundary (§5/§8)", async () => {
    const { objective } = await requestFromDurable(plane, VALID_JSON);
    const forged = { ...objective, objectiveId: "objective_deadbeef" };
    const { request, errors } = toReasoningRequest(forged, { tenantId: TEN_A });
    assert.equal(request, null, "a tampered objective is never re-trusted");
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_ID_MISMATCH")));
  });

  // -- E4 TENANT: a foreign expected tenant cannot derive the request ----------
  live("E4 — a foreign expected tenant can never derive a reasoning request (§6)", async () => {
    const { request, errors } = await requestFromDurable(plane, VALID_JSON, TEN_B);
    assert.equal(request, null);
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_TENANT_MISMATCH")));
  });
});

// tests/database/foundation-79-durable-reasoning-input.test.mjs
// FOUNDATION-79 — DURABLE REASONING-INPUT RESTART PROOF (real PostgreSQL / Neon).
//
// F79 persists NOTHING (NEW_TABLES/STORES/MIGRATIONS/HASH_AUTHORITIES = 0). A
// ReasoningInput is a PURE, deterministic assembly over an accepted F78 ReasoningRequest,
// an F56 CognitiveContext, and the F73 readiness. The durability pertinent to F79 is the
// durability of its INPUTS: an accepted objective + a context whose evidence is re-derived
// from REAL durable PG rows (durable conversation turns / memories). This suite proves:
//   * RECONSTRUCT — durable grounding => accepted objective => F78 request => a durable-
//     derived F56 context (READY) => F79 ReasoningInput, all from real PG reads;
//   * RESTART — after a physical shutdown + reopen, the SAME durable data re-produce the
//     IDENTICAL objectiveId + contextHash + reasoningInputHash + inputId (deterministic,
//     time-independent, no new store);
//   * INTEGRITY — a tampered objective is refused fail-closed by the F79 gate;
//   * TENANT — a foreign expected tenant can never derive the input.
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
  buildCognitiveContext, buildResolutionFromCandidates, deriveCandidateId,
  evaluateCognitiveContextReadiness,
  buildReasoningInput,
} from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f79dur-A-${SUFFIX}`;
const TEN_B = `f79dur-B-${SUFFIX}`;
const ctxA = (traceId = "trace-f79-a") => ({ tenantId: TEN_A, traceId, actorId: "actorA" });
const provA = () => ({ actorId: "actorA", tenantId: TEN_A, contextTraceId: "trace-f79-a", source: "LLM_PROPOSED", sourceRef: null, conversationId: null, turnId: null });
const VALID_JSON = JSON.stringify({ taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `durable=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f79-dur", tenantId,
    principal: { actorId: "actorA", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f79-dur" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "actorA" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "request.text" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "no runtime" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null, ...overrides,
  };
}

// -- honest probe -------------------------------------------------------------
let plane = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  plane = await postgres.connectDataPlane({ env: process.env });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F79-DURABLE-REASONING-INPUT: ${BLOCKED}\n`);
}
function live(name, fn) {
  it(name, async (t) => { if (BLOCKED) { t.skip(BLOCKED); return; } await fn(t); });
}
const depsFor = (p) => ({ store: p.store, runs: new RunRegistry(p.store) });
const reopen = async () => postgres.connectDataPlane({ env: process.env });

// read the durable memory view once; derive the grounding subjects + a deterministic
// F56 context whose candidates come straight from real PG rows (sorted by candidateId
// so the contextHash reconstructs byte-identically across a restart).
async function durableEvidence(p) {
  const d = depsFor(p);
  const view = recalledToContextView(await recallMemories(d, ctxA(), { query: "", budget: { maxRecords: 200, maxChars: 200000 } }));
  const subjects = new Set();
  const list = [];
  for (const m of view) {
    const s = m?.content?.subject;
    const pr = m?.content?.property;
    const v = m?.content?.value;
    if (typeof s !== "string" || !s) continue;
    subjects.add(s);
    list.push(cand("MEMORY", `${s}.${pr ?? ""}=${v ?? ""}`, TEN_A));
  }
  list.sort((a, b) => (a.candidateId < b.candidateId ? -1 : a.candidateId > b.candidateId ? 1 : 0));
  const resolution = buildResolutionFromCandidates(TEN_A, list);
  const built = buildCognitiveContext(baseDraft(TEN_A, { resolution, provenance: [...baseDraft(TEN_A).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return { grounding: [...subjects], cognitiveContext: built.context };
}

// the full durable pipeline: real PG rows => accepted objective => F78 request =>
// durable-derived READY context => F73 readiness => F79 ReasoningInput.
async function pipeline(p, rawAnswer, expectedTenant = TEN_A) {
  const { grounding, cognitiveContext } = await durableEvidence(p);
  const parsed = parseLlmObjectiveProposal(rawAnswer, { tenantId: TEN_A, provenance: provA(), groundingSubjects: grounding });
  const candidate = buildLlmObjectiveCandidate(parsed, { tenantId: TEN_A, provenance: provA() });
  const objective = acceptedObjectiveForScope(admitObjectiveCandidate(candidate, TEN_A));
  const { request } = toReasoningRequest(objective, { tenantId: TEN_A, readiness: "READY", provenance: candidate.provenance });
  const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
  const inputRes = buildReasoningInput({ reasoningRequest: request, cognitiveContext, readiness, objective, tenantId: expectedTenant });
  return { grounding, objective, request, cognitiveContext, readiness, inputRes };
}

describe("FOUNDATION-79 — durable reasoning-input reconstruction over real PostgreSQL", () => {
  // -- E0 seed durable grounding + memory evidence ---------------------------
  live("E0 — seed durable structured turns supplying the entity grounding + evidence", async () => {
    const d = depsFor(plane);
    const conv = (await createConversation(d, ctxA(), { key: "f79-dur-ground", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    for (const [s, pr, v] of [["atlas.budget", "total", "100"], ["atlas.database", "engine", "postgres"]]) {
      const t = (await appendTurn(d, ctxA(), conv.conversationId, { role: "USER", content: { subject: s, property: pr, value: v, tag: "f79-durable", run: SUFFIX }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(d, ctxA(), conv.conversationId, t.turnId, { type: "FACT", content: { subject: s, property: pr, value: v }, createdAt: "2026-01-02T00:00:00.000Z" });
    }
    const { grounding } = await durableEvidence(plane);
    assert.ok(grounding.includes("atlas.budget"), "atlas.budget is read back from real PG rows");
  });

  // -- E1 RECONSTRUCT: durable data -> F79 admitted ReasoningInput -----------
  live("E1 — durable rows re-assemble into a well-formed ADMITTED ReasoningInput (never a Map)", async () => {
    const { objective, cognitiveContext, readiness, inputRes } = await pipeline(plane, VALID_JSON);
    assert.ok(objective?.objectiveId, "the F76 gate produced a durable accepted objective");
    assert.equal(readiness.state, "READY", "durable evidence with no conflict is READY");
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    assert.equal(inputRes.input.tenantId, TEN_A);
    assert.deepEqual(Object.keys(inputRes.input).sort(), ["cognitiveContext", "inputId", "reasoningInputHash", "reasoningRequest", "readiness", "tenantId"].sort(), "only the minimal ReasoningInput fields — no authority field");
    assert.equal(inputRes.input.reasoningRequest.objectiveId, objective.objectiveId, "bound to the durable objective identity");
    assert.equal(inputRes.input.cognitiveContext.contextHash, cognitiveContext.contextHash, "the durable context is reused verbatim");
  });

  // -- E2 RESTART invariance across the full durable chain -------------------
  live("E2 RESTART — the SAME durable data re-produce the IDENTICAL reasoningInputHash + inputId (§12/§19)", async () => {
    const before = await pipeline(plane, VALID_JSON);
    await plane.shutdown();
    plane = await reopen();
    const after = await pipeline(plane, VALID_JSON);
    assert.equal(after.objective?.objectiveId, before.objective?.objectiveId, "the accepted objective identity survives a physical restart");
    assert.equal(after.cognitiveContext.contextHash, before.cognitiveContext.contextHash, "the durable-derived context hash is time-independent");
    assert.equal(after.inputRes.input.reasoningInputHash, before.inputRes.input.reasoningInputHash, "the reasoning-input hash survives the restart (deterministic, no new store)");
    assert.equal(after.inputRes.input.inputId, before.inputRes.input.inputId, "the content-bound input id is deterministic");
  });

  // -- E3 INTEGRITY: a tampered objective is refused fail-closed -------------
  live("E3 — a forged objective is refused by the F79 gate (§7/§16)", async () => {
    const { objective, request, cognitiveContext, readiness } = await pipeline(plane, VALID_JSON);
    const forged = { ...objective, taskType: "silently_changed" };
    const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext, readiness, objective: forged, tenantId: TEN_A });
    assert.equal(res.status, "REJECTED", "a tampered objective is never re-trusted");
    assert.equal(res.input, null);
    assert.ok(res.errors.some((e) => e.startsWith("OBJECTIVE_ID_MISMATCH") || e.startsWith("REQUEST_FIELDS_MISMATCH") || e.startsWith("OBJECTIVE_HASH_MISMATCH")), JSON.stringify(res.errors));
  });

  // -- E4 TENANT: a foreign expected tenant cannot derive the input -----------
  live("E4 — a foreign expected tenant can never derive a reasoning input (§10)", async () => {
    const res = (await pipeline(plane, VALID_JSON, TEN_B)).inputRes;
    assert.equal(res.status, "REJECTED");
    assert.equal(res.input, null);
    assert.ok(res.errors.some((e) => e.startsWith("REQUEST_TENANT_MISMATCH") || e.startsWith("CONTEXT_TENANT_MISMATCH")), JSON.stringify(res.errors));
  });
});

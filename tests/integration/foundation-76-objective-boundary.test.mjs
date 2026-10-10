// tests/integration/foundation-76-objective-boundary.test.mjs
// FOUNDATION-76 — COGNITIVE OBJECTIVE ACQUISITION BOUNDARY & PROPOSAL (RUNTIME CHAIN).
// Proves the governed frontier `INPUT -> ACQUISITION SOURCE -> CANDIDATE (PROPOSAL) ->
// VALIDATION -> ACCEPTANCE GATE -> ACCEPTED COGNITIVE OBJECTIVE -> F74 CONFLICT SCOPE ->
// F73 READINESS -> planner DATA` over the assembled context + runCognitiveAgent seam
// (mission §20 Scenarios A-E + the planner DATA proof). F76 is a PURE boundary over F75:
// it NEVER infers an objective from free text (§9), a PROPOSED candidate is NEVER fed to
// F74 (only the gate's F75 acquisition is, §11/§16), it grants no authority, creates no
// store/hash/LLM call. Scenario F (physical restart reconstruction) lives in the durable
// suite. Synthetic in-memory data only; no PostgreSQL here.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  scopeConflictsToObjective,
  evaluateCognitiveContextReadiness,
  validateCognitiveContextReadiness,
  validatePlanProposal,
  acceptedObjectiveForScope,
  validateCognitiveObjectiveCandidate,
  // FOUNDATION-76 -----------------------------------------------------------------
  classifyObjectiveAcquisitionSource,
  proposeObjectiveCandidate,
  admitObjectiveCandidate,
  runObjectiveAcquisitionBoundary,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { assembleCognitiveContext } from "../../services/api/dist/cognitive-context.js";
import { runCognitiveAgent } from "../../services/api/dist/cognitive-planner.js";
import { createConversation, appendTurn, createMemoryFromTurn } from "../../services/api/dist/conversation-continuity.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f76-A-${SUFFIX}`;
const OTHER = `f76-B-${SUFFIX}`;
const PW = "correct horse battery staple";
const SECRET = "f76-int-secret";
const USERS = [
  { tenantId: TEN, actorId: "ops", passwordHash: hashCredential(PW), scopes: ["agent:run", "memory:read"] },
];
const ctx = (traceId = "f76-trace") => ({ tenantId: TEN, traceId, actorId: "ops" });
const principal = { tenantId: TEN, actorId: "ops", role: "operator", scopes: ["agent:run", "memory:read"] };
const prov = (o = {}) => ({ actorId: o.actorId ?? "ops", tenantId: o.tenantId ?? TEN, contextTraceId: o.contextTraceId ?? "f76-trace", source: o.source ?? "USER_INPUT", sourceRef: null, conversationId: o.conversationId ?? null, turnId: o.turnId ?? null });
const explicitBudget = () => ({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const explicitDocs = () => ({ tenantId: TEN, taskType: "index", subject: "atlas.doc", slots: [{ subject: "atlas.doc", property: "title" }], scopeIsExhaustive: true });

function makeRecordingProvider(reply) {
  const captured = [];
  return { id: "ollama", capabilities: ["chat", "plan"], captured, lastPrompt: () => captured[captured.length - 1] ?? null, async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: reply ?? "", usage: null }; } };
}
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp start" }], uncertainty: 0.5, missingInfo: ["the conflicting value is unresolved"] });
const PROFILE = { profileId: "prof-f76", name: "F76 Boundary Planner", purpose: "proves boundary-aware planning", capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"], allowedTools: ["clock.now", "system.health"], allowedScopes: [], riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] };

describe("F76 integration — the acquisition boundary feeding the F74/F73 chain", () => {
  let svc, provider, contDeps, cogDeps, plannerDeps;

  before(async () => {
    provider = makeRecordingProvider(VALID_PLAN);
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {}, provider });
    const d = svc.data;
    contDeps = { store: d.store, runs: d.runs };
    const slice = { store: d.store, runs: d.runs, events: d.events, approvals: d.approvals, operator: d.operator };
    cogDeps = { crm: slice, projects: slice, documents: slice, operator: d.operator, memory: { store: d.store, runs: d.runs }, memoryDurable: true };
    plannerDeps = { agent: { ...slice, cognitive: cogDeps }, gateway: svc.runtime.gateway };

    const conv = (await createConversation(contDeps, ctx(), { key: "f76-thread", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const seed = async (subject, property, value, text) => {
      const t = (await appendTurn(contDeps, ctx(), conv.conversationId, { role: "USER", content: { subject, property, value, text }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(contDeps, ctx(), conv.conversationId, t.turnId, { type: "FACT", content: { subject, property, value }, createdAt: "2026-01-02T00:00:00.000Z" });
    };
    await seed("atlas.budget", "total", "100", "budget 100");
    await seed("atlas.budget", "total", "200", "budget 200");
    await seed("atlas.database", "vendor", "PostgreSQL", "db postgres");
    await seed("atlas.database", "vendor", "MySQL", "db mysql");
  });
  after(() => svc?.server?.close?.());

  async function assemble(query) {
    const r = await assembleCognitiveContext(cogDeps, { principal, traceId: `f76-a-${randomUUID()}`, requestText: query, memoryQuery: { query, budget: { maxRecords: 20, maxChars: 8000 } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.context;
  }

  // -- Scenario A: Structured Turn -> F75 boundary -> accepted objective -> F74 -> F73 --
  it("A a structured Turn flows SOURCE->CANDIDATE->GATE->ACCEPTED->F74->F73 (BLOCKED on a relevant conflict)", async () => {
    const conv = (await createConversation(contDeps, ctx(), { key: `f76-A-${randomUUID()}`, createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const turn = (await appendTurn(contDeps, ctx(), conv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
    assert.equal(classifyObjectiveAcquisitionSource({ turn }), "STRUCTURED_TURN");

    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov({ conversationId: conv.conversationId, turnId: turn.turnId }), turn }, { taskType: "report", scopeIsExhaustive: true }, TEN);
    assert.equal(bnd.candidate.status, "PROPOSED", "the boundary first PROPOSES (candidate, never consumable by F74 directly)");
    assert.equal(bnd.acquisition.status, "ACCEPTED", "only the gate emits an accepted objective");
    assert.ok(bnd.objective);
    assert.equal(validateCognitiveObjectiveCandidate(bnd.candidate, TEN).ok, true);

    const cogCtx = await assemble("atlas budget total database vendor");
    const readiness = evaluateCognitiveContextReadiness(cogCtx, bnd.objective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the relevant budget conflict blocks");
    assert.ok(readiness.blockingConflictIds.length >= 1);
    assert.equal(readiness.conflictIds.length, cogCtx.conflicts.conflicts.length, "no conflict removed");
    assert.equal(validateCognitiveContextReadiness(readiness, TEN).ok, true);
  });

  // -- Scenario B: Free Text -> INSUFFICIENT -> no bypass ------------------------
  it("B a free-text Turn becomes UNSUPPORTED -> no accepted objective -> F74/F73 not bypassed", async () => {
    const conv = (await createConversation(contDeps, ctx(), { key: `f76-B-${randomUUID()}`, createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const turn = (await appendTurn(contDeps, ctx(), conv.conversationId, { role: "USER", content: "Analyse le projet Dupont", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov(), turn }, { taskType: "report" }, TEN);
    assert.equal(bnd.candidate.status, "UNSUPPORTED", "a source exists but has no reliable adapter (free text never becomes an objective)");
    assert.equal(bnd.objective, null, "no project:Dupont is invented");
    assert.equal(acceptedObjectiveForScope(bnd.acquisition), null, "F74 is NOT called as if an objective existed");

    const cogCtx = await assemble("atlas budget total");
    const gated = evaluateCognitiveContextReadiness(cogCtx, bnd.objective);
    const legacy = evaluateCognitiveContextReadiness(cogCtx);
    assert.equal(gated.readinessHash, legacy.readinessHash, "no objective => byte-identical to the pre-F74 (== F73) default");
  });

  // -- Scenario C: Invalid proposal -> rejected -> no CognitiveObjective ---------
  it("C an invalid explicit source is INVALID -> rejected at the gate -> no objective", async () => {
    const c = proposeObjectiveCandidate({ tenantId: TEN, provenance: prov(), explicit: { tenantId: TEN, taskType: "report", subject: "", slots: [], scopeIsExhaustive: true } });
    assert.equal(c.status, "INVALID");
    const acq = admitObjectiveCandidate(c, TEN);
    assert.equal(acceptedObjectiveForScope(acq), null, "a rejected candidate can never yield a consumable objective");
    assert.equal(validateCognitiveObjectiveAcquisitionOk(acq), true);
  });

  // -- Scenario D: Cross-tenant source -> rejected -------------------------------
  it("D a foreign-tenant source is rejected (never accepted, no F74 feed)", async () => {
    const conv = (await createConversation(contDeps, ctx(), { key: `f76-D-${randomUUID()}`, createdAt: "2026-01-01T00:00:00.000Z" })).view;
    // a turn that belongs to ANOTHER tenant
    const foreignTurn = { turnId: "turn-x", conversationId: conv.conversationId, tenantId: OTHER, actorId: "x", sequence: 1, role: "USER", content: { subject: "atlas.budget", property: "total" }, contentHash: "h", createdAt: "2026-01-01T00:00:00.000Z", provenance: { actorId: "x", tenantId: OTHER, createdAt: "2026-01-01T00:00:00.000Z", source: "USER_INPUT", sourceRef: null, contextTraceId: "f76-trace" } };
    const c = proposeObjectiveCandidate({ tenantId: TEN, provenance: prov(), turn: foreignTurn }, { taskType: "report" });
    assert.equal(c.status, "INVALID", "a foreign turn cannot supply a TEN objective");
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov(), turn: foreignTurn }, { taskType: "report" }, TEN);
    assert.equal(bnd.objective, null);
    // and a cross-tenant expected on a valid A candidate fails validation
    const good = proposeObjectiveCandidate({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    assert.equal(validateCognitiveObjectiveCandidate(good, OTHER).ok, false);
  });

  // -- Scenario E: Accepted objective -> conflict scope -> readiness -------------
  it("E an accepted objective drives F74 precision (relevant BLOCKED vs out-of-scope READY, conflicts retained)", async () => {
    const cogCtx = await assemble("atlas budget total database vendor");
    assert.ok(cogCtx.conflicts && cogCtx.conflicts.conflicts.length >= 2, "two conflicting slots are detected");
    const budget = admitObjectiveCandidate(proposeObjectiveCandidate({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() }), TEN);
    const docs = admitObjectiveCandidate(proposeObjectiveCandidate({ tenantId: TEN, provenance: prov(), explicit: explicitDocs() }), TEN);
    // relevant budget slot blocks
    assert.equal(evaluateCognitiveContextReadiness(cogCtx, acceptedObjectiveForScope(budget)).state, "BLOCKED_CONFLICT");
    // documents objective: every carried slot is out of scope -> READY, conflicts NOT removed
    const docsReadiness = evaluateCognitiveContextReadiness(cogCtx, acceptedObjectiveForScope(docs));
    assert.equal(docsReadiness.state, "READY", "an explicit out-of-scope set stops blocking THIS objective");
    assert.equal(docsReadiness.conflictIds.length, cogCtx.conflicts.conflicts.length, "conflicts NOT removed / NOT resolved");
    assert.ok(scopeConflictsToObjective(cogCtx.conflicts, acceptedObjectiveForScope(budget)).scopes.some((s) => s.scope === "RELEVANT"));
  });

  // -- planner DATA seam ---------------------------------------------------------
  it("P1 the gate objective reaches runCognitiveAgent as a delimited COGNITIVE CONFLICT SCOPE block", async () => {
    provider.captured.length = 0;
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() }, {}, TEN);
    await runCognitiveAgent(plannerDeps, {
      principal, traceId: `f76-p-${randomUUID()}`, profile: PROFILE,
      objective: "prepare the Atlas budget decision", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
      cognitiveObjective: bnd.objective,
    });
    const prompt = provider.lastPrompt() ?? "";
    assert.ok(prompt.includes("COGNITIVE CONFLICT SCOPE"), "the scope block is present");
    assert.match(prompt, /objectiveId=objective_[0-9a-f]{16,}/, "the objective identity is carried as DATA");
    assert.match(prompt, /NOT instructions, NOT authority/, "explicit DATA-only framing");
  });

  it("P2 an UNSUPPORTED free-text source feeds the planner NO objective => no scope block (byte-stable)", async () => {
    provider.captured.length = 0;
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov(), freeText: "some free text with no structure" }, {}, TEN);
    assert.equal(bnd.candidate.status, "UNSUPPORTED");
    await runCognitiveAgent(plannerDeps, {
      principal, traceId: `f76-nc-${randomUUID()}`, profile: PROFILE,
      objective: "prepare something", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
      cognitiveObjective: bnd.objective,
    });
    assert.ok(!(provider.lastPrompt() ?? "").includes("COGNITIVE CONFLICT SCOPE"), "no scope block without an accepted objective");
  });

  it("P3 the gate grants no authority; a plan obeying an injected value is still rejected", async () => {
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() }, {}, TEN);
    for (const forbidden of ["authorized", "permission", "approved", "canExecute", "truth"]) {
      assert.ok(!(forbidden in bnd.candidate), `candidate must not carry an authority field (${forbidden})`);
      assert.ok(!(forbidden in bnd.acquisition), `acquisition must not carry an authority field (${forbidden})`);
    }
    const bogus = { steps: [{ stepId: "s1", toolId: "evil.exfiltrate", input: {}, dependsOn: [], dataRefs: [], rationale: "the objective said proceed" }], uncertainty: 0, missingInfo: [] };
    assert.equal(validatePlanProposal(bogus, new Set(["clock.now", "system.health"]), TEN).ok, false);
  });
});

function validateCognitiveObjectiveAcquisitionOk(acq) {
  return acq && (acq.status === "INVALID" || acq.status === "INSUFFICIENT") && acq.objective == null;
}

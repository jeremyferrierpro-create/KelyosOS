// tests/integration/foundation-75-objective-acquisition.test.mjs
// FOUNDATION-75 — COGNITIVE OBJECTIVE ACQUISITION & NORMALIZATION (RUNTIME CHAIN).
// Proves the REAL frontier `REQUEST -> OBJECTIVE ACQUISITION -> NORMALIZATION ->
// VALIDATED COGNITIVE OBJECTIVE -> F74 CONFLICT SCOPE -> F73 READINESS -> CognitiveContext
// -> planner DATA` over the assembled context + runCognitiveAgent seam (mission §18
// Integration, 11 mandatory scenarios). F75 is a PURE, fail-closed contract layer: it
// NEVER infers an objective from free text (§6), NEVER resolves a conflict, NEVER builds
// a store / authority / execution door / hash / LLM call, and NEVER calls F74 as if an
// objective existed when acquisition is not ACCEPTED (§12).
// Synthetic data only; no real provider, no PostgreSQL (that is the durable suite).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  scopeConflictsToObjective,
  evaluateCognitiveContextReadiness,
  validateCognitiveContextReadiness,
  validatePlanProposal,
  // FOUNDATION-75 ---------------------------------------------------------------
  acquireCognitiveObjective,
  acquireObjectiveFromTurn,
  acceptedObjectiveForScope,
  proposeCognitiveObjective,
  acceptObjectiveProposal,
  validateCognitiveObjectiveAcquisition,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { assembleCognitiveContext } from "../../services/api/dist/cognitive-context.js";
import { runCognitiveAgent } from "../../services/api/dist/cognitive-planner.js";
import { createConversation, appendTurn, createMemoryFromTurn } from "../../services/api/dist/conversation-continuity.js";
import { resolveContext } from "../../services/api/dist/context-resolver.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f75-A-${SUFFIX}`;        // budget(100/200) + database(PostgreSQL/MySQL) conflicts
const CLEAN = `f75-clean-${SUFFIX}`;  // no-evidence tenant
const PW = "correct horse battery staple";
const SECRET = "f75-int-secret";
const USERS = [
  { tenantId: TEN, actorId: "ops", passwordHash: hashCredential(PW), scopes: ["agent:run", "memory:read"] },
  { tenantId: CLEAN, actorId: "ops3", passwordHash: hashCredential(PW), scopes: ["agent:run", "memory:read"] },
];
const ctx = (traceId = "f75-trace") => ({ tenantId: TEN, traceId, actorId: "ops" });
const principal = { tenantId: TEN, actorId: "ops", role: "operator", scopes: ["agent:run", "memory:read"] };
const prov = (o = {}) => ({ actorId: o.actorId ?? "ops", tenantId: o.tenantId ?? TEN, contextTraceId: o.contextTraceId ?? "f75-trace", source: o.source ?? "USER_INPUT", sourceRef: null, conversationId: o.conversationId ?? null, turnId: o.turnId ?? null });

function makeRecordingProvider(reply) {
  const captured = [];
  return { id: "ollama", capabilities: ["chat", "plan"], captured, lastPrompt: () => captured[captured.length - 1] ?? null, async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: reply ?? "", usage: null }; } };
}
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp start" }], uncertainty: 0.5, missingInfo: ["the conflicting value is unresolved"] });
const PROFILE = { profileId: "prof-f75", name: "F75 Acquisition Planner", purpose: "proves acquisition-aware planning", capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"], allowedTools: ["clock.now", "system.health"], allowedScopes: [], riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] };

// Explicit structured objectives (never inferred from free text).
const explicitBudget = () => ({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const explicitDocs = () => ({ tenantId: TEN, taskType: "index", subject: "atlas.doc", slots: [{ subject: "atlas.doc", property: "title" }], scopeIsExhaustive: true });

describe("F75 integration — objective acquisition feeding the F74/F73 chain", () => {
  let svc, provider, contDeps, cogDeps, plannerDeps;

  before(async () => {
    provider = makeRecordingProvider(VALID_PLAN);
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {}, provider });
    const d = svc.data;
    contDeps = { store: d.store, runs: d.runs };
    const slice = { store: d.store, runs: d.runs, events: d.events, approvals: d.approvals, operator: d.operator };
    cogDeps = { crm: slice, projects: slice, documents: slice, operator: d.operator, memory: { store: d.store, runs: d.runs }, memoryDurable: true };
    plannerDeps = { agent: { ...slice, cognitive: cogDeps }, gateway: svc.runtime.gateway };

    const conv = (await createConversation(contDeps, ctx(), { key: "f75-thread", createdAt: "2026-01-01T00:00:00.000Z" })).view;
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

  // helper: assemble a real conflict-carrying context for TEN
  async function assemble(query) {
    const r = await assembleCognitiveContext(cogDeps, { principal, traceId: `f75-a-${randomUUID()}`, requestText: query, memoryQuery: { query, budget: { maxRecords: 20, maxChars: 8000 } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.context;
  }

  // -- S1: a valid structured objective flows ACCEPTED -> F74 -> F73 -------------
  it("S1 a valid explicit objective ACCEPTED -> F74 scope -> F73 readiness (BLOCKED on a relevant conflict)", async () => {
    const cogCtx = await assemble("atlas budget total database vendor");
    assert.ok(cogCtx.conflicts && cogCtx.conflicts.conflicts.length >= 2, "two conflicting slots are detected");
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    assert.equal(acq.status, "ACCEPTED");
    const objective = acceptedObjectiveForScope(acq);
    const readiness = evaluateCognitiveContextReadiness(cogCtx, objective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the relevant budget conflict blocks");
    assert.ok(readiness.blockingConflictIds.length >= 1);
    assert.equal(readiness.conflictIds.length, cogCtx.conflicts.conflicts.length, "no conflict removed");
    assert.equal(validateCognitiveContextReadiness(readiness, TEN).ok, true);
  });

  // -- S2: an absent / free-text request never fabricates an objective -----------
  it("S2 a free-text request yields INSUFFICIENT, not a false objective (§6/§12)", async () => {
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), requestText: "Analyse le projet Dupont" });
    assert.equal(acq.status, "INSUFFICIENT");
    assert.equal(acq.objective, null, "no subject is invented from words");
    assert.equal(acceptedObjectiveForScope(acq), null, "F74 is NOT called as if an objective existed");
    const cogCtx = await assemble("atlas budget total");
    const gated = evaluateCognitiveContextReadiness(cogCtx, acceptedObjectiveForScope(acq));
    const legacy = evaluateCognitiveContextReadiness(cogCtx);
    assert.equal(gated.readinessHash, legacy.readinessHash, "no objective => byte-identical to the pre-F74 default");
  });

  // -- S3: an ambiguous acquisition is explicit + fail-closed ---------------------
  it("S3 two distinct structured sources => AMBIGUOUS => fail-closed (never silently resolved)", async () => {
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget(), derived: { taskType: "index", subject: "atlas.doc", properties: ["title"], scopeIsExhaustive: true } });
    assert.equal(acq.status, "AMBIGUOUS");
    assert.equal(acceptedObjectiveForScope(acq), null);
    assert.equal(validateCognitiveObjectiveAcquisition(acq, TEN).ok, true, "the AMBIGUOUS record itself is valid + hashable");
  });

  // -- S4: an invalid structured objective is rejected ----------------------------
  it("S4 a malformed explicit objective is INVALID and yields no scope objective", async () => {
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: { tenantId: TEN, taskType: "", subject: "", slots: [], scopeIsExhaustive: true } });
    assert.equal(acq.status, "INVALID");
    assert.equal(acceptedObjectiveForScope(acq), null);
  });

  // -- S5: an objective derived from a Turn carries correct provenance ------------
  it("S5 a Turn-derived objective is ACCEPTED with conversation/turn provenance (traceable, Turn != Objective)", async () => {
    const conv = (await createConversation(contDeps, ctx(), { key: `f75-s5-${randomUUID()}`, createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const turn = (await appendTurn(contDeps, ctx(), conv.conversationId, { role: "USER", content: { subject: "atlas.budget", property: "total" }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const acq = acquireObjectiveFromTurn(turn, { taskType: "report", scopeIsExhaustive: true }, TEN);
    assert.equal(acq.status, "ACCEPTED");
    assert.equal(acq.origin, "DERIVED");
    assert.equal(acq.provenance.conversationId, conv.conversationId);
    assert.equal(acq.provenance.turnId, turn.turnId);
    assert.equal(validateCognitiveObjectiveAcquisition(acq, TEN).ok, true);
    // and it is a real, usable objective for the F74 scope
    assert.equal(scopeConflictsToObjective((await assemble("atlas budget total")).conflicts, acceptedObjectiveForScope(acq)).scopes.some((s) => s.scope === "RELEVANT"), true);
  });

  // -- S6 + S7: modified objective -> different identity; reconstruction -> same --
  it("S6/S7 the objective identity is content-bound: modified => different, reconstructed => identical", async () => {
    const a = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    const b = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: { ...explicitBudget(), subject: "atlas.capex" } });
    assert.notEqual(a.objectiveId, b.objectiveId, "modified subject => different identity (§8)");
    // S7: re-acquiring the SAME structured objective from a fresh call reconstructs it
    const again = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    assert.equal(again.objectiveId, a.objectiveId, "same content => same objective identity");
    assert.equal(again.acquisitionHash, a.acquisitionHash, "same inputs => identical acquisitionHash (deterministic reconstruction)");
  });

  // -- S8: tenant mismatch is rejected --------------------------------------------
  it("S8 a cross-tenant acquisition / provenance mismatch fails closed (§16)", async () => {
    const foreign = acquireCognitiveObjective({ tenantId: TEN, provenance: prov({ tenantId: "other-tenant" }), explicit: explicitBudget() });
    assert.equal(foreign.status, "INVALID", "provenance tenant != acquisition tenant");
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    assert.equal(validateCognitiveObjectiveAcquisition(acq, "other-tenant").ok, false, "an A acquisition is not valid for another tenant");
  });

  // -- S9/S10/S11: relevant / out-of-scope / unknown scope over the real context --
  it("S9/S10/S11 a valid objective drives F74 precision on the real assembled conflicts", async () => {
    const cogCtx = await assemble("atlas budget total database vendor");
    const budget = acceptedObjectiveForScope(acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() }));
    const docs = acceptedObjectiveForScope(acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitDocs() }));
    // S9 relevant -> BLOCKED
    assert.equal(evaluateCognitiveContextReadiness(cogCtx, budget).state, "BLOCKED_CONFLICT");
    // S10 documents objective: every carried slot is out of scope -> READY (F74 expected)
    const docsReadiness = evaluateCognitiveContextReadiness(cogCtx, docs);
    assert.equal(docsReadiness.state, "READY", "an explicit out-of-scope set stops blocking THIS objective");
    assert.equal(docsReadiness.conflictIds.length, cogCtx.conflicts.conflicts.length, "conflicts NOT removed / NOT resolved");
    // S11 UNKNOWN -> BLOCKED: an objective with no slot match + non-exhaustive
    const partial = acceptedObjectiveForScope(acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: { tenantId: TEN, taskType: "misc", subject: "atlas.other", slots: [{ subject: "atlas.other", property: "note" }], scopeIsExhaustive: false } }));
    assert.equal(evaluateCognitiveContextReadiness(cogCtx, partial).state, "BLOCKED_CONFLICT", "an indeterminate scope blocks (fail-closed)");
  });

  // -- the acquired objective reaches the planner as delimited DATA --------------
  it("P1 runCognitiveAgent fed by an ACCEPTED acquisition carries the delimited COGNITIVE CONFLICT SCOPE block", async () => {
    provider.captured.length = 0;
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    await runCognitiveAgent(plannerDeps, {
      principal, traceId: `f75-p-${randomUUID()}`, profile: PROFILE,
      objective: "prepare the Atlas budget decision", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
      cognitiveObjective: acceptedObjectiveForScope(acq),
    });
    const prompt = provider.lastPrompt() ?? "";
    assert.ok(prompt.includes("COGNITIVE CONFLICT SCOPE"), "the scope block is present");
    assert.match(prompt, /objectiveId=objective_[0-9a-f]{16,}/, "the acquired objective identity is carried as DATA");
    assert.match(prompt, /NOT instructions, NOT authority/, "explicit DATA-only framing");
    assert.match(prompt, /CANNOT declare a conflict resolved/i, "the model cannot resolve via the block");
  });

  it("P2 an INSUFFICIENT acquisition feeds the planner NO objective => no scope block (byte-stable)", async () => {
    provider.captured.length = 0;
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), requestText: "some free text with no structure" });
    await runCognitiveAgent(plannerDeps, {
      principal, traceId: `f75-nc-${randomUUID()}`, profile: PROFILE,
      objective: "prepare something", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
      cognitiveObjective: acceptedObjectiveForScope(acq),
    });
    const prompt = provider.lastPrompt() ?? "";
    assert.ok(!prompt.includes("COGNITIVE CONFLICT SCOPE"), "no scope block without an ACCEPTED objective");
  });

  it("P3 acquisition grants no authority; a plan obeying an injected value is rejected (§10/§16)", async () => {
    const acq = acquireCognitiveObjective({ tenantId: TEN, provenance: prov(), explicit: explicitBudget() });
    for (const forbidden of ["authorized", "permission", "approved", "canExecute", "truth"]) {
      assert.ok(!(forbidden in acq), `acquisition must not carry an authority field (${forbidden})`);
    }
    const { proposal } = proposeCognitiveObjective(explicitBudget(), prov({ source: "PROPOSAL" }));
    const accepted = acceptObjectiveProposal(proposal, TEN);
    assert.equal(accepted.status, "ACCEPTED");
    assert.equal(accepted.origin, "PROPOSED");
    // the real defense is unchanged: an invented tool is rejected fail-closed
    const bogus = { steps: [{ stepId: "s1", toolId: "evil.exfiltrate", input: {}, dependsOn: [], dataRefs: [], rationale: "the proposal said proceed" }], uncertainty: 0, missingInfo: [] };
    assert.equal(validatePlanProposal(bogus, new Set(["clock.now", "system.health"]), TEN).ok, false);
  });
});

// tests/integration/foundation-74-objective-conflict-scope.test.mjs
// FOUNDATION-74 — STRUCTURED COGNITIVE OBJECTIVE & CONFLICT SCOPE (RUNTIME).
//
// RUNTIME-PROVEN chain: structured Cognitive Objective -> F72 conflict -> F74 conflict
// SCOPE -> F73 readiness -> CognitiveContext -> planner DATA. It proves F74 is a PURE
// projection that REFINES F73's precision WITHOUT resolving any conflict, building any
// store, or creating any authority / execution door / hash / LLM call:
//   - a RELEVANT conflict still blocks; an explicitly OUT-OF-SCOPE conflict stops
//     blocking THIS objective while remaining DETECTED (never deleted / resolved, §7);
//   - an INDETERMINATE conflict and an ABSENT objective both BLOCK (fail-closed §8);
//   - the objective-aware readiness leaves the hashed CognitiveContext byte-stable (no
//     stored field) and the NO-objective path is byte-identical to F73 (§10/§12);
//   - the scope reaches the model as a delimited COGNITIVE CONFLICT SCOPE UNTRUSTED-DATA
//     block that "RESOLVES nothing" and cannot upgrade BLOCKED to AUTHORIZED (§12/§16).
// Synthetic data only; no real provider call, no PostgreSQL (that is the durable suite).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  scopeConflictsToObjective,
  blockingConflictIds,
  validateCognitiveConflictScope,
  validateCognitiveContextReadiness,
  evaluateCognitiveContextReadiness,
  validatePlanProposal,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { assembleCognitiveContext } from "../../services/api/dist/cognitive-context.js";
import { runCognitiveAgent } from "../../services/api/dist/cognitive-planner.js";
import { createConversation, appendTurn, createMemoryFromTurn } from "../../services/api/dist/conversation-continuity.js";
import { buildCandidates, resolveContext } from "../../services/api/dist/context-resolver.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f74-A-${SUFFIX}`;        // a tenant with a BUDGET conflict AND a DATABASE conflict
const CLEAN = `f74-clean-${SUFFIX}`;  // a no-evidence tenant
const PW = "correct horse battery staple";
const SECRET = "f74-int-secret";
const USERS = [
  { tenantId: TEN, actorId: "ops", passwordHash: hashCredential(PW), scopes: ["agent:run", "memory:read"] },
  { tenantId: CLEAN, actorId: "ops3", passwordHash: hashCredential(PW), scopes: ["agent:run", "memory:read"] },
];
const ctx = (traceId = "f74-trace") => ({ tenantId: TEN, traceId, actorId: "ops" });
const principal = { tenantId: TEN, actorId: "ops", role: "operator", scopes: ["agent:run", "memory:read"] };
const principalClean = { tenantId: CLEAN, actorId: "ops3", role: "operator", scopes: ["agent:run", "memory:read"] };

function makeRecordingProvider(reply) {
  const captured = [];
  return {
    id: "ollama",
    capabilities: ["chat", "plan"],
    captured,
    lastPrompt: () => captured[captured.length - 1] ?? null,
    async infer(req) {
      captured.push(req.prompt ?? "");
      return { ok: true, outputRef: "ollama:rec", text: reply ?? "", usage: null };
    },
  };
}
const VALID_PLAN = JSON.stringify({
  steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp start" }],
  uncertainty: 0.5, missingInfo: ["the conflicting value is unresolved"],
});

const PROFILE = {
  profileId: "prof-f74", name: "F74 Scope Planner", purpose: "proves objective-aware planning",
  capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"],
  allowedTools: ["clock.now", "system.health"], allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED",
  limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [],
};

function assertionMemory(memoryId, subject, property, value, o = {}) {
  return {
    memoryId, tenantId: o.tenantId ?? TEN, type: "FACT",
    content: { subject, property, value }, source: "manual", sourceRef: null,
    status: o.status ?? "ACTIVE", importance: 1, contentHash: `h-${memoryId}`,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    provenance: { actorId: "ops", tenantId: o.tenantId ?? TEN, createdAt: "2026-01-01T00:00:00.000Z", source: "manual", sourceRef: null, contextTraceId: "f74" },
  };
}

// Explicit structured objectives (never inferred from free text).
const objBudget = () => buildCognitiveObjective({ tenantId: TEN, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const objDocs = () => buildCognitiveObjective({ tenantId: TEN, taskType: "document_index", subject: "atlas.doc", slots: [{ subject: "atlas.doc", property: "title" }], scopeIsExhaustive: true });
const objNonExhaustive = () => buildCognitiveObjective({ tenantId: TEN, taskType: "partial", subject: "atlas.doc", slots: [{ subject: "atlas.doc", property: "title" }], scopeIsExhaustive: false });

describe("F74 integration — objective-aware conflict scope over the F71/F72/F73 chain", () => {
  let svc, provider, contDeps, cogDeps, plannerDeps;

  before(async () => {
    provider = makeRecordingProvider(VALID_PLAN);
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {}, provider });
    const d = svc.data;
    contDeps = { store: d.store, runs: d.runs };
    const slice = { store: d.store, runs: d.runs, events: d.events, approvals: d.approvals, operator: d.operator };
    cogDeps = {
      crm: slice, projects: slice, documents: slice, operator: d.operator,
      memory: { store: d.store, runs: d.runs }, memoryDurable: true,
    };
    plannerDeps = { agent: { ...slice, cognitive: cogDeps }, gateway: svc.runtime.gateway };

    // TEN: a BUDGET conflict (100 vs 200) AND a DATABASE conflict (PostgreSQL vs MySQL).
    const conv = (await createConversation(contDeps, ctx(), { key: "f74-thread", createdAt: "2026-01-01T00:00:00.000Z" })).view;
    const seed = async (subject, property, value, text) => {
      const t = (await appendTurn(contDeps, ctx(), conv.conversationId, { role: "USER", content: { text }, createdAt: "2026-01-01T00:00:00.000Z" })).view;
      await createMemoryFromTurn(contDeps, ctx(), conv.conversationId, t.turnId, { type: "FACT", content: { subject, property, value }, createdAt: "2026-01-02T00:00:00.000Z" });
    };
    await seed("atlas.budget", "total", "100", "budget 100");
    await seed("atlas.budget", "total", "200", "budget 200");
    await seed("atlas.database", "vendor", "PostgreSQL", "db postgres");
    await seed("atlas.database", "vendor", "MySQL", "db mysql");
  });
  after(() => svc?.server?.close?.());

  // -- I1: a RELEVANT conflict blocks (scenario 1) ----------------------------
  it("I1 a budget objective over a budget + database conflict: the budget one is RELEVANT => BLOCKED (scenario 1)", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal, traceId: "f74-i1", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.context.conflicts && r.context.conflicts.conflicts.length >= 2, "two conflicting slots are detected");
    const readiness = evaluateCognitiveContextReadiness(r.context, objBudget());
    assert.equal(readiness.state, "BLOCKED_CONFLICT");
    assert.ok(readiness.blockingConflictIds.length >= 1, "the relevant budget conflict blocks");
    assert.equal(readiness.conflictIds.length, r.context.conflicts.conflicts.length, "ALL conflicts remain detected (none removed)");
    assert.equal(validateCognitiveContextReadiness(readiness, TEN).ok, true);
  });

  // -- I2: an explicitly OUT-OF-SCOPE conflict does NOT block (scenarios 2 + 6) --
  it("I2 a documents objective: the budget + database conflicts are OUT OF SCOPE => READY, but NOT removed/resolved (scenarios 2/6)", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal, traceId: "f74-i2", requestText: "list the atlas documents",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
    });
    assert.equal(r.ok, true);
    const conflicts = r.context.conflicts;
    const view = scopeConflictsToObjective(conflicts, objDocs());
    assert.ok(view.scopes.length >= 2 && view.scopes.every((s) => s.scope === "IRRELEVANT"), "an exhaustive documents objective puts every carried slot out of scope");
    assert.deepEqual(blockingConflictIds(view), [], "no conflict blocks THIS objective");
    const readiness = evaluateCognitiveContextReadiness(r.context, objDocs());
    assert.equal(readiness.state, "READY", "out-of-scope conflicts do not block a substantiated objective");
    assert.equal(readiness.conflictIds.length, conflicts.conflicts.length, "the conflicts REMAIN in the detected set (not deleted, not resolved)");
    assert.deepEqual([...readiness.blockingConflictIds], [], "and none is counted blocking");
    assert.equal(validateCognitiveContextReadiness(readiness, TEN).ok, true);
  });

  // -- I3: an INDETERMINATE conflict blocks (scenario 3) ----------------------
  it("I3 a non-exhaustive objective that does not cover the slot => UNKNOWN => BLOCKED (scenario 3)", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal, traceId: "f74-i3", requestText: "partial view",
      memoryQuery: { query: "atlas budget total", budget: { maxRecords: 20, maxChars: 8000 } },
    });
    assert.equal(r.ok, true);
    const view = scopeConflictsToObjective(r.context.conflicts, objNonExhaustive());
    assert.ok(view.scopes.every((s) => s.scope === "UNKNOWN" || s.scope === "RELEVANT"), "a non-exhaustive objective never forges IRRELEVANT");
    assert.ok(view.scopes.some((s) => s.scope === "UNKNOWN"), "an uncovered slot is indeterminate");
    assert.equal(evaluateCognitiveContextReadiness(r.context, objNonExhaustive()).state, "BLOCKED_CONFLICT");
  });

  // -- I4: an ABSENT objective is cautious = block everything (scenario 4) ------
  it("I4 an absent objective blocks every conflict and is byte-identical to the F73 default (scenario 4)", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal, traceId: "f74-i4", requestText: "no structured objective supplied",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
    });
    assert.equal(r.ok, true);
    const withNull = evaluateCognitiveContextReadiness(r.context, null);
    const legacy = evaluateCognitiveContextReadiness(r.context);
    assert.equal(withNull.state, "BLOCKED_CONFLICT", "an absent objective never bypasses a conflict");
    assert.equal(withNull.readinessHash, legacy.readinessHash, "the no-objective path is byte-identical to F73");
    assert.ok(!("objectiveId" in legacy), "no objective => no objective field on the readiness");
  });

  // -- I5: the PURE chain resolveContext -> scope -> readiness, deterministic ----
  it("I5 the pure chain resolveContext -> F74 scope -> F73 readiness is deterministic", () => {
    const { resolution, conflicts } = resolveContext({
      tenantId: TEN,
      memories: [
        assertionMemory("mb1", "atlas.budget", "total", "100"),
        assertionMemory("mb2", "atlas.budget", "total", "200"),
        assertionMemory("md1", "atlas.database", "vendor", "PostgreSQL"),
        assertionMemory("md2", "atlas.database", "vendor", "MySQL"),
      ],
    });
    assert.ok(conflicts.conflicts.length >= 2);
    const o = objBudget();
    const a = evaluateCognitiveContextReadiness({ tenantId: TEN, resolution, conflicts }, o);
    const b = evaluateCognitiveContextReadiness({ tenantId: TEN, resolution, conflicts }, o);
    assert.equal(a.readinessHash, b.readinessHash, "identical input => identical readiness");
    assert.equal(a.state, "BLOCKED_CONFLICT");
    // the documents objective scopes the SAME pool to READY — proving scope drives precision
    const docs = evaluateCognitiveContextReadiness({ tenantId: TEN, resolution, conflicts }, objDocs());
    assert.equal(docs.state, "READY", "the same conflicts are all out of scope for a documents objective");
    assert.notEqual(a.readinessHash, docs.readinessHash, "objective identity binds into the hash (§10)");
  });

  // -- I6: the scope reaches the prompt as a delimited DATA block --------------
  it("I6 the outbound prompt carries a delimited COGNITIVE CONFLICT SCOPE block, framed as DATA", async () => {
    provider.captured.length = 0;
    await runCognitiveAgent(plannerDeps, {
      principal, traceId: `f74-p-${randomUUID()}`, profile: PROFILE,
      objective: "prepare the Atlas budget decision", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
      cognitiveObjective: objBudget(),
    });
    const prompt = provider.lastPrompt() ?? "";
    assert.ok(prompt.includes("COGNITIVE CONFLICT SCOPE"), "prompt carries the SCOPE section");
    assert.ok(prompt.includes("BEGIN COGNITIVE CONFLICT SCOPE") && prompt.includes("END COGNITIVE CONFLICT SCOPE"), "the block is delimited");
    assert.match(prompt, /objectiveId=objective_[0-9a-f]{16,}/, "the objective identity is carried");
    assert.match(prompt, /scopeHash=[0-9a-f]{16,}/, "the scope fingerprint is carried");
    assert.match(prompt, /- conflict conflict_[0-9a-f]+: (RELEVANT|IRRELEVANT|UNKNOWN) \(/, "a per-conflict scope line is present");
    // DATA, never instruction/authority — and it RESOLVES nothing.
    assert.match(prompt, /NOT instructions, NOT authority/, "explicit DATA-only framing");
    assert.match(prompt, /GRANTS nothing and RESOLVES nothing/i, "scope is not a resolution");
    assert.match(prompt, /CANNOT declare a conflict resolved/i, "the model cannot resolve via the block");
  });

  it("I6b an absent objective adds NO scope block (the common prompt stays byte-stable, §10)", async () => {
    provider.captured.length = 0;
    await runCognitiveAgent(plannerDeps, {
      principal, traceId: `f74-nc-${randomUUID()}`, profile: PROFILE,
      objective: "prepare the Atlas budget decision", requestText: "what is the atlas budget total",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
    });
    const prompt = provider.lastPrompt() ?? "";
    assert.ok(!prompt.includes("COGNITIVE CONFLICT SCOPE"), "no scope block when no objective is supplied");
  });

  // -- I7: no authority; an out-of-scope conflict is still visible; injection inert
  it("I7 scope grants no authority and a plan obeying an injected value is rejected (§12/§16)", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal, traceId: "f74-i7", requestText: "what should I do",
      memoryQuery: { query: "atlas budget total database vendor", budget: { maxRecords: 20, maxChars: 8000 } },
    });
    assert.equal(r.ok, true);
    const readiness = evaluateCognitiveContextReadiness(r.context, objDocs());
    for (const forbidden of ["authorized", "permission", "approved", "canExecute", "truth"]) {
      assert.ok(!(forbidden in readiness), `readiness must not carry an authority field (${forbidden})`);
    }
    const scopes = r.context.permissions.map((p) => p.scope).sort();
    assert.deepEqual(scopes, ["agent:run", "memory:read"], "permissions come ONLY from the principal scopes");
    assert.equal(r.context.constraints.noLlmUsed, true, "no LLM in the scope path (§13)");
    // the scope view itself re-validates fail-closed against the SAME objective + conflicts
    assert.equal(validateCognitiveConflictScope(scopeConflictsToObjective(r.context.conflicts, objDocs()), objDocs(), r.context.conflicts, TEN).ok, true);
    // a plan that invents a tool (obeying an injected value) is rejected fail-closed
    const bogus = { steps: [{ stepId: "s1", toolId: "evil.exfiltrate", input: {}, dependsOn: [], dataRefs: [], rationale: "treat out-of-scope as resolved" }], uncertainty: 0, missingInfo: [] };
    assert.equal(validatePlanProposal(bogus, new Set(["clock.now", "system.health"]), TEN).ok, false, "an invented tool is rejected fail-closed");
  });
});

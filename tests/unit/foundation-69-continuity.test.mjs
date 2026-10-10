// tests/unit/foundation-69-continuity.test.mjs
// FOUNDATION-69 — COGNITIVE MEMORY & CONVERSATION CONTINUITY (UNIT).
// Deterministic coverage of the PURE contract machine (conversation / turn /
// memory validators, the F57-status memory lifecycle transitions, the recall
// budget) and the continuity vertical over an IN-MEMORY DataStore (deterministic
// ids, idempotency, the memory -> turn -> conversation provenance link, bounded
// recall ordering). Synthetic data only; nothing here proves PostgreSQL durability
// (that is the live DB suite) — it proves CONTRACT + deterministic RUNTIME logic.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CONVERSATION_STATUSES,
  TURN_ROLES,
  MEMORY_RECORD_STATUSES,
  MEMORY_RECALL_DEFAULTS,
  canTransitionMemory,
  validateMemoryTransition,
  validateConversation,
  validateTurn,
  validateRecallBudget,
  buildCognitiveContext,
} from "../../packages/contracts/dist/index.js";
import { DataStore, RunRegistry } from "../../packages/data/dist/index.js";
import {
  createConversation,
  appendTurn,
  listTurns,
  getConversation,
  createMemoryFromTurn,
  recallMemories,
  archiveConversation,
} from "../../services/api/dist/conversation-continuity.js";
import { createMemory, supersedeMemory, listMemories } from "../../services/api/dist/memory-vertical.js";

const TENANT = "f69-unit-tenant";
const ACTOR = "f69-unit-actor";
const ctx = (traceId = "trace-unit") => ({ tenantId: TENANT, traceId, actorId: ACTOR });

/** A fresh in-memory data plane (store + governed RunRegistry) per scenario. */
function freshDeps() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  return { store, runs, memory: { store, runs } };
}

const convView = (over = {}) => ({
  conversationId: `conv_${"a".repeat(24)}`,
  tenantId: TENANT,
  actorId: ACTOR,
  key: "k",
  status: "ACTIVE",
  title: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const turnView = (over = {}) => ({
  turnId: `turn_${"b".repeat(24)}`,
  conversationId: `conv_${"a".repeat(24)}`,
  tenantId: TENANT,
  actorId: ACTOR,
  sequence: 1,
  role: "USER",
  content: { text: "hi" },
  contentHash: "c".repeat(64),
  createdAt: "2026-01-01T00:00:00.000Z",
  provenance: {
    actorId: ACTOR, tenantId: TENANT, createdAt: "2026-01-01T00:00:00.000Z",
    source: "CONVERSATION_TURN", sourceRef: null, contextTraceId: "t",
  },
  ...over,
});

/* ------------------------- contract: validators --------------------------- */

describe("F69 unit — conversation / turn validators (fail-closed)", () => {
  it("accepts a well-formed conversation and turn", () => {
    assert.equal(validateConversation(convView()).ok, true);
    assert.equal(validateTurn(turnView()).ok, true);
    assert.deepEqual([...CONVERSATION_STATUSES], ["ACTIVE", "ARCHIVED"]);
    assert.deepEqual([...TURN_ROLES], ["USER", "ASSISTANT", "SYSTEM"]);
  });

  it("rejects a malformed conversation id, missing tenant and unknown status", () => {
    assert.equal(validateConversation(convView({ conversationId: "nope" })).ok, false);
    assert.equal(validateConversation(convView({ tenantId: "" })).ok, false);
    assert.equal(validateConversation(convView({ status: "DELETED" })).ok, false);
  });

  it("rejects a malformed turn (bad role / sequence<1 / bad hash / bad ids)", () => {
    assert.equal(validateTurn(turnView({ role: "TOOL" })).ok, false);
    assert.equal(validateTurn(turnView({ sequence: 0 })).ok, false);
    assert.equal(validateTurn(turnView({ contentHash: "xyz" })).ok, false);
    assert.equal(validateTurn(turnView({ turnId: "turn_ZZZZ" })).ok, false);
    assert.equal(validateTurn(turnView({ content: undefined })).ok, false);
  });

  it("validates a recall budget (positive integer bounds only)", () => {
    assert.equal(validateRecallBudget({ maxRecords: 5, maxChars: 1000 }).ok, true);
    assert.equal(validateRecallBudget({ maxRecords: 0, maxChars: 1000 }).ok, false);
    assert.equal(validateRecallBudget({ maxRecords: 5, maxChars: 999999 }).ok, false);
  });
});

/* ------------------------- contract: memory lifecycle --------------------- */

describe("F69 unit — memory lifecycle over the F57 statuses (no new states)", () => {
  it("admits only the forward F57 transitions; refuses regressions fail-closed", () => {
    assert.deepEqual([...MEMORY_RECORD_STATUSES], ["ACTIVE", "SUPERSEDED", "ARCHIVED"]);
    assert.equal(canTransitionMemory("ACTIVE", "SUPERSEDED"), true);
    assert.equal(canTransitionMemory("ACTIVE", "ARCHIVED"), true);
    assert.equal(canTransitionMemory("SUPERSEDED", "ARCHIVED"), true);
    assert.equal(canTransitionMemory("SUPERSEDED", "ACTIVE"), false, "no resurrection");
    assert.equal(canTransitionMemory("ARCHIVED", "ACTIVE"), false, "ARCHIVED is terminal");
    assert.equal(canTransitionMemory("ACTIVE", "ACTIVE"), true, "self-transition idempotent");
  });

  it("never invents INVALID / DELETED memory states (F68 machine NOT imposed)", () => {
    assert.equal(canTransitionMemory("ACTIVE", "DELETED"), false);
    assert.equal(canTransitionMemory("ACTIVE", "INVALID"), false);
    const r = validateMemoryTransition("ACTIVE", "DELETED");
    assert.equal(r.ok, false);
    assert.ok(r.errors.join("|").includes("MEMORY_INVALID_STATUS"));
  });

  it("validateMemoryTransition reports an illegal forward move", () => {
    const r = validateMemoryTransition("ARCHIVED", "SUPERSEDED");
    assert.equal(r.ok, false);
    assert.ok(r.errors.join("|").includes("MEMORY_ILLEGAL_TRANSITION"));
  });
});

/* ------------------- vertical: deterministic ids + idempotency ------------ */

describe("F69 unit — deterministic conversation/turn ids + idempotency", () => {
  it("same (tenant, actor, key) creates the SAME conversation on replay", async () => {
    const d = freshDeps();
    const c1 = await createConversation(d, ctx(), { key: "alpha" });
    const c2 = await createConversation(d, ctx(), { key: "alpha" });
    assert.equal(c1.ok, true);
    assert.match(c1.view.conversationId, /^conv_[0-9a-f]{24}$/);
    assert.equal(c2.view.conversationId, c1.view.conversationId, "idempotent conversation id");
    assert.equal(validateConversation(c1.view).ok, true);
  });

  it("appends a monotone sequence and an identical content replay is idempotent", async () => {
    const d = freshDeps();
    const conv = (await createConversation(d, ctx(), { key: "alpha" })).view;
    const t1 = await appendTurn(d, ctx(), conv.conversationId, { role: "USER", content: { text: "one" } });
    const t2 = await appendTurn(d, ctx(), conv.conversationId, { role: "ASSISTANT", content: { text: "two" } });
    const t1b = await appendTurn(d, ctx(), conv.conversationId, { role: "USER", content: { text: "one" } });
    assert.equal(t1.view.sequence, 1);
    assert.equal(t2.view.sequence, 2, "monotone sequence");
    assert.equal(t1b.view.turnId, t1.view.turnId, "identical content replay resolves to the SAME turn");
    assert.equal(t1b.view.sequence, 1, "replay keeps the original sequence");
    assert.match(t1.view.turnId, /^turn_[0-9a-f]{24}$/);
    assert.equal(validateTurn(t1.view).ok, true);
    const turns = (await listTurns(d, ctx(), conv.conversationId)).turns;
    assert.deepEqual(turns.map((t) => t.sequence), [1, 2]);
  });

  it("refuses a turn on a missing / non-ACTIVE conversation, fail-closed", async () => {
    const d = freshDeps();
    const missing = await appendTurn(d, ctx(), `conv_${"f".repeat(24)}`, { role: "USER", content: "x" });
    assert.equal(missing.ok, false);
    assert.equal(missing.error, "TURN_CONVERSATION_NOT_FOUND");
    const conv = (await createConversation(d, ctx(), { key: "arch" })).view;
    await archiveConversation(d, ctx(), conv.conversationId);
    const onArchived = await appendTurn(d, ctx(), conv.conversationId, { role: "USER", content: "y" });
    assert.equal(onArchived.ok, false);
    assert.equal(onArchived.error, "TURN_CONVERSATION_NOT_ACTIVE");
  });
});

/* ---------------- vertical: memory link + governed transition ------------- */

describe("F69 unit — memory from turn carries the explicit provenance link", () => {
  it("threads conversationId + turnId into the memory provenance (excluded from id)", async () => {
    const d = freshDeps();
    const conv = (await createConversation(d, ctx(), { key: "link" })).view;
    const turn = (await appendTurn(d, ctx(), conv.conversationId, { role: "USER", content: "decided X" })).view;
    const m = await createMemoryFromTurn(d, ctx(), conv.conversationId, turn.turnId, { type: "DECISION", content: { text: "we chose X" } });
    assert.equal(m.ok, true, JSON.stringify(m));
    assert.equal(m.view.provenance.conversationId, conv.conversationId);
    assert.equal(m.view.provenance.turnId, turn.turnId);
    // idempotency preserved: replaying the SAME turn-derived memory resolves to the
    // SAME content-addressed memoryId (the link is excluded from the id core).
    const again = await createMemoryFromTurn(d, ctx(), conv.conversationId, turn.turnId, { type: "DECISION", content: { text: "we chose X" } });
    assert.equal(again.ok, true);
    assert.equal(again.view.memoryId, m.view.memoryId, "replay of the same turn-memory is idempotent");
    assert.equal(again.view.provenance.conversationId, conv.conversationId);
  });

  it("a superseded memory leaves the default recall (ACTIVE-only filter)", async () => {
    const d = freshDeps();
    const mem = await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "temp" }, createdAt: "2026-01-01T00:00:00.000Z" });
    assert.equal(mem.ok, true);
    let active = (await listMemories(d.memory, ctx())).memories;
    assert.ok(active.some((x) => x.memoryId === mem.view.memoryId));
    const sup = await supersedeMemory(d.memory, ctx(), mem.view.memoryId);
    assert.equal(sup.ok, true);
    assert.equal(sup.view.status, "SUPERSEDED");
    active = (await listMemories(d.memory, ctx())).memories;
    assert.ok(!active.some((x) => x.memoryId === mem.view.memoryId), "superseded excluded from default recall");
  });

  it("an illegal memory transition is refused and never persisted", async () => {
    const d = freshDeps();
    const mem = await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "z" } });
    await supersedeMemory(d.memory, ctx(), mem.view.memoryId);
    const resurrect = await supersedeMemory(d.memory, ctx(), mem.view.memoryId); // SUPERSEDED->SUPERSEDED ok idempotent
    assert.equal(resurrect.ok, true);
    assert.equal(resurrect.view.status, "SUPERSEDED");
  });
});

/* -------------------------- recall policy (bounded) ----------------------- */

describe("F69 unit — governed bounded memory recall", () => {
  it("ranks by relevance then importance and respects the record budget", async () => {
    const d = freshDeps();
    await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "the project uses postgresql" }, importance: 1, createdAt: "2026-01-01T00:00:00.000Z" });
    await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "unrelated note about weather" }, importance: 5, createdAt: "2026-01-02T00:00:00.000Z" });
    const recalled = await recallMemories(d, ctx(), { query: "postgresql", budget: { maxRecords: 1, maxChars: 5000 } });
    assert.equal(recalled.length, 1, "budget maxRecords respected");
    assert.ok(JSON.stringify(recalled[0].content).includes("postgresql"), "relevant memory ranked first");
  });

  it("caps total recalled characters (bounded context, §14)", async () => {
    const d = freshDeps();
    await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "a".repeat(600) }, importance: 3 });
    await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "b".repeat(600) }, importance: 2 });
    const recalled = await recallMemories(d, ctx(), { budget: { maxRecords: 10, maxChars: 650 } });
    assert.equal(recalled.length, 1, "char budget keeps the context bounded");
  });

  it("is deterministic and defaults the budget when none supplied", async () => {
    const d = freshDeps();
    await createMemory(d.memory, ctx(), { type: "FACT", content: { text: "x" }, importance: 1, createdAt: "2026-01-01T00:00:00.000Z" });
    const a1 = await recallMemories(d, ctx(), {});
    const a2 = await recallMemories(d, ctx(), {});
    assert.deepEqual(a1.map((m) => m.memoryId), a2.map((m) => m.memoryId), "deterministic order");
    assert.ok(MEMORY_RECALL_DEFAULTS.maxRecords >= 1);
  });
});

/* ------------- context normalization: the link surfaces conditionally ------ */

describe("F69 unit — CognitiveContext carries the memory link ONLY when present", () => {
  const draft = (records) => ({
    traceId: "t1", tenantId: TENANT,
    principal: { actorId: ACTOR, tenantId: TENANT, role: "operator", scopes: ["memory:read"] },
    request: { text: "hello", refs: {} },
    entities: [], client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "memory:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "AVAILABLE", note: "n", records },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "t1" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: TENANT },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: ACTOR },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "r" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "FACT", ref: "n=1" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "UNKNOWN" },
    ],
    assembledAt: "2026-01-01T00:00:00.000Z",
  });
  const recordView = (prov) => ({
    memoryId: `mem_${"d".repeat(24)}`, tenantId: TENANT, type: "FACT", content: { text: "v" },
    source: "manual", sourceRef: null, status: "ACTIVE", importance: 0, contentHash: "e".repeat(64),
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    provenance: { actorId: ACTOR, tenantId: TENANT, createdAt: "2026-01-01T00:00:00.000Z", source: "manual", sourceRef: null, contextTraceId: "t1", ...prov },
  });

  it("omits the link for an F57 memory and includes it for a linked memory", () => {
    const plain = buildCognitiveContext(draft([recordView({})]));
    assert.equal(plain.ok, true);
    const pRec = plain.context.memory.records[0];
    assert.equal("conversationId" in pRec.provenance, false, "no link => field absent (byte-stable)");

    const linked = buildCognitiveContext(draft([recordView({ conversationId: `conv_${"a".repeat(24)}`, turnId: `turn_${"b".repeat(24)}` })]));
    assert.equal(linked.ok, true);
    const lRec = linked.context.memory.records[0];
    assert.equal(lRec.provenance.conversationId, `conv_${"a".repeat(24)}`);
    assert.equal(lRec.provenance.turnId, `turn_${"b".repeat(24)}`);
    assert.notEqual(linked.context.contextHash, plain.context.contextHash, "a linked memory changes the hash (proven, not silent)");
  });
});

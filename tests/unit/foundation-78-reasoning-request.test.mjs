// tests/unit/foundation-78-reasoning-request.test.mjs
// FOUNDATION-78 — COGNITIVE OBJECTIVE → REASONING REQUEST BOUNDARY (PURE UNIT).
// Proves the DETERMINISTIC, NON-AUTHORITATIVE projection of an ACCEPTED
// CognitiveObjective (F74) into an inert ReasoningRequest consumed by the planner.
// NO gateway, NO server, NO clock, NO SQL, NO LLM is contacted. The tests assert
// the boundary properties required by mission §18 (A-I) + §4 (only accepted
// objectives enter) + §5/§6 (fail-closed / tenant) + §8 (deterministic hash) +
// §12 (readiness preserved, never upgraded) + §13 (fields consumed verbatim) +
// §7/§17 (the request carries NO authority / execution field whatsoever).
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveObjective,
  toReasoningRequest,
  computeReasoningRequestHash,
  deriveReasoningRequestId,
  reasoningRequestObjectiveStatement,
  isReasoningPreparable,
  REASONING_REQUEST_VERSION,
  computeObjectiveHash,
} from "../../packages/contracts/dist/index.js";

const TEN = "f78-unit-tenant";
const OTHER = "f78-other-tenant";
const ALLOWED_KEYS = [
  "requestId", "tenantId", "objectiveId", "taskType", "subject", "slots",
  "scopeIsExhaustive", "readiness", "provenance", "objectiveHash", "requestHash",
];

const prov = (o = {}) => ({ actorId: o.actorId ?? "a1", tenantId: o.tenantId ?? TEN, contextTraceId: o.contextTraceId ?? "trace-1", source: o.source ?? "USER_INPUT", sourceRef: null, conversationId: null, turnId: null });
const validObjective = (extra = {}) =>
  buildCognitiveObjective({
    tenantId: TEN,
    taskType: "budget_report",
    subject: "atlas.budget",
    slots: [{ subject: "atlas.budget", property: "total" }],
    scopeIsExhaustive: true,
    ...extra,
  });

// -- vocabulary --------------------------------------------------------------
describe("F78 — reasoning-request vocabulary", () => {
  it("U-0 version is stamped and the request never carries an authority field", () => {
    assert.equal(REASONING_REQUEST_VERSION, "f78.1");
    const { request } = toReasoningRequest(validObjective(), { tenantId: TEN });
    const keys = Object.keys(request).sort();
    assert.deepEqual(keys, [...ALLOWED_KEYS].sort(), "exactly the inert WHAT-to-solve keys — nothing more");
    for (const banned of ["tools", "tool", "permissions", "permission", "authorization", "authority", "execute", "execution", "agent", "autonomy", "risk", "credentials", "actions", "approved"]) {
      assert.ok(!keys.some((k) => k.toLowerCase().includes(banned)), `no ${banned} field on a ReasoningRequest (§7)`);
    }
  });
});

// -- A: valid objective → well-formed request --------------------------------
describe("F78 — A valid accepted objective projects into a request", () => {
  it("U-1 builds a structurally valid, tenant-bound, hash-bound request", () => {
    const obj = validObjective();
    const { request, errors } = toReasoningRequest(obj, { tenantId: TEN, readiness: "READY" });
    assert.deepEqual(errors, [], "a valid objective builds without error");
    assert.ok(request);
    assert.equal(request.tenantId, TEN, "tenant derived from the accepted objective (authoritative)");
    assert.equal(request.objectiveId, obj.objectiveId, "carries the F74 objective identity");
    assert.equal(request.objectiveHash, computeObjectiveHash(obj), "objectiveHash reuses the ONE F74 fingerprint (§8)");
    assert.ok(request.requestId.startsWith("reasoning_request_"), "content-bound request id");
    assert.equal(request.readiness, "READY");
  });
});

// -- B: determinism ----------------------------------------------------------
describe("F78 — B determinism", () => {
  it("U-2 identical inputs → identical hash + id + statement (no clock/randomness)", () => {
    const obj = validObjective();
    const a = toReasoningRequest(obj, { tenantId: TEN, readiness: "READY", provenance: prov() }).request;
    const b = toReasoningRequest(obj, { tenantId: TEN, readiness: "READY", provenance: prov() }).request;
    assert.equal(a.requestHash, b.requestHash, "same input → same hash (§8)");
    assert.equal(a.requestId, b.requestId, "same input → same content-bound id");
    assert.equal(reasoningRequestObjectiveStatement(a), reasoningRequestObjectiveStatement(b), "deterministic objective statement");
  });
});

// -- C: tenant isolation -----------------------------------------------------
describe("F78 — C tenant isolation (fail-closed)", () => {
  it("U-3 foreign-tenant objective is rejected", () => {
    const obj = validObjective({ tenantId: OTHER });
    const { request, errors } = toReasoningRequest(obj, { tenantId: TEN });
    assert.equal(request, null, "an objective of another tenant NEVER yields a request");
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_TENANT_MISMATCH")), "fail-closed on tenant mismatch (§6)");
  });
  it("U-4 missing authoritative tenant is rejected before any projection", () => {
    const { request, errors } = toReasoningRequest(validObjective(), { tenantId: "" });
    assert.equal(request, null);
    assert.ok(errors.some((e) => e.startsWith("TENANT_INVALID")));
  });
});

// -- D: invalid objective ----------------------------------------------------
describe("F78 — D invalid objective rejected", () => {
  it("U-5 a structurally invalid objective is refused (§5)", () => {
    const bad = { tenantId: TEN, taskType: "", subject: "atlas.budget", slots: [], scopeIsExhaustive: true, objectiveId: "objective_x" };
    const { request, errors } = toReasoningRequest(bad, { tenantId: TEN });
    assert.equal(request, null, "never fabricates a request from an invalid objective");
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_INVALID")), "taskType required");
  });
  it("U-6 a tampered objectiveId is rejected (hash mismatch, §5/§8)", () => {
    const obj = { ...validObjective(), taskType: "silently_changed" };
    const { request, errors } = toReasoningRequest(obj, { tenantId: TEN });
    assert.equal(request, null, "a modified core with a stale objectiveId is not re-trusted");
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_ID_MISMATCH")), "re-derived via the ONE hashContent");
  });
});

// -- E: missing objective ----------------------------------------------------
describe("F78 — E missing objective", () => {
  it("U-7 absent / non-object input is refused (§5)", () => {
    for (const v of [null, undefined, "raw user text", 42, []]) {
      const { request, errors } = toReasoningRequest(v, { tenantId: TEN });
      assert.equal(request, null, "no objective → no request");
      assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_ABSENT")), "explicit absent reason");
    }
  });
});

// -- §4: only an ACCEPTED objective enters F78 -------------------------------
describe("F78 — §4 non-accepted input refused", () => {
  it("U-8 a raw candidate / proposal / LLM draft cannot bypass the F76 gate", () => {
    const asCandidate = { ...validObjective(), proposal: {}, candidateHash: "abc", status: "PROPOSED" };
    const asProposal = { tenantId: TEN, proposalId: "p1", draft: {}, proposalHash: "h" };
    const asDraftNoId = { tenantId: TEN, taskType: "t", subject: "s", slots: [], scopeIsExhaustive: false, status: "VALID" };
    for (const shape of [asCandidate, asProposal, asDraftNoId]) {
      const { request, errors } = toReasoningRequest(shape, { tenantId: TEN });
      assert.equal(request, null, "a non-accepted shape never becomes a request");
      assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_NOT_ACCEPTED")), "explicit not-accepted reason (§4)");
    }
  });
});

// -- F: scope preserved verbatim ---------------------------------------------
describe("F78 — F scope consumed verbatim (§13)", () => {
  it("U-9 scope + slots are byte-equal to the accepted objective", () => {
    const obj = validObjective({ scopeIsExhaustive: false, slots: [{ subject: "atlas.budget", property: "total" }, { subject: "atlas.database", property: "size" }] });
    const { request } = toReasoningRequest(obj, { tenantId: TEN });
    assert.equal(request.scopeIsExhaustive, false, "the F74 scope flag is carried unchanged");
    assert.deepEqual(request.slots, obj.slots, "the F74 slots are carried unchanged (no reinterpretation)");
    assert.equal(request.taskType, obj.taskType, "taskType verbatim");
    assert.equal(request.subject, obj.subject, "subject verbatim");
  });
});

// -- G: provenance preserved, never a permission -----------------------------
describe("F78 — G provenance preserved (§15)", () => {
  it("U-10 the passed provenance is carried verbatim; absent => null", () => {
    const p = prov({ source: "LLM_PROPOSED" });
    const withProv = toReasoningRequest(validObjective(), { tenantId: TEN, provenance: p }).request;
    assert.deepEqual(withProv.provenance, p, "traceable origin is preserved");
    const without = toReasoningRequest(validObjective(), { tenantId: TEN }).request;
    assert.equal(without.provenance, null, "no provenance supplied => null, never fabricated");
  });
});

// -- H: readiness is preserved, never upgraded -------------------------------
describe("F78 — H readiness preserved (§12)", () => {
  it("U-11 READY stays READY, BLOCKED/INSUFFICIENT stay not-preparable, never flip", () => {
    const ready = toReasoningRequest(validObjective(), { tenantId: TEN, readiness: "READY" }).request;
    assert.equal(ready.readiness, "READY");
    assert.equal(isReasoningPreparable(ready), true, "READY is preparable");
    for (const blocked of ["BLOCKED_CONFLICT", "INSUFFICIENT_EVIDENCE"]) {
      const r = toReasoningRequest(validObjective(), { tenantId: TEN, readiness: blocked }).request;
      assert.equal(r.readiness, blocked, "the blocked state is preserved verbatim, never normalized to READY");
      assert.equal(isReasoningPreparable(r), false, "F78 never resolves a block (§12)");
    }
  });
  it("U-12 an unknown readiness state is refused (no parallel vocabulary)", () => {
    const { request, errors } = toReasoningRequest(validObjective(), { tenantId: TEN, readiness: "AUTHORIZED" });
    assert.equal(request, null);
    assert.ok(errors.some((e) => e.startsWith("READINESS_INVALID")));
  });
});

// -- I: no execution surface, hash reconstructible ---------------------------
describe("F78 — I no execution + reconstructible hash", () => {
  it("U-13 requestHash equals computeReasoningRequestHash(core) (reconstructible §8)", () => {
    const obj = validObjective();
    const r = toReasoningRequest(obj, { tenantId: TEN, readiness: "READY", provenance: prov() }).request;
    const { requestId, requestHash, ...core } = r;
    assert.equal(requestHash, computeReasoningRequestHash(core), "hash reconstructible from the canonical core");
    assert.equal(requestId, deriveReasoningRequestId(core), "id reconstructible from the canonical core");
  });
  it("U-14 the objective statement is deterministic and invents nothing", () => {
    const r = toReasoningRequest(validObjective(), { tenantId: TEN }).request;
    const s = reasoningRequestObjectiveStatement(r);
    assert.ok(s.includes("[budget_report]"), "taskType appears");
    assert.ok(s.includes("subject=atlas.budget"), "subject appears");
    assert.ok(s.includes("atlas.budget.total"), "slot appears");
    assert.ok(s.includes("scope=exhaustive"), "scope flag appears");
    assert.ok(!/authoriz|permission|execut|tool|agent/i.test(s), "the statement grants nothing (§7)");
  });
});

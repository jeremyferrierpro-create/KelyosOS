// tests/integration/foundation-78-reasoning-request.test.mjs
// FOUNDATION-78 — COGNITIVE OBJECTIVE → REASONING REQUEST (integration, mission §19).
// Demonstrates the FULL mandated chain:
//     F77 LLM proposal  ->  F76 acceptance  ->  F74 objective  ->  F78 reasoning request
//     ->  existing planner boundary  —  WITHOUT any execution.
// The LLM is used ONLY in the F77 segment; F78 itself makes ZERO LLM calls (§10) and
// opens NO execution door. A recording fixture provider (explicitly a mock) proves the
// call count attributable to F78 is zero. No object is treated as accepted until it
// passes the reused F76 gate.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  validateCognitiveObjective,
  reasoningRequestObjectiveStatement,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";
import {
  buildReasoningRequest,
  plannerInputFromReasoningRequest,
} from "../../services/api/dist/reasoning-request.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f78-A-${SUFFIX}`;
const OTHER = `f78-B-${SUFFIX}`;
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read"], role: "viewer", expiresAt: Date.now() + 60_000 });
const GROUND = ["atlas.budget", "atlas.database"];
const VALID_JSON = JSON.stringify({ taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });

function makeProvider() {
  const captured = [];
  const state = { reply: "" };
  return {
    id: "ollama", capabilities: ["chat", "plan"], captured,
    set: (reply) => { state.reply = reply; },
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null }; },
    async discover() { return ["qwen3:1.7b"]; },
    async status() { return { available: true, reason: "OK", installed: ["qwen3:1.7b"] }; },
  };
}

describe("F78 integration — accepted objective -> reasoning request -> planner boundary (no execution)", () => {
  let svc, provider, deps;
  let acceptedObjective; // produced ONLY through F77(LLM)->F76(acceptance)->F74

  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    deps = { gateway: svc.runtime.gateway };
    // Run the F77 LLM-proposal segment (this is the ONLY segment allowed to call the LLM).
    provider.set(VALID_JSON);
    const r = await proposeObjectiveFromConversation(deps, {
      principal: principal(), traceId: `f78-chain-${randomUUID()}`,
      conversationText: "Fais un rapport sur le budget Atlas", groundingSubjects: GROUND,
    });
    assert.equal(r.status, "PROPOSED", JSON.stringify(r));
    // F76 acceptance -> F74 objective. Acceptance stays EXCLUSIVELY at F76.
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    assert.equal(acq.status, "ACCEPTED");
    acceptedObjective = acceptedObjectiveForScope(acq);
    assert.ok(acceptedObjective?.objectiveId, "the accepted F74 objective exists only via the F76 gate");
  });
  after(() => svc?.server?.close?.());

  // -- §19 the full chain, with the LLM used ONLY by F77 and 0 calls by F78 ----------
  it("F74 accepted objective -> F78 reasoning request -> planner boundary, F78 makes 0 LLM calls", () => {
    const callsBefore = provider.captured.length; // exactly 1: the F77 proposal
    assert.equal(callsBefore, 1, "only the F77 segment reached the LLM");

    const { request, errors } = buildReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    assert.deepEqual(errors, [], "the accepted objective projects cleanly");
    assert.equal(request.tenantId, TEN);
    assert.equal(request.objectiveId, acceptedObjective.objectiveId, "bound to the F74 objective identity");

    // Compose the planner's reasoning input (the existing CognitivePlanParams subset).
    const plannerInput = plannerInputFromReasoningRequest(request, acceptedObjective);
    assert.equal(typeof plannerInput.objective, "string");
    assert.ok(plannerInput.objective.length > 0, "a deterministic WHAT-to-solve statement is produced");
    assert.equal(plannerInput.objective, reasoningRequestObjectiveStatement(request), "the statement is the deterministic projection");
    assert.equal(validateCognitiveObjective(plannerInput.cognitiveObjective, TEN).ok, true, "the planner receives the SAME accepted objective as scope data");

    // F78 contributed ZERO LLM calls (the planner still owns any future reasoning call).
    assert.equal(provider.captured.length, callsBefore, "F78 made no model call (NEW_LLM_CALLS=0, §10)");
  });

  // -- §4 F78 refuses a NON-accepted (pre-F76) input — no gate bypass ----------------
  it("§4 feeding the raw F77 candidate directly to F78 is refused (acceptance cannot be bypassed)", async () => {
    provider.set(VALID_JSON);
    const r = await proposeObjectiveFromConversation(deps, {
      principal: principal(), traceId: `f78-bypass-${randomUUID()}`,
      conversationText: "Fais un rapport sur le budget Atlas", groundingSubjects: GROUND,
    });
    const { request, errors } = toReasoningRequest(r.candidate, { tenantId: TEN });
    assert.equal(request, null, "a raw candidate is NOT an accepted objective");
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_NOT_ACCEPTED")), "F78 refuses to bypass the F76 gate (§4)");
  });

  // -- §6 cross-tenant reasoning request is impossible --------------------------------
  it("§6 an accepted objective of TEN cannot produce a reasoning request for another tenant", () => {
    const { request, errors } = buildReasoningRequest(acceptedObjective, { tenantId: OTHER, readiness: "READY" });
    assert.equal(request, null, "the tenant is authoritative; a foreign expected tenant fails closed");
    assert.ok(errors.some((e) => e.startsWith("OBJECTIVE_TENANT_MISMATCH")));
  });

  // -- §8/§16 deterministic reconstruction, no new storage ----------------------------
  it("§8 the same accepted objective reconstructs a byte-identical reasoning request (no new store)", () => {
    const a = buildReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" }).request;
    const b = buildReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" }).request;
    assert.equal(a.requestHash, b.requestHash, "deterministic, time-independent identity");
    assert.equal(a.requestId, b.requestId);
  });

  // -- §12 readiness is carried, never upgraded, and no execution is implied -----------
  it("§12 a BLOCKED context stays BLOCKED on the request (F78 never upgrades readiness)", () => {
    const blocked = buildReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "BLOCKED_CONFLICT" }).request;
    assert.equal(blocked.readiness, "BLOCKED_CONFLICT", "the F73 state is preserved verbatim");
    assert.equal(Object.prototype.hasOwnProperty.call(blocked, "authorized"), false, "no authority field is ever attached");
    assert.equal(Object.prototype.hasOwnProperty.call(blocked, "objective"), false, "the request is NOT an execution/goal object");
  });
});

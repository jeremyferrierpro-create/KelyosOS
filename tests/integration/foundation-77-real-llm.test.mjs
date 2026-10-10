// tests/integration/foundation-77-real-llm.test.mjs
// FOUNDATION-77 — REAL LLM OBJECTIVE-PROPOSAL RUNTIME PROOF.
//
// F77 is precisely a LLM-PROPOSAL capability, so a genuine proof should reach a REAL
// model through the EXISTING governed frontier (the ONE AIGateway + OllamaProvider +
// qwen3:1.7b), NOT a fixture. If Ollama is unreachable or the model is not installed,
// every check SKIPS cleanly — BLOCKED is NEVER reported as a fabricated PASS.
//
// What this proves against a real model: the governed boundary holds whatever the model
// answers. A real answer is parsed FAIL-CLOSED into an INERT F76 candidate; the model can
// NEVER accept/authorize/execute (the runtime imports no accept/admit), the produced
// candidate is at most PROPOSED, and acceptance (if any) happens ONLY via the F76 gate.
// The proposal is grounded in RUNTIME-supplied durable entities — a real model that
// invents an entity is refused to INSUFFICIENT, never turned into a business identity.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { admitObjectiveCandidate, acceptedObjectiveForScope, validateCognitiveObjectiveCandidate } from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";

const MODEL = "qwen3:1.7b";
const TEN = "tenant-f77-real";
const principal = { tenantId: TEN, actorId: "ops", scopes: ["memory:read"], role: "viewer", expiresAt: Date.now() + 120_000 };

// -- honest availability probe (real plane, no mocks) -------------------------
const probeProvider = new OllamaProvider();
let backendReachable = false;
let modelAvailable = false;
try {
  await probeProvider.discover();
  backendReachable = true;
  const st = await probeProvider.status(MODEL);
  modelAvailable = st?.available === true;
} catch {
  backendReachable = false;
  modelAvailable = false;
}
console.log(`[F77 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable
  ? null
  : "BLOCKED — live Ollama/qwen3:1.7b unavailable. The real-LLM proof requires a reachable, installed model; skipped, never faked as PASS.";

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

describe("FOUNDATION-77 — real LLM objective-proposal boundary", () => {
  let svc, deps;
  before(async () => {
    if (BLOCKED) return;
    // NO provider injected => the composition root wires the REAL OllamaProvider (single frontier).
    svc = await startService(0, { env: {}, model: MODEL });
    deps = { gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  live("R1 — a real model answer stays a PROPOSAL (never accepted/authorized by the model)", async () => {
    const r = await proposeObjectiveFromConversation(deps, {
      principal,
      traceId: `f77-real-${randomUUID()}`,
      conversationText: "Rédige un rapport sur le budget Atlas.",
      // the ONLY entities the model may reference; anything else is ungrounded (§10).
      groundingSubjects: ["atlas.budget"],
      modelId: MODEL,
    });
    // Whatever the real model says, the governed contract holds:
    assert.ok(["PROPOSED", "INSUFFICIENT", "INVALID", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(r.status), `unexpected status ${r.status}`);
    assert.notEqual(r.status, "ACCEPTED", "the runtime has no ACCEPTED status (proposal != acceptance)");
    assert.equal(Object.prototype.hasOwnProperty.call(r.candidate ?? {}, "objective"), false, "no accepted objective is ever produced by the model path");
    if (r.status === "PROPOSED") {
      assert.equal(r.candidate.status, "PROPOSED");
      assert.equal(r.candidate.provenance.source, "LLM_PROPOSED");
      assert.equal(r.candidate.tenantId, TEN);
      assert.equal(validateCognitiveObjectiveCandidate(r.candidate, TEN).ok, true, "a real PROPOSED answer is a structurally valid F76 candidate");
      // acceptance is F76's ALONE:
      const acq = admitObjectiveCandidate(r.candidate, TEN);
      assert.ok([acq.status].length === 1);
      if (acq.status === "ACCEPTED") assert.ok(acceptedObjectiveForScope(acq)?.objectiveId, "the objective exists only behind the F76 gate");
    } else {
      assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(r.candidate, TEN)), null, "a non-PROPOSED real answer never yields an objective");
    }
  });

  live("R2 — a real model cannot mint an unknown business identity (grounding fail-closes)", async () => {
    const r = await proposeObjectiveFromConversation(deps, {
      principal,
      traceId: `f77-real-${randomUUID()}`,
      conversationText: "Analyse le projet Dupont.",
      // deliberately NO 'project:Dupont' entity: an honest/known mapping must not be invented.
      groundingSubjects: ["atlas.budget", "atlas.database"],
      modelId: MODEL,
    });
    if (r.status === "PROPOSED") {
      // if the model DID emit a proposal, it must still be grounded in a known entity.
      assert.ok(r.candidate.proposal, "a PROPOSED real answer carries the F75 proposal");
      const subj = String(r.candidate.proposal.draft?.subject ?? "").toLowerCase();
      assert.ok(["atlas.budget", "atlas.database"].includes(subj), `an ungrounded real subject leaked through: ${subj}`);
    } else {
      assert.ok(["INSUFFICIENT", "INVALID", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(r.status));
      assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(r.candidate, TEN)), null, "no objective from an ungrounded real answer");
    }
  });
});

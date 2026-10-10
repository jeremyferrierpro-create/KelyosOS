// FOUNDATION-10 — MULTI-STEP RUNTIME : tests E2E (HTTP réel, zéro LLM).
// Scénarios F10-01..F10-14 sur le serveur réel (startService). Les outils
// crm/erp/demo sont des DOUBLES DE TEST déterministes enregistrés sur le plan de
// l'opérateur (CRM/ERP NON IN SCOPE) ; math.evaluate est un builtin réel. Témoin
// NO-LLM principal : runtime.gateway.calls === 0 ; témoin externe Ollama /api/ps
// PROVEN si joignable, sinon UNKNOWN. STOP est prouvé au niveau INTÉGRATION (il
// n'est pas déclenchable par HTTP, et n'est jamais un état CANCELLED).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs"; // F35: infra-independent e2e (fresh in-memory store)

let svc;
const ACTOR = "tenant-A";
const base = () => `http://127.0.0.1:${svc.port}`;

async function post(path, payload) {
  const res = await fetch(base() + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json() };
}
async function get(path) {
  const res = await fetch(base() + path);
  return { status: res.status, body: await res.json() };
}
async function loadedModels() {
  try {
    const res = await fetch("http://localhost:11434/api/ps", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return (await res.json()).models ?? null;
  } catch {
    return null;
  }
}

function registerFixtures(registry) {
  const baseDef = { version: "1.0.0", riskLevel: "READ", requiresApproval: false, deterministic: true, networkAccess: false, filesystemAccess: false, capabilities: ["test.fixture"] };
  registry.register({ ...baseDef, id: "crm.client.read", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ id: "CLIENT_123", name: "Acme Corp" }));
  registry.register({ ...baseDef, id: "erp.invoice.read", description: "TEST-DOUBLE", inputSchema: { required: ["clientId"], properties: { clientId: "string" } } }, (i) => ({ clientId: String(i.clientId), total: 4200, expression: "42 * 100" }));
  registry.register({ ...baseDef, id: "demo.a", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "a" }));
  registry.register({ ...baseDef, id: "demo.b", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "b" }));
  registry.register({ ...baseDef, id: "demo.c", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "c" }));
  registry.register({ ...baseDef, id: "demo.approval", description: "TEST-DOUBLE approval-gated", requiresApproval: true, inputSchema: { required: ["target"], properties: { target: "string" } } }, (i) => ({ target: String(i.target), done: true }));
}

const goal = (goalId, limits = {}) => ({ goalId, objective: "verifier les factures du client Acme", limits: { maxSteps: 10, maxCycles: 10, ...limits } });
const step = (stepId, toolId, input, dependsOn = [], dataRefs = []) => ({ stepId, toolId, input, dependsOn, dataRefs });
const run = (goalId, steps, context = {}, limits = {}) =>
  post("/api/orchestration/run", { goal: goal(goalId, limits), plan: { planId: `p-${goalId}`, goalId, steps }, context: { traceId: `trace-${goalId}`, actorId: ACTOR, ...context } });

describe("FOUNDATION-10 E2E — runtime multi-étapes déterministe (no LLM)", () => {
  before(async () => {
    // FOUNDATION-35: multi-step orchestration business suite (fresh-store
    // idempotence/replay). NOT a PostgreSQL proof. Pin to in-memory so an ambient
    // DATABASE_URL cannot couple it to shared live-DB state / run ordering.
    svc = await startService(0, { env: deterministicEnv() });
    registerFixtures(svc.data.registry);
  });
  after(() => {
    svc.data.shutdown();
    svc.server.close();
  });

  it("F10-01: preuve crm -> erp -> math, propagation dynamique clientId + calcul", async () => {
    const res = await run("e-proof", [
      step("s1", "crm.client.read", {}),
      step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.id" }]),
      step("s3", "math.evaluate", {}, ["s2"], [{ param: "expression", ref: "$steps.s2.output.expression" }]),
    ], { idempotencyKey: "e-proof" });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "COMPLETE");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    const s2 = res.body.steps.find((s) => s.stepId === "s2");
    const s3 = res.body.steps.find((s) => s.stepId === "s3");
    assert.equal(s2.output.clientId, "CLIENT_123");
    assert.equal(s3.output.value, 4200);
  });

  it("F10-02: étape1 FAILED => étape2 jamais exécutée", async () => {
    const res = await run("e-fail", [step("s1", "math.evaluate", { expression: "abc" }), step("s2", "demo.a", {}, ["s1"])], { idempotencyKey: "e-fail" });
    assert.equal(res.body.status, "FAILED");
    assert.equal(res.body.steps.find((s) => s.stepId === "s1").state, "FAILED");
    assert.equal(res.body.steps.find((s) => s.stepId === "s2").state, "PENDING");
    assert.equal(res.body.steps.find((s) => s.stepId === "s2").runId, null);
  });

  it("F10-03: référence de données invalide => FAIL-CLOSED", async () => {
    const res = await run("e-ref", [
      step("s1", "crm.client.read", {}),
      step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.absent" }]),
    ], { idempotencyKey: "e-ref" });
    assert.equal(res.status, 422);
    assert.equal(res.body.status, "FAILED");
    assert.equal(res.body.error, "DATA_REF_UNRESOLVED");
    assert.equal(res.body.steps.find((s) => s.stepId === "s2").runId, null);
  });

  it("F10-04: étape déjà COMPLETED rejouée, aucune double exécution", async () => {
    const planSteps = [step("s1", "crm.client.read", {}), step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.id" }])];
    const before = await get("/api/health");
    const first = await run("e-idem", planSteps, { idempotencyKey: "e-idem" });
    assert.equal(first.body.status, "COMPLETE");
    const second = await run("e-idem", planSteps, { idempotencyKey: "e-idem" });
    assert.equal(second.body.replay, true);
    assert.equal(second.body.parentRunId, first.body.parentRunId);
    const after = await get("/api/health");
    assert.equal(after.body.store.runs, before.body.store.runs + 3, "1 parent + 2 enfants, puis replay sans nouveau run");
  });

  it("F10-05: deux étapes indépendantes sélectionnées en ordre (single-slot)", async () => {
    const res = await run("e-ind", [step("s1", "math.evaluate", { expression: "6 * 7" }), step("s2", "math.evaluate", { expression: "8 + 1" })], { idempotencyKey: "e-ind" });
    assert.equal(res.body.status, "COMPLETE");
    assert.equal(res.body.steps.find((s) => s.stepId === "s1").output.value, 42);
    assert.equal(res.body.steps.find((s) => s.stepId === "s2").output.value, 9);
  });

  it("F10-06: étape requiring approval => WAITING_APPROVAL, aucune exécution", async () => {
    const res = await run("e-appr", [step("s1", "demo.approval", { target: "T-1" })], { idempotencyKey: "e-appr-wait" });
    assert.equal(res.status, 202);
    assert.equal(res.body.status, "WAITING");
    assert.ok(res.body.approvalId);
    const s = res.body.steps.find((x) => x.stepId === "s1");
    assert.equal(s.state, "WAITING_APPROVAL");
    assert.equal(s.runId, null);
  });

  it("F10-07: approbation REFUSÉE => exécution interdite", async () => {
    const appr = await svc.data.approvals.request({ tenantId: ACTOR, traceId: "t", actorId: ACTOR }, { toolId: "demo.approval", actorId: ACTOR });
    await svc.data.approvals.resolve({ tenantId: ACTOR, traceId: "t", actorId: ACTOR }, appr.approvalId, "REJECTED");
    const res = await run("e-rej", [step("s1", "demo.approval", { target: "T-2" })], { idempotencyKey: "e-rej", approvalId: appr.approvalId });
    assert.equal(res.body.status, "FAILED");
    assert.equal(res.body.steps.find((s) => s.stepId === "s1").runId, null);
  });

  it("F10-08: tenant différent => accès refusé (isolation)", async () => {
    const created = await run("e-iso", [step("s1", "demo.a", {})], { idempotencyKey: "e-iso" });
    assert.equal(created.body.status, "COMPLETE");
    const cross = await get(`/api/runs/${created.body.parentRunId}?tenantId=tenant-B`);
    assert.equal(cross.status, 403);
    assert.equal(cross.body.error, "TENANT_DENY");
  });

  it("F10-09: maxSteps atteint => décision structurée", async () => {
    const res = await run("e-ms", [step("s1", "demo.a", {}), step("s2", "demo.b", {}), step("s3", "demo.c", {})], { idempotencyKey: "e-ms" }, { maxSteps: 1, maxCycles: 10 });
    assert.equal(res.status, 409);
    assert.equal(res.body.status, "BLOCKED");
    assert.equal(res.body.decision.limit, "MAX_STEPS");
    assert.equal(res.body.steps.find((s) => s.stepId === "s2").state, "PENDING");
  });

  it("F10-10: maxCycles atteint => décision structurée", async () => {
    const res = await run("e-mc", [step("s1", "demo.a", {}), step("s2", "demo.b", {}), step("s3", "demo.c", {})], { idempotencyKey: "e-mc" }, { maxSteps: 10, maxCycles: 1 });
    assert.equal(res.body.status, "BLOCKED");
    assert.equal(res.body.decision.limit, "MAX_CYCLES");
  });

  it("F10-11: observations structurées persistées sur le EventStore canonique", async () => {
    const created = await run("e-obs", [step("s1", "crm.client.read", {}), step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.id" }])], { idempotencyKey: "e-obs" });
    const evts = await get(`/api/runs/${created.body.parentRunId}/events?tenantId=${ACTOR}`);
    const types = evts.body.events.map((e) => e.type);
    assert.ok(types.includes("orchestration.observation"), "observations sur le run parent");
    assert.ok(types.includes("run.completed"));
    const obs = evts.body.events.filter((e) => e.type === "orchestration.observation").map((e) => e.payload);
    assert.ok(obs.every((o) => o.goalId && o.planId && o.type && o.outcome && o.timestamp), "structure d'observation complète");
  });

  it("F10-12: ExecutionProof multi-étapes reconstruisible depuis les données persistées", async () => {
    const created = await run("e-proof2", [step("s1", "crm.client.read", {}), step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.id" }])], { idempotencyKey: "e-proof2" });
    const p = created.body.proof;
    assert.ok(p);
    assert.equal(p.finalized, true);
    assert.equal(p.runId, created.body.parentRunId);
    assert.ok(p.eventTypes.filter((t) => t === "orchestration.observation").length >= 2);
    assert.deepEqual(p.eventSeq, [...p.eventSeq].sort((a, b) => a - b), "séquence monotone persistée");
    // reconstruit depuis le run + events, pas depuis la console.
    const evts = await get(`/api/runs/${created.body.parentRunId}/events?tenantId=${ACTOR}`);
    assert.equal(p.eventTypes.length, evts.body.events.length);
  });

  it("F10-13: NO-LLM — gateway.calls === 0 sur tous les chemins déterministes", async () => {
    assert.equal(svc.runtime.gateway.calls, 0, "témoin principal : gateway jamais invoqué");
    assert.ok(!JSON.stringify(await (await fetch(base() + "/api/health")).json()).includes('"CALLED"'));
  });

  it("F10-14: témoin externe Ollama /api/ps (PROVEN/UNKNOWN), aucun modèle chargé", async () => {
    const models = await loadedModels();
    if (models === null) {
      console.log("\n  ⚠ Témoin externe NO-LLM UNKNOWN : Ollama /api/ps hors ligne ; preuve interne tient.\n");
    } else {
      assert.equal(models.length, 0, "PROVEN : Ollama joignable, 0 modèle chargé");
      console.log("\n  ✓ Témoin externe NO-LLM PROVEN : Ollama joignable, 0 modèle chargé.\n");
    }
  });
});

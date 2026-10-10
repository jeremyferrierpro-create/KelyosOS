// FOUNDATION-10 — MULTI-STEP RUNTIME : tests INTÉGRATION (boucle de décision).
// Exercice direct du moteur `runOrchestration` sur un plan réel, branché sur les
// AUTORITÉS existantes (RunRegistry / EventStore / ApprovalStore / ToolExecutor /
// ToolPlaneOperator). Les outils crm/erp sont des DOUBLES DE TEST déterministes
// explicitement étiquetés (CRM/ERP NON IN SCOPE) ; math.evaluate est un builtin
// réel. Aucun LLM : le moteur ne reçoit aucune référence gateway (NO-LLM par
// construction) et marque aiGateway:"NOT_CALLED".
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DataStore, RunRegistry, EventStore, ApprovalStore } from "../../packages/data/dist/index.js";
import { registerBuiltins, ToolExecutor, ToolRegistry, ToolPlaneOperator } from "../../packages/tools/dist/index.js";
import { runOrchestration } from "../../services/api/dist/orchestration.js";

const ACTOR = "tenant-A";

/** DOUBLES DE TEST F10 (non production) : crm.client.read / erp.invoice.read /
 *  demo.* — purement déterministes, aucune IO, aucun modèle. */
function registerFixtures(registry) {
  const base = { version: "1.0.0", riskLevel: "READ", requiresApproval: false, deterministic: true, networkAccess: false, filesystemAccess: false, capabilities: ["test.fixture"] };
  registry.register({ ...base, id: "crm.client.read", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ id: "CLIENT_123", name: "Acme Corp" }));
  registry.register({ ...base, id: "erp.invoice.read", description: "TEST-DOUBLE", inputSchema: { required: ["clientId"], properties: { clientId: "string" } } }, (input) => ({ clientId: String(input.clientId), total: 4200, expression: "42 * 100" }));
  registry.register({ ...base, id: "demo.a", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "a" }));
  registry.register({ ...base, id: "demo.b", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "b" }));
  registry.register({ ...base, id: "demo.c", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "c" }));
  registry.register({ ...base, id: "demo.approval", description: "TEST-DOUBLE approval-gated", requiresApproval: true, inputSchema: { required: ["target"], properties: { target: "string" } } }, (input) => ({ target: String(input.target), done: true }));
}

function plane() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (c, id) => store.getRun(c, id),
    listRuns: (c) => store.listRuns(c).map((r) => ({ runId: r.runId, status: r.status, toolName: r.toolName, createdAt: r.createdAt })),
    health: () => ({ runs: 0, events: 0 }),
  });
  registerFixtures(registry);
  const executor = new ToolExecutor({ registry, runs, events, approvals, store });
  const operator = new ToolPlaneOperator({ registry, executor });
  const deps = { store, runs, events, approvals, registry, operator, resolveTenant: (a) => (a && a.trim() ? a.trim() : null) };
  return { store, runs, events, approvals, registry, operator, deps };
}

const goal = (limits = {}, goalId = "g-proof") => ({ goalId, objective: "verifier les factures du client Acme", limits: { maxSteps: 10, maxCycles: 10, ...limits } });
const ctx = (extra = {}) => ({ traceId: `trace-${Date.now()}`, actorId: ACTOR, ...extra });
const step = (stepId, toolId, input, dependsOn = [], dataRefs = []) => ({ stepId, toolId, input, dependsOn, dataRefs });

describe("F10-INTEGRATION preuve multi-étapes (crm -> erp -> math, propagation dynamique)", () => {
  it("propagation $steps.<id>.output.<field> + calcul final + preuve reconstruite", async () => {
    const { deps, store } = plane();
    const plan = {
      planId: "p1", goalId: "g-proof",
      steps: [
        step("s1", "crm.client.read", {}),
        step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.id" }]),
        step("s3", "math.evaluate", {}, ["s2"], [{ param: "expression", ref: "$steps.s2.output.expression" }]),
      ],
    };
    const out = await runOrchestration(deps, { goal: goal({}, "g-proof"), plan, context: ctx() });
    assert.equal(out.status, "COMPLETE");
    assert.equal(out.ok, true);
    assert.equal(out.aiGateway, "NOT_CALLED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").output.clientId, "CLIENT_123", "clientId résolu dynamiquement depuis s1");
    assert.equal(out.steps.find((s) => s.stepId === "s3").output.value, 4200, "valeur calculée depuis s2");
    // Observation unique via le EventStore canonique.
    assert.ok(out.observations.some((o) => o.type === "STEP_COMPLETED"));
    assert.equal(out.proof.finalized, true);
    assert.ok(out.proof.eventTypes.includes("orchestration.observation"), "observations persistées sur le run parent");
    assert.ok(out.proof.eventTypes.includes("run.completed"));
    const parentEvents = await store.listEvents({ tenantId: ACTOR, traceId: "t" }, out.parentRunId);
    assert.ok(parentEvents.length >= out.proof.eventTypes.length);
  });
});

describe("F10-INTEGRATION échec de dépendance (fail-closed)", () => {
  it("s1 FAILED => s2 n'est jamais exécutée", async () => {
    const { deps } = plane();
    const plan = {
      planId: "p", goalId: "g1",
      steps: [step("s1", "math.evaluate", { expression: "abc" }), step("s2", "demo.a", {}, ["s1"])],
    };
    const out = await runOrchestration(deps, { goal: goal({}, "g1"), plan, context: ctx() });
    assert.equal(out.status, "FAILED");
    assert.equal(out.steps.find((s) => s.stepId === "s1").state, "FAILED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").state, "PENDING", "étape en aval jamais lancée");
    assert.equal(out.steps.find((s) => s.stepId === "s2").runId, null);
  });

  it("référence de données invalide => FAIL-CLOSED, exécution interdite", async () => {
    const { deps } = plane();
    const plan = {
      planId: "p", goalId: "g2",
      steps: [step("s1", "crm.client.read", {}), step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.absent" }])],
    };
    const out = await runOrchestration(deps, { goal: goal({}, "g2"), plan, context: ctx() });
    assert.equal(out.status, "FAILED");
    assert.equal(out.error, "DATA_REF_UNRESOLVED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").runId, null, "aucune exécution d'outil sur échec de résolution");
  });
});

describe("F10-INTEGRATION bornes structurées (jamais de boucle silencieuse)", () => {
  it("maxSteps atteint => décision MAX_STEPS", async () => {
    const { deps } = plane();
    const plan = { planId: "p", goalId: "gms", steps: [step("s1", "demo.a", {}), step("s2", "demo.b", {}), step("s3", "demo.c", {})] };
    const out = await runOrchestration(deps, { goal: goal({ maxSteps: 1, maxCycles: 10 }, "gms"), plan, context: ctx() });
    assert.equal(out.status, "BLOCKED");
    assert.equal(out.decision.action, "BLOCKED");
    assert.equal(out.decision.limit, "MAX_STEPS");
    assert.equal(out.steps.find((s) => s.stepId === "s1").state, "COMPLETED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").state, "PENDING");
  });

  it("maxCycles atteint => décision MAX_CYCLES", async () => {
    const { deps } = plane();
    const plan = { planId: "p", goalId: "gmc", steps: [step("s1", "demo.a", {}), step("s2", "demo.b", {}), step("s3", "demo.c", {})] };
    const out = await runOrchestration(deps, { goal: goal({ maxSteps: 10, maxCycles: 1 }, "gmc"), plan, context: ctx() });
    assert.equal(out.status, "BLOCKED");
    assert.equal(out.decision.limit, "MAX_CYCLES");
    assert.equal(out.steps.find((s) => s.stepId === "s1").state, "COMPLETED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").state, "PENDING");
  });
});

describe("F10-INTEGRATION sélection séquentielle (single-slot, pas de parallélisme)", () => {
  it("deux étapes indépendantes sélectionnées et exécutées en ordre", async () => {
    const { deps, store } = plane();
    const plan = { planId: "p", goalId: "g2i", steps: [step("s1", "math.evaluate", { expression: "6 * 7" }), step("s2", "math.evaluate", { expression: "8 + 1" })] };
    const out = await runOrchestration(deps, { goal: goal({}, "g2i"), plan, context: ctx() });
    assert.equal(out.status, "COMPLETE");
    assert.equal(out.steps.find((s) => s.stepId === "s1").output.value, 42);
    assert.equal(out.steps.find((s) => s.stepId === "s2").output.value, 9);
    const runs = await store.listRuns({ tenantId: ACTOR, traceId: "t" });
    assert.equal(runs.length, 3, "1 run parent + 2 runs enfants séquentiels");
  });
});

describe("F10-INTEGRATION approbation (WAIT sans exécution, REFUS interdit, APPROUVÉ exécute)", () => {
  it("étape requiring approval => WAITING_APPROVAL, aucune exécution", async () => {
    const { deps } = plane();
    const plan = { planId: "p", goalId: "gaw", steps: [step("s1", "demo.approval", { target: "T-1" })] };
    const out = await runOrchestration(deps, { goal: goal({}, "gaw"), plan, context: ctx({ idempotencyKey: "k-aw" }) });
    assert.equal(out.status, "WAITING");
    assert.ok(out.approvalId, "une demande d'approbation est émise");
    const s = out.steps.find((x) => x.stepId === "s1");
    assert.equal(s.state, "WAITING_APPROVAL");
    assert.equal(s.runId, null, "aucune exécution avant approbation");
  });

  it("approbation REJECTED => exécution interdite", async () => {
    const { deps, approvals } = plane();
    const appr = await approvals.request({ tenantId: ACTOR, traceId: "t", actorId: ACTOR }, { toolId: "demo.approval", actorId: ACTOR });
    await approvals.resolve({ tenantId: ACTOR, traceId: "t", actorId: ACTOR }, appr.approvalId, "REJECTED");
    const plan = { planId: "p", goalId: "grj", steps: [step("s1", "demo.approval", { target: "T-1" })] };
    const out = await runOrchestration(deps, { goal: goal({}, "grj"), plan, context: ctx({ idempotencyKey: "k-rj", approvalId: appr.approvalId }) });
    assert.equal(out.status, "FAILED");
    assert.equal(out.steps.find((s) => s.stepId === "s1").runId, null);
  });

  it("approbation APPROVED => l'étape s'exécute", async () => {
    const { deps, approvals } = plane();
    const appr = await approvals.request({ tenantId: ACTOR, traceId: "t", actorId: ACTOR }, { toolId: "demo.approval", actorId: ACTOR });
    await approvals.resolve({ tenantId: ACTOR, traceId: "t", actorId: ACTOR }, appr.approvalId, "APPROVED");
    const plan = { planId: "p", goalId: "gap", steps: [step("s1", "demo.approval", { target: "T-9" })] };
    const out = await runOrchestration(deps, { goal: goal({}, "gap"), plan, context: ctx({ idempotencyKey: "k-ap", approvalId: appr.approvalId }) });
    assert.equal(out.status, "COMPLETE");
    assert.equal(out.steps.find((s) => s.stepId === "s1").output.done, true);
  });
});

describe("F10-INTEGRATION idempotence durable (une étape COMPLETED n'est jamais relancée)", () => {
  it("re-exécution du même goal => replay, aucun nouveau run", async () => {
    const { deps, store } = plane();
    const plan = {
      planId: "p", goalId: "gid",
      steps: [step("s1", "crm.client.read", {}), step("s2", "erp.invoice.read", {}, ["s1"], [{ param: "clientId", ref: "$steps.s1.output.id" }])],
    };
    const first = await runOrchestration(deps, { goal: goal({}, "gid"), plan, context: ctx({ idempotencyKey: "k-idem" }) });
    const runsAfterFirst = (await store.listRuns({ tenantId: ACTOR, traceId: "t" })).length;
    const second = await runOrchestration(deps, { goal: goal({}, "gid"), plan, context: ctx({ idempotencyKey: "k-idem" }) });
    assert.equal(second.replay, true);
    assert.equal(second.parentRunId, first.parentRunId);
    const runsAfterSecond = (await store.listRuns({ tenantId: ACTOR, traceId: "t" })).length;
    assert.equal(runsAfterSecond, runsAfterFirst, "aucun run additionnel sur replay");
  });

  it("même clé, plan différent => IDEMPOTENCY conflict refusé", async () => {
    const { deps } = plane();
    const p1 = { planId: "p", goalId: "gc", steps: [step("s1", "demo.a", {})] };
    await runOrchestration(deps, { goal: goal({}, "gc"), plan: p1, context: ctx({ idempotencyKey: "k-conf" }) });
    const p2 = { planId: "p", goalId: "gc", steps: [step("s1", "demo.b", {})] };
    const out = await runOrchestration(deps, { goal: goal({}, "gc"), plan: p2, context: ctx({ idempotencyKey: "k-conf" }) });
    assert.equal(out.status, "REFUSED");
  });
});

describe("F10-INTEGRATION STOP (halt contrôlé, JAMAIS de conversion en CANCELLED)", () => {
  it("STOP après la 1ère étape => halt, run parent non annulé, aucune étape CANCELLED", async () => {
    const { deps, store } = plane();
    let ticks = 0;
    const control = { shouldStop: () => ++ticks > 1 };
    const plan = { planId: "p", goalId: "gstop", steps: [step("s1", "demo.a", {}), step("s2", "demo.b", {})] };
    const out = await runOrchestration(deps, { goal: goal({}, "gstop"), plan, context: ctx({ idempotencyKey: "k-stop" }), }, control);
    assert.equal(out.status, "STOPPED");
    assert.equal(out.decision.action, "STOP");
    assert.equal(out.steps.find((s) => s.stepId === "s1").state, "COMPLETED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").state, "PENDING");
    assert.ok(!out.steps.some((s) => s.state === "CANCELLED"), "STOP ne convertit aucune étape en CANCELLED");
    const parent = await store.getRun({ tenantId: ACTOR, traceId: "t" }, out.parentRunId);
    assert.equal(parent.status, "RUNNING", "run parent laissé reprenable, jamais CANCELLED");
  });
});

describe("F10-INTEGRATION isolation tenant (fail-closed)", () => {
  it("lecture du run parent par un autre tenant => TENANT_DENY", async () => {
    const { deps, store } = plane();
    const plan = { planId: "p", goalId: "giso", steps: [step("s1", "demo.a", {})] };
    const out = await runOrchestration(deps, { goal: goal({}, "giso"), plan, context: ctx({ idempotencyKey: "k-iso" }) });
    await assert.rejects(
      async () => { await store.getRun({ tenantId: "tenant-B", traceId: "t" }, out.parentRunId); },
      (e) => e.code === "TENANT_DENY",
    );
  });
});

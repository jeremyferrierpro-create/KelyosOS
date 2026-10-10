// FOUNDATION-11 — GATE D : STOP ≠ CANCEL (vérification des invariants F05/F10).
// Ce fichier ne ré-ajoute AUCUNE feature : il re-vérifie, sur les AUTORITÉS RÉELLES
// (RunRegistry / EventStore / orchestration F10), qu'un arrêt contrôlé (STOP) n'est
// JAMAIS une annulation (CANCEL), qu'une exécution interrompue conserve une preuve
// exploitable, et que toute transition d'étape illégale est refusée (fail-closed).
// STOP n'étant pas déclenchable par HTTP (control.shouldStop est un crochet du
// pilote), la preuve se fait au niveau INTÉGRATION — c'est le niveau honnête.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DataStore, RunRegistry, EventStore, ApprovalStore } from "../../packages/data/dist/index.js";
import { registerBuiltins, ToolExecutor, ToolRegistry, ToolPlaneOperator } from "../../packages/tools/dist/index.js";
import { runOrchestration } from "../../services/api/dist/orchestration.js";
import {
  ALLOWED_STEP_TRANSITIONS,
  STEP_STATES,
  STEP_TERMINAL_STATES,
  isTerminalStepState,
} from "../../packages/contracts/dist/index.js";

const ACTOR = "tenant-A";

// DOUBLES DE TEST (contrôle de flux uniquement, aucune promesse métier).
function registerFixtures(registry) {
  const base = { version: "1.0.0", riskLevel: "READ", requiresApproval: false, deterministic: true, networkAccess: false, filesystemAccess: false, capabilities: ["test.fixture"] };
  registry.register({ ...base, id: "demo.a", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "a" }));
  registry.register({ ...base, id: "demo.b", description: "TEST-DOUBLE", inputSchema: { required: [], properties: {} } }, () => ({ ok: "b" }));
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
  return { store, runs, events, deps };
}

const goal = (goalId) => ({ goalId, objective: "verifier stop != cancel", limits: { maxSteps: 10, maxCycles: 10 } });
const ctx = (extra = {}) => ({ traceId: `trace-${Date.now()}`, actorId: ACTOR, ...extra });
const step = (stepId, toolId) => ({ stepId, toolId, input: {}, dependsOn: [], dataRefs: [] });

describe("F11-GATE D — STOP n'est jamais une annulation (invariant F05/F10)", () => {
  it("F11-05a: STOP après la 1ère étape => halt contrôlé, run parent RUNNING, aucune étape CANCELLED", async () => {
    const { deps, store } = plane();
    let ticks = 0;
    const control = { shouldStop: () => ++ticks > 1 };
    const plan = { planId: "p-stop", goalId: "g-stop", steps: [step("s1", "demo.a"), step("s2", "demo.b")] };
    const out = await runOrchestration(deps, { goal: goal("g-stop"), plan, context: ctx({ idempotencyKey: "k-stop" }) }, control);

    assert.equal(out.status, "STOPPED");
    assert.equal(out.decision.action, "STOP");
    assert.equal(out.steps.find((s) => s.stepId === "s1").state, "COMPLETED");
    assert.equal(out.steps.find((s) => s.stepId === "s2").state, "PENDING", "STOP n'avance pas et n'annule pas les étapes restantes");
    assert.ok(!out.steps.some((s) => s.state === "CANCELLED"), "aucune étape convertie en CANCELLED");

    // Preuve EXPLOITABLE : le run parent reste lisible et journalisé (pas un état perdu).
    const parent = await store.getRun({ tenantId: ACTOR, traceId: "t" }, out.parentRunId);
    assert.equal(parent.status, "RUNNING", "run parent laissé reprenable, JAMAIS CANCELLED/FAILED par STOP");
    const evts = await store.listEvents({ tenantId: ACTOR, traceId: "t" }, out.parentRunId);
    assert.ok(evts.length > 0, "journal conservé pour un arrêt interrompu");
    assert.ok(evts.some((e) => e.type === "orchestration.observation"), "observations persistées malgré l'interruption");
    assert.ok(!evts.some((e) => e.type === "run.cancelled"), "aucun événement d'annulation sur un chemin STOP");
  });

  it("F11-05b: la machine d'états d'étape refuse toute transition illégale (fail-closed)", () => {
    // Un état terminal ne transitionne JAMAIS (pas de reprise silencieuse, pas de
    // conversion STOP->CANCEL détournée).
    for (const terminal of STEP_TERMINAL_STATES) {
      assert.ok(isTerminalStepState(terminal), `${terminal} doit être terminal`);
      assert.deepEqual([...(ALLOWED_STEP_TRANSITIONS[terminal] ?? [])], [], `${terminal} ne doit autoriser AUCUNE transition sortante`);
    }
    // STOP/STOPPED ne sont PAS des états d'étape (STOP est un contrôle du cycle).
    assert.ok(!STEP_STATES.includes("STOP"), "STOP n'est pas un état d'étape");
    assert.ok(!STEP_STATES.includes("STOPPED"), "STOPPED n'est pas un état d'étape");
    // CANCELLED n'est atteignable QUE depuis un état non terminal (annulation métier
    // explicite), jamais depuis un état terminal : transition illégale refusée.
    assert.ok(!ALLOWED_STEP_TRANSITIONS.COMPLETED.includes("CANCELLED"));
    assert.ok(!ALLOWED_STEP_TRANSITIONS.FAILED.includes("CANCELLED"));
  });

  it("F11-05c: l'annulation métier reste un chemin DISTINCT et explicite", async () => {
    const { deps, runs } = plane();
    // On crée un run (autorité RunRegistry) puis on l'annule explicitement :
    // CANCELLED n'est obtenu QUE par requestCancel/confirmCancel, jamais par STOP.
    const c = { tenantId: ACTOR, traceId: "trace-cancel", actorId: ACTOR };
    const run = await runs.create(c, { taskClass: "L0_DIRECT", actorId: ACTOR });
    await runs.queue(c, run.runId);
    await runs.start(c, run.runId);
    await runs.requestCancel(c, run.runId);
    const cancelled = await runs.confirmCancel(c, run.runId);
    assert.equal(cancelled.status, "CANCELLED", "CANCEL requires the explicit cancel path");
  });
});

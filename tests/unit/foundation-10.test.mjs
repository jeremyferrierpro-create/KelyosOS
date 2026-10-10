// FOUNDATION-10 — DETERMINISTIC MULTI-STEP RUNTIME : tests UNIT (pur, sans autorité).
// Couvre : validateurs de contrat Goal/Plan, parse d'une référence de données
// `$steps.<stepId>.output.<field>`, résolution déterministe FAIL-CLOSED, et la
// machine à états d'étape canonique. Aucun LLM, aucune exécution d'outil ici
// (les scénarios de boucle vivent dans la suite INTÉGRATION).
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  validateGoal,
  validatePlan,
  parseStepDataReference,
  isTerminalStepState,
  allowedStepTransitions,
  STEP_STATES,
} from "../../packages/contracts/dist/index.js";
import {
  resolveReference,
  resolveStepInput,
} from "../../services/api/dist/data-reference.js";

const goodLimits = { maxSteps: 8, maxCycles: 8 };

// -- contrats ----------------------------------------------------------------

describe("F10-UNIT contrats Goal — validateurs bornés fail-closed", () => {
  it("goal valide accepté", () => {
    assert.equal(validateGoal({ goalId: "g1", objective: "verifier factures", limits: goodLimits }).ok, true);
  });
  it("maxSteps/maxCycles hors bornes ou flottants => refusé", () => {
    assert.equal(validateGoal({ goalId: "g1", objective: "x", limits: { maxSteps: 0, maxCycles: 4 } }).ok, false);
    assert.equal(validateGoal({ goalId: "g1", objective: "x", limits: { maxSteps: 101, maxCycles: 4 } }).ok, false);
    assert.equal(validateGoal({ goalId: "g1", objective: "x", limits: { maxSteps: 2.5, maxCycles: 4 } }).ok, false);
  });
  it("goalId/objective manquants => refusé", () => {
    const r = validateGoal({ objective: "x", limits: goodLimits });
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("INVALID_GOAL")));
  });
});

describe("F10-UNIT contrats Plan — intégrité structurelle", () => {
  it("plan valide accepté", () => {
    const plan = {
      planId: "p1",
      goalId: "g1",
      steps: [
        { stepId: "s1", toolId: "crm.client.read", input: {}, dependsOn: [], dataRefs: [] },
        { stepId: "s2", toolId: "erp.invoice.read", input: {}, dependsOn: ["s1"], dataRefs: [{ param: "clientId", ref: "$steps.s1.output.id" }] },
      ],
    };
    assert.equal(validatePlan(plan).ok, true);
  });
  it("stepId dupliqué refusé", () => {
    const plan = {
      planId: "p1",
      goalId: "g1",
      steps: [
        { stepId: "s1", toolId: "a", input: {}, dependsOn: [], dataRefs: [] },
        { stepId: "s1", toolId: "b", input: {}, dependsOn: [], dataRefs: [] },
      ],
    };
    assert.equal(validatePlan(plan).ok, false);
  });
  it("dépendance inconnue ou auto refusée", () => {
    const plan = { planId: "p1", goalId: "g1", steps: [{ stepId: "s1", toolId: "a", input: {}, dependsOn: ["zz"], dataRefs: [] }] };
    assert.equal(validatePlan(plan).ok, false);
    const self = { planId: "p1", goalId: "g1", steps: [{ stepId: "s1", toolId: "a", input: {}, dependsOn: ["s1"], dataRefs: [] }] };
    assert.equal(validatePlan(self).ok, false);
  });
  it("dataRef sans préfixe $steps. refusé (DATA_REF_SYNTAX)", () => {
    const plan = {
      planId: "p1",
      goalId: "g1",
      steps: [{ stepId: "s1", toolId: "a", input: {}, dependsOn: [], dataRefs: [{ param: "x", ref: "steps.s0.output.y" }] }],
    };
    const r = validatePlan(plan);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DATA_REF_SYNTAX")));
  });
});

// -- parse + résolution de référence ----------------------------------------

describe("F10-UNIT parseStepDataReference — syntaxe fail-closed pure", () => {
  it("référence canonique décomposée", () => {
    const p = parseStepDataReference("$steps.s1.output.invoices.0.total");
    assert.equal(p.ok, true);
    assert.equal(p.parsed.stepId, "s1");
    assert.deepEqual(p.parsed.path, ["invoices", "0", "total"]);
  });
  it("formes invalides => DATA_REF_SYNTAX", () => {
    for (const bad of ["steps.s1.output.id", "$steps..output.id", "$steps.s1.id", "$steps.s1.output.", "$steps.s1.output..x"]) {
      assert.equal(parseStepDataReference(bad).ok, false, bad);
    }
  });
});

describe("F10-UNIT resolveReference — dépendance de données FAIL-CLOSED", () => {
  const outputs = new Map([
    ["s1", { completed: true, output: { id: "CLIENT_123", invoices: [{ total: 1000 }, { total: 500 }] } }],
    ["s2", { completed: false, output: null }],
  ]);
  it("champ simple résolu", () => {
    const r = resolveReference("$steps.s1.output.id", outputs);
    assert.equal(r.ok, true);
    assert.equal(r.value, "CLIENT_123");
  });
  it("indice de tableau résolu", () => {
    assert.equal(resolveReference("$steps.s1.output.invoices.0.total", outputs).value, 1000);
    assert.equal(resolveReference("$steps.s1.output.invoices.1.total", outputs).value, 500);
  });
  it("champ absent => DATA_REF_UNRESOLVED (jamais inventé)", () => {
    assert.equal(resolveReference("$steps.s1.output.missing", outputs).error, "DATA_REF_UNRESOLVED");
  });
  it("indice hors plage => DATA_REF_UNRESOLVED", () => {
    assert.equal(resolveReference("$steps.s1.output.invoices.9.total", outputs).error, "DATA_REF_UNRESOLVED");
  });
  it("source inconnue => DATA_REF_SOURCE_NOT_FOUND", () => {
    assert.equal(resolveReference("$steps.sX.output.id", outputs).error, "DATA_REF_SOURCE_NOT_FOUND");
  });
  it("source non COMPLETED => DATA_REF_SOURCE_NOT_COMPLETED", () => {
    assert.equal(resolveReference("$steps.s2.output.id", outputs).error, "DATA_REF_SOURCE_NOT_COMPLETED");
  });
  it("référence malformée => DATA_REF_SYNTAX", () => {
    assert.equal(resolveReference("nope", outputs).error, "DATA_REF_SYNTAX");
  });
});

describe("F10-UNIT resolveStepInput — substitution déterministe", () => {
  const outputs = new Map([["s1", { completed: true, output: { id: "CLIENT_123", expression: "42 * 100" } }]]);
  it("applique les dataRefs sur le gabarit statique", () => {
    const step = { stepId: "s2", toolId: "erp.invoice.read", input: { region: "EU" }, dependsOn: ["s1"], dataRefs: [{ param: "clientId", ref: "$steps.s1.output.id" }] };
    const r = resolveStepInput(step, outputs);
    assert.equal(r.ok, true);
    assert.equal(r.input.clientId, "CLIENT_123");
    assert.equal(r.input.region, "EU", "les paramètres du gabarit sont conservés");
  });
  it("une référence non résolue avorte toute l'étape (fail-closed)", () => {
    const step = { stepId: "s2", toolId: "t", input: {}, dependsOn: [], dataRefs: [{ param: "clientId", ref: "$steps.s1.output.absent" }] };
    const r = resolveStepInput(step, outputs);
    assert.equal(r.ok, false);
    assert.equal(r.error, "DATA_REF_UNRESOLVED");
  });
});

// -- machine à états d'étape -------------------------------------------------

describe("F10-UNIT machine à états d'étape", () => {
  it("toutes les étapes canoniques présentes", () => {
    for (const s of ["PENDING", "READY", "RUNNING", "WAITING_APPROVAL", "WAITING_EVENT", "COMPLETED", "FAILED", "SKIPPED", "CANCELLED"]) {
      assert.ok(STEP_STATES.includes(s), s);
    }
  });
  it("PENDING->READY autorisé ; COMPLETED terminal", () => {
    assert.ok(allowedStepTransitions("PENDING").includes("READY"));
    assert.deepEqual(allowedStepTransitions("COMPLETED"), []);
    assert.equal(isTerminalStepState("COMPLETED"), true);
    assert.equal(isTerminalStepState("RUNNING"), false);
  });
  it("STOP n'est PAS un état : STOP absent de STEP_STATES", () => {
    assert.equal(STEP_STATES.includes("STOP"), false);
    assert.equal(STEP_STATES.includes("STOPPED"), false);
  });
});

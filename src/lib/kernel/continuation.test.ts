/**
 * Feature 004 (PHASE MOTEUR 07) — Tests UNITAIRES SIMULÉS du module pur `continuation`.
 * Aucune base réelle : la logique de proposition doit être prouvée avant l'e2e réel.
 */
import { describe, it, expect } from "vitest";
import {
  computeContinuationProposal,
  continuationMissionDefFrom,
  type ContinuationMissionView,
  type ContinuationJournalRow,
} from "./continuation";

const DECL = {
  steps: [
    { id: "s1", tool: "system.info", args: {}, dependsOn: [] },
    { id: "s2", tool: "project.analyze", args: { path: "." }, dependsOn: ["s1"] },
    { id: "s3", tool: "system.info", args: {}, dependsOn: ["s2"] },
  ],
};

const mission = (state: string, declaration: unknown = DECL): ContinuationMissionView => ({
  id: "m-1",
  state,
  declaration,
});

const row = (stepId: string, state: string): ContinuationJournalRow => ({ stepId, state });

describe("computeContinuationProposal — éligibilité", () => {
  it("mission `succeeded` → inéligible `already_succeeded`", () => {
    const p = computeContinuationProposal(mission("succeeded"), [row("s1", "succeeded"), row("s2", "succeeded"), row("s3", "succeeded")]);
    expect(p.eligible).toBe(false);
    expect(p.reason).toBe("already_succeeded");
    expect(p.replaySteps).toHaveLength(0);
  });

  it.each(["pending", "running", "cancel_requested"])("état non terminal `%s` → inéligible `not_terminal` (aucune relance automatique)", (state) => {
    const p = computeContinuationProposal(mission(state), []);
    expect(p.eligible).toBe(false);
    expect(p.reason).toBe("not_terminal");
  });

  it.each(["partial", "failed", "blocked", "timed_out", "cancelled"])("terminal `%s` non réussi → éligible si des étapes sont à rejouer", (state) => {
    const p = computeContinuationProposal(mission(state), [row("s1", "succeeded"), row("s2", "failed"), row("s3", "blocked")]);
    expect(p.eligible).toBe(true);
    expect(p.parentState).toBe(state);
  });

  it("déclaration illisible → inéligible `invalid_declaration` (rien n'est deviné)", () => {
    const p = computeContinuationProposal(mission("failed", { nope: true }), []);
    expect(p.eligible).toBe(false);
    expect(p.reason).toBe("invalid_declaration");
  });

  it("terminal avec TOUTES les étapes réussies au journal → `no_replayable_steps` (pas de faux travail à rejouer)", () => {
    const p = computeContinuationProposal(mission("cancelled"), [row("s1", "succeeded"), row("s2", "succeeded"), row("s3", "succeeded")]);
    expect(p.eligible).toBe(false);
    expect(p.reason).toBe("no_replayable_steps");
    expect(p.reusedStepIds).toEqual(["s1", "s2", "s3"]);
  });
});

describe("computeContinuationProposal — replay fidèle au journal", () => {
  it("réutilise les `succeeded`, rejoue les autres ; dépendances vers étapes exclues retirées et consignées", () => {
    const p = computeContinuationProposal(mission("partial"), [row("s1", "succeeded"), row("s2", "failed"), row("s3", "cancelled")]);
    expect(p.reusedStepIds).toEqual(["s1"]);
    expect(p.replaySteps.map((s) => s.id)).toEqual(["s2", "s3"]);
    // s2 dépendait de s1 (réutilisée) → dépendance retirée + consignée.
    expect(p.replaySteps.find((s) => s.id === "s2")?.dependsOn).toEqual([]);
    expect(p.droppedDependsOn).toEqual({ s2: ["s1"] });
    // s3 dépend de s2 (dans le replay) → conservée.
    expect(p.replaySteps.find((s) => s.id === "s3")?.dependsOn).toEqual(["s2"]);
  });

  it("étape absente du journal ⇒ `missing` ⇒ rejouée (jamais considérée réussie)", () => {
    const p = computeContinuationProposal(mission("blocked"), [row("s1", "succeeded")]);
    expect(p.stepStates).toEqual({ s1: "succeeded", s2: "missing", s3: "missing" });
    expect(p.replaySteps.map((s) => s.id)).toEqual(["s2", "s3"]);
  });

  it("étape `uncertain` au journal ⇒ rejouée (issue inconnue ≠ succès, LOT 17)", () => {
    const p = computeContinuationProposal(mission("timed_out"), [row("s1", "succeeded"), row("s2", "uncertain"), row("s3", "cancelled")]);
    expect(p.reusedStepIds).toEqual(["s1"]);
    expect(p.replaySteps.map((s) => s.id)).toEqual(["s2", "s3"]);
  });
});

describe("computeContinuationProposal — overrides opérateur (jamais décidés par le kernel)", () => {
  it("un override tool/args ne s'applique qu'aux étapes du replay", () => {
    const p = computeContinuationProposal(
      mission("partial"),
      [row("s1", "succeeded"), row("s2", "failed"), row("s3", "cancelled")],
      { s2: { tool: "system.info", args: {} }, s1: { tool: "hacked" } },
    );
    const s2 = p.replaySteps.find((s) => s.id === "s2")!;
    expect(s2.tool).toBe("system.info");
    expect(s2.args).toEqual({});
    // s1 est réutilisée : l'override est ignoré (conservé tel que déclaré au parent).
    expect(p.reusedStepIds).toEqual(["s1"]);
  });

  it("signale les `$ref` pendants vers des étapes réutilisées (l'échec futur est connu, pas masqué)", () => {
    const decl = { steps: [
      { id: "s1", tool: "system.info", args: {}, dependsOn: [] },
      { id: "s2", tool: "system.info", args: { input: "$ref:s1.output.host" }, dependsOn: ["s1"] },
    ] };
    const p = computeContinuationProposal(mission("failed", decl), [row("s1", "succeeded"), row("s2", "failed")]);
    expect(p.danglingRefs).toEqual(["s2"]);
  });
});

describe("continuationMissionDefFrom", () => {
  it("construit un MissionDef enfant avec goal dérivé et copies indépendantes", () => {
    const p = computeContinuationProposal(mission("partial"), [row("s1", "succeeded"), row("s2", "failed"), row("s3", "blocked")]);
    const def = continuationMissionDefFrom(p, "Objectif parent");
    expect(def.goal).toContain("Objectif parent");
    expect(def.goal).toContain("reprise");
    expect(def.steps.map((s) => s.id)).toEqual(["s2", "s3"]);
    def.steps[0].dependsOn.push("mutée");
    expect(p.replaySteps[0].dependsOn).not.toContain("mutée");
  });

  it("rejeu T019 — hérite l'ancre projet du parent (sinon l'enfant est refusé project_root_missing)", () => {
    const p = computeContinuationProposal(mission("partial"), [row("s1", "succeeded"), row("s2", "failed")]);
    const avecAncre = continuationMissionDefFrom(p, "Objectif parent", "proj-parent");
    expect(avecAncre.projectId).toBe("proj-parent");
    // Absence d'ancre (parent sans projet / mode mémoire) → clé ABSENTE, pas de null inventé.
    const sansAncre = continuationMissionDefFrom(p, "Objectif parent", null);
    expect("projectId" in sansAncre).toBe(false);
    expect(continuationMissionDefFrom(p, "Objectif parent").projectId).toBeUndefined();
  });
});

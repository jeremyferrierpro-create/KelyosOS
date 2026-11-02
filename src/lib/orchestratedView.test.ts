/**
 * Feature 003 (LOT 18) T003 — Tests purs de la couche de vue orchestrée.
 * Prouvent la règle d'honnêteté : un verdict LOT 17 (uncertain/timed_out/cancelled/
 * blocked/failed) n'est JAMAIS rendu comme un succès ; le report ne contient QUE des
 * faits lus du kernel (journal réel), aucune sortie inventée.
 */
import { describe, it, expect } from "vitest";
import {
  isTerminalMission,
  isAwaitingApproval,
  isSuccessStep,
  renderOrchestratedReport,
  orchestratedMissionStatus,
} from "./orchestratedView";
import type {
  OrchestratedMissionDTO,
  StepJournalResult,
  StepJournalEntry,
} from "./cockpitClient";

function mission(over: Partial<OrchestratedMissionDTO>): OrchestratedMissionDTO {
  return {
    id: "m-1",
    tenantId: "t-1",
    principalId: "p-1",
    correlationId: "corr-1",
    goal: "Faire un rapport",
    state: "succeeded",
    declaration: { steps: [] },
    report: null,
    error: null,
    idempotencyKey: null,
    contractVersion: 1,
    parentMissionId: null,
    conversationId: null,
    createdAt: "2026-10-26T00:00:00Z",
    startedAt: null,
    finishedAt: null,
    updatedAt: "2026-10-26T00:00:00Z",
    ...over,
  };
}

function step(over: Partial<StepJournalEntry>): StepJournalEntry {
  return {
    order: 1,
    stepId: "s1",
    tool: "system.info",
    state: "succeeded",
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    error: null,
    ...over,
  };
}

function journal(steps: StepJournalEntry[]): StepJournalResult {
  return { missionId: "m-1", missionState: "succeeded", count: steps.length, steps };
}

describe("orchestratedView — honnêteté des verdicts LOT 17", () => {
  it("isSuccessStep : seul succeeded est un succès ; uncertain ne l'est PAS", () => {
    expect(isSuccessStep("succeeded")).toBe(true);
    expect(isSuccessStep("uncertain")).toBe(false);
    expect(isSuccessStep("cancelled")).toBe(false);
    expect(isSuccessStep("running")).toBe(false);
  });

  it("isTerminalMission couvre les terminaux LOT 17", () => {
    expect(isTerminalMission("succeeded")).toBe(true);
    expect(isTerminalMission("timed_out")).toBe(true);
    expect(isTerminalMission("blocked")).toBe(true);
    expect(isTerminalMission("cancelled")).toBe(true);
    expect(isTerminalMission("running")).toBe(false);
    expect(isTerminalMission("cancel_requested")).toBe(false);
  });

  it("report mission réussie + 2 étapes succeeds → mentionne succès et 2 lignes", () => {
    const out = renderOrchestratedReport(
      mission({ state: "succeeded" }),
      journal([step({ stepId: "s1" }), step({ order: 2, stepId: "s2" })]),
    );
    expect(out).toContain("non simulé");
    expect(out).toContain("réussie");
    expect(out).toContain("`s1`");
    expect(out).toContain("`s2`");
    expect(out).toContain("Étapes réussies : 2/2");
  });

  it("report étape uncertain → rendue incertaine, JAMAIS comme succès", () => {
    const out = renderOrchestratedReport(
      mission({ state: "timed_out", error: { code: "timeout", message: "step bound" } }),
      journal([step({ stepId: "slow", state: "uncertain" })]),
    );
    expect(out).toContain("incertain");
    expect(out).not.toContain("✓ réussi");
    expect(out).toContain("Étapes réussies : 0/1");
    expect(out).toContain("incertaines : 1");
    expect(out).toContain("`timeout`");
  });

  it("report mission cancelled avec erreur → code + message, pas de faux succès", () => {
    const out = renderOrchestratedReport(
      mission({ state: "cancelled", error: { code: "canceled", message: "annulé" } }),
      journal([step({ stepId: "s1", state: "cancelled" })]),
    );
    expect(out).toContain("annulée");
    expect(out).toContain("`canceled`");
    expect(out).toContain("Aucune sortie simulée");
    expect(out).not.toMatch(/réussie\b/);
  });

  it("report sans journal → n'invente rien", () => {
    const out = renderOrchestratedReport(mission({ state: "blocked" }), null);
    expect(out).toContain("Aucune étape journalisée");
    expect(out).not.toContain("✓");
  });

  it("orchestratedMissionStatus mappe l'état RÉEL sans fabriquer un done", () => {
    expect(orchestratedMissionStatus("succeeded")).toBe("done");
    expect(orchestratedMissionStatus("timed_out")).toBe("failed");
    expect(orchestratedMissionStatus("uncertain" as never)).toBe("running"); // état de mission inconnu → prudent
    expect(orchestratedMissionStatus("running")).toBe("running");
  });

  // Feature 045 (C-124, D-FK-11) T015 — `awaiting_approval` reconnu et rendu HONNÊTE :
  // ni faux succès, ni faux échec ; l'attente d'une main humaine est dite telles quelles.
  it("awaiting_approval : non terminal, pause reconnue, reprise possible", () => {
    expect(isTerminalMission("awaiting_approval")).toBe(false);
    expect(isAwaitingApproval("awaiting_approval")).toBe(true);
    expect(isAwaitingApproval("running")).toBe(false);
    expect(orchestratedMissionStatus("awaiting_approval")).toBe("running");
  });

  it("report awaiting_approval → dit l'attente humaine, jamais un échec ni un succès", () => {
    const out = renderOrchestratedReport(
      mission({ state: "awaiting_approval" }),
      journal([step({ stepId: "s1" }), step({ order: 2, stepId: "s2", state: "pending" })]),
    );
    expect(out).toContain("en attente de ta décision humaine");
    expect(out).toContain("aucune exécution en cours");
    expect(out).toContain("aucun effet n'a été produit");
    expect(out).toContain("rien ne se relance seul");
    expect(out).not.toContain("échouée");
    expect(out).not.toContain("expirée");
  });
});

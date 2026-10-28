/* ---------------------------------------------------------------------------
 * KELYOS LOT 17 — Tests de l'autorité de transition unique (state-machine.ts).
 *
 * Note : le fichier `state-machine.test.ts` existant est la campagne LOT 10
 * (transitions de MISSION via updateMissionState). Celui-ci teste le MODULE PUR
 * livré par LOT 17 T001 : non-régression des tables, nouveaux étages d'étape,
 * mapping verdict→journal (TIMED_OUT↦uncertain) et reportCoversAllDeclaredSteps.
 * ------------------------------------------------------------------------- */
import { describe, it, expect } from "vitest";
import {
  MISSION_TERMINAL_STATES,
  MISSION_VALID_TRANSITIONS,
  MISSION_VALID_SOURCES,
  STEP_TERMINAL_STATES,
  STEP_VALID_TRANSITIONS,
  verdictToJournalState,
  isMissionTerminal,
  isStepTerminal,
  canTransitionMission,
  canTransitionStep,
  reportCoversAllDeclaredSteps,
  type EngineStepState,
} from "./state-machine";

describe("LOT 17 state-machine: tables de mission (non-régression LOT 7–13)", () => {
  it("les 6 états terminaux de mission sont immuables", () => {
    for (const t of ["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"]) {
      expect(MISSION_TERMINAL_STATES.has(t)).toBe(true);
      expect(canTransitionMission(t, "running")).toBe(false);
    }
  });

  it("pending→running, running→cancel_requested, cancel_requested→cancelled admis", () => {
    expect(canTransitionMission("pending", "running")).toBe(true);
    expect(canTransitionMission("running", "cancel_requested")).toBe(true);
    expect(canTransitionMission("cancel_requested", "cancelled")).toBe(true);
  });

  it("pending→succeeded refusé (doit passer par running)", () => {
    expect(canTransitionMission("pending", "succeeded")).toBe(false);
  });

  it("MISSION_VALID_SOURCES est l'inverse exact de MISSION_VALID_TRANSITIONS", () => {
    // Le compteur de cibles par source doit égaler le compteur de sources par cible.
    const forward = new Map<string, Set<string>>();
    for (const [src, targets] of Object.entries(MISSION_VALID_TRANSITIONS)) {
      for (const t of targets) {
        if (!forward.has(t)) forward.set(t, new Set());
        forward.get(t)!.add(src);
      }
    }
    for (const [target, sources] of forward) {
      expect(new Set(MISSION_VALID_SOURCES[target])).toEqual(sources);
    }
    // Les terminaux n'ont aucune source sortante (personne n'y revient depuis un terminal).
    expect(MISSION_VALID_TRANSITIONS["succeeded"].size).toBe(0);
  });
});

describe("LOT 17 state-machine: journal d'étapes (état `uncertain` ajouté)", () => {
  it("running→uncertain est désormais admis (TIMED_OUT et non-coopératif)", () => {
    expect(canTransitionStep("running", "uncertain")).toBe(true);
    expect(STEP_TERMINAL_STATES.has("uncertain")).toBe(true);
  });

  it("pending→cancelled admis (jamais démarrée, mission annulée)", () => {
    expect(canTransitionStep("pending", "cancelled")).toBe(true);
  });

  it("un état terminal n'a AUCUNE transition sortante (SM2)", () => {
    for (const t of ["succeeded", "failed", "blocked", "cancelled", "uncertain"]) {
      expect(STEP_VALID_TRANSITIONS[t]).toBeUndefined();
      expect(canTransitionStep(t, "running")).toBe(false);
      expect(canTransitionStep(t, "uncertain")).toBe(false);
    }
  });

  it("isStepTerminal reflète STEP_TERMINAL_STATES", () => {
    expect(isStepTerminal("uncertain")).toBe(true);
    expect(isStepTerminal("running")).toBe(false);
    expect(isMissionTerminal("timed_out")).toBe(true);
  });
});

describe("LOT 17 state-machine: mapping verdict→journal (SM3)", () => {
  it("TIMED_OUT ↦ uncertain (et non plus blocked)", () => {
    expect(verdictToJournalState("TIMED_OUT")).toBe("uncertain");
  });

  it("UNCERTAIN et CANCELLED distincts, SKIPPED↦cancelled", () => {
    expect(verdictToJournalState("UNCERTAIN")).toBe("uncertain");
    expect(verdictToJournalState("CANCELLED")).toBe("cancelled");
    expect(verdictToJournalState("SKIPPED")).toBe("cancelled");
  });

  it("SUCCEEDED/FAILED/BLOCKED conservés", () => {
    expect(verdictToJournalState("SUCCEEDED")).toBe("succeeded");
    expect(verdictToJournalState("FAILED")).toBe("failed");
    expect(verdictToJournalState("BLOCKED")).toBe("blocked");
  });

  it("PENDING/READY/RUNNING ↦ null (pas d'écriture terminale)", () => {
    for (const s of ["PENDING", "READY", "RUNNING"] as EngineStepState[]) {
      expect(verdictToJournalState(s)).toBeNull();
    }
  });
});

describe("LOT 17 state-machine: reportCoversAllDeclaredSteps (FR-004/SM6)", () => {
  it("vrai si chaque étape déclarée a un résultat", () => {
    expect(
      reportCoversAllDeclaredSteps(["a", "b", "c"], {
        steps: [{ stepId: "a" }, { stepId: "b" }, { stepId: "c" }],
      }),
    ).toBe(true);
  });

  it("faux si une étape déclarée manque au rapport", () => {
    expect(
      reportCoversAllDeclaredSteps(["a", "b", "c"], { steps: [{ stepId: "a" }, { stepId: "c" }] }),
    ).toBe(false);
  });

  it("vrai pour une déclaration vide (aucune étape attendue)", () => {
    expect(reportCoversAllDeclaredSteps([], { steps: [] })).toBe(true);
  });
});

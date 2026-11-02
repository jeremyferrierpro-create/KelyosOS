/**
 * Feature 045 (C-124, D-FK-11) — T007 : la machine à états enrichie, ADDITIVEMENT.
 * Preuve C8 (non-régression) : chaque transition existante de l'inventaire d'avant
 * reste admise ; seul l'axe `awaiting_approval` s'ajoute. `awaiting_approval` n'est
 * PAS terminal (principe II), et le verdict de pause n'écrit aucune terminale au
 * journal (C1 — l'étape reste pending).
 */
import { describe, it, expect } from "vitest";
import {
  MISSION_TERMINAL_STATES,
  MISSION_VALID_TRANSITIONS,
  MISSION_VALID_SOURCES,
  canTransitionMission,
  verdictToJournalState,
  isMissionTerminal,
} from "./state-machine";

/** Inventaire figé des transitions VALIDES AVANT 045 — aucune ne doit disparaître (C8). */
const BASELINE: readonly [string, string][] = [
  ["pending", "running"], ["pending", "cancelled"], ["pending", "cancel_requested"], ["pending", "failed"], ["pending", "blocked"],
  ["running", "cancel_requested"], ["running", "succeeded"], ["running", "partial"], ["running", "failed"], ["running", "blocked"], ["running", "timed_out"], ["running", "cancelled"],
  ["cancel_requested", "cancelled"], ["cancel_requested", "succeeded"], ["cancel_requested", "partial"], ["cancel_requested", "failed"], ["cancel_requested", "blocked"], ["cancel_requested", "timed_out"],
];

describe("045 T007 — awaiting_approval : le nouvel axe", () => {
  it("transitions de la pause admises : running→awaiting ; awaiting→{running, failed, cancel_requested} ; cancel_requested→awaiting", () => {
    expect(canTransitionMission("running", "awaiting_approval")).toBe(true);
    expect(canTransitionMission("awaiting_approval", "running")).toBe(true);
    expect(canTransitionMission("awaiting_approval", "failed")).toBe(true);
    expect(canTransitionMission("awaiting_approval", "cancel_requested")).toBe(true);
    expect(canTransitionMission("cancel_requested", "awaiting_approval")).toBe(true);
  });
  it("aucun raccourci : pending→awaiting et awaiting→{succeeded, partial, timed_out, cancelled, blocked} refusés", () => {
    expect(canTransitionMission("pending", "awaiting_approval")).toBe(false);
    for (const t of ["succeeded", "partial", "timed_out", "cancelled", "blocked"] as const) {
      expect(canTransitionMission("awaiting_approval", t), t).toBe(false);
    }
  });
  it("awaiting_approval NON terminal — une attente humaine survit à la réconciliation (principe II)", () => {
    expect(isMissionTerminal("awaiting_approval")).toBe(false);
    expect(MISSION_TERMINAL_STATES.has("awaiting_approval")).toBe(false);
    expect(MISSION_TERMINAL_STATES.size).toBe(6);
  });
  it("MISSION_VALID_SOURCES recalculé : les seules sources de awaiting_approval sont running et cancel_requested", () => {
    expect([...(MISSION_VALID_SOURCES["awaiting_approval"] ?? [])].sort()).toEqual(["cancel_requested", "running"]);
  });
});

describe("045 T007 — C8 non-régression : le graphe d'avant est intact", () => {
  it.each(BASELINE)("transition existante %s → %s toujours admise", (from, to) => {
    expect(canTransitionMission(from, to)).toBe(true);
  });
  it("les états terminaux restent sans sortie", () => {
    for (const t of ["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"]) {
      expect([...MISSION_VALID_TRANSITIONS[t]]).toHaveLength(0);
    }
  });
  it("verdictToJournalState : AWAITING_APPROVAL → null (aucune écriture terminale au journal, C1)", () => {
    expect(verdictToJournalState("AWAITING_APPROVAL")).toBeNull();
    // Table existante inchangée :
    expect(verdictToJournalState("SUCCEEDED")).toBe("succeeded");
    expect(verdictToJournalState("TIMED_OUT")).toBe("uncertain");
    expect(verdictToJournalState("RUNNING")).toBeNull();
  });
});

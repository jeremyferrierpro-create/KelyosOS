import { describe, expect, it } from "vitest";
import { evaluateProactivity, PROACTIVE_LIMITS, type ProactiveSnapshot } from "./proactivity";

const EMPTY: ProactiveSnapshot = {
  staleApprovals: 0,
  oldestApprovalMinutes: 0,
  failedRoutines: 0,
  agendaInMinutes: null,
};

const NOW = 1_700_000_000_000;
const budget = (spoken = 0, windowStart = NOW) => ({ windowStart, spokenThisHour: spoken });

describe("evaluateProactivity", () => {
  it("aucun fait → null", () => {
    expect(evaluateProactivity(EMPTY, budget(), NOW)).toBeNull();
  });

  it("approbation stale > 2h → approval_stale high", () => {
    const d = evaluateProactivity({ ...EMPTY, staleApprovals: 2, oldestApprovalMinutes: 150 }, budget(), NOW);
    expect(d?.event.event).toBe("approval_stale");
    expect(d?.event.severity).toBe("high");
    expect(d?.spoken).toContain("2 actions");
  });

  it("approbation récente (< 2h) → null", () => {
    expect(evaluateProactivity({ ...EMPTY, staleApprovals: 1, oldestApprovalMinutes: 30 }, budget(), NOW)).toBeNull();
  });

  it("agenda < 30 min → agenda_soon", () => {
    const d = evaluateProactivity({ ...EMPTY, agendaInMinutes: 12 }, budget(), NOW);
    expect(d?.event.event).toBe("agenda_soon");
    expect(d?.spoken).toContain("12");
  });

  it("agenda > 30 min ou null → null", () => {
    expect(evaluateProactivity({ ...EMPTY, agendaInMinutes: 45 }, budget(), NOW)).toBeNull();
    expect(evaluateProactivity({ ...EMPTY, agendaInMinutes: null }, budget(), NOW)).toBeNull();
  });

  it("routine en échec → routine_failed", () => {
    const d = evaluateProactivity({ ...EMPTY, failedRoutines: 1 }, budget(), NOW);
    expect(d?.event.event).toBe("routine_failed");
  });

  it("budget 3/h épuisé → null même avec événement", () => {
    const s = { ...EMPTY, staleApprovals: 3, oldestApprovalMinutes: 300 };
    expect(evaluateProactivity(s, budget(PROACTIVE_LIMITS.maxPerHour), NOW)).toBeNull();
  });

  it("fenêtre glissante expirée → compteur reparti à zéro", () => {
    const s = { ...EMPTY, staleApprovals: 3, oldestApprovalMinutes: 300 };
    const old = budget(3, NOW - PROACTIVE_LIMITS.windowMs - 1);
    expect(evaluateProactivity(s, old, NOW)?.event.event).toBe("approval_stale");
  });

  it("priorité : approval_stale > agenda_soon > routine_failed", () => {
    const s = { ...EMPTY, staleApprovals: 1, oldestApprovalMinutes: 500, agendaInMinutes: 5, failedRoutines: 2 };
    expect(evaluateProactivity(s, budget(), NOW)?.event.event).toBe("approval_stale");
    const s2 = { ...EMPTY, agendaInMinutes: 5, failedRoutines: 2 };
    expect(evaluateProactivity(s2, budget(), NOW)?.event.event).toBe("agenda_soon");
  });

  it("déterministe", () => {
    const s = { ...EMPTY, failedRoutines: 1 };
    expect(evaluateProactivity(s, budget(), NOW)).toEqual(evaluateProactivity(s, budget(), NOW));
  });
});

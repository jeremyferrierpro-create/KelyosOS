import { describe, expect, it } from "vitest";
import { SpeechBudget, SPEECH_BUDGET_CONVERSATION, SPEECH_BUDGET_SYSTEM } from "./speech-budget";

describe("SpeechBudget (B3 — budget de parole)", () => {
  it("accepte les phrases tant que les deux bornes ne sont pas atteintes", () => {
    const b = new SpeechBudget({ maxSentences: 3, maxChars: 100 });
    expect(b.accept("Une.")).toBe(true);
    expect(b.accept("Deux.")).toBe(true);
    expect(b.accept("Trois.")).toBe(true);
    expect(b.exceeded).toBe(true);
    expect(b.accept("Quatre.")).toBe(false);
  });

  it("borne aussi par les caractères", () => {
    const b = new SpeechBudget({ maxSentences: 10, maxChars: 20 });
    expect(b.accept("a".repeat(25))).toBe(true); // chars=25 ≥ 20 → exceeded
    expect(b.accept("b".repeat(10))).toBe(false);
  });

  it("notice() n'est retournée qu'une seule fois", () => {
    const b = new SpeechBudget({ maxSentences: 1, maxChars: 500 });
    b.accept("Une phrase.");
    expect(b.accept("Deux.")).toBe(false);
    expect(b.notice()).toBeTruthy();
    expect(b.notice()).toBeNull();
  });

  it("reset() rend le budget neuf", () => {
    const b = new SpeechBudget({ maxSentences: 2, maxChars: 500 });
    b.accept("Une.");
    b.accept("Deux.");
    expect(b.exceeded).toBe(true);
    b.notice();
    b.reset();
    expect(b.accept("Deux.")).toBe(true);
    expect(b.exceeded).toBe(false);
    expect(b.notice()).toBeTruthy();
  });

  it("budgets par défaut : conversation bornée plus strictement que système", () => {
    expect(SPEECH_BUDGET_CONVERSATION.maxSentences).toBeLessThanOrEqual(SPEECH_BUDGET_SYSTEM.maxSentences);
    expect(SPEECH_BUDGET_CONVERSATION.maxChars).toBeLessThan(SPEECH_BUDGET_SYSTEM.maxChars);
    // ~37 s de parole max en conversation (15 car./s)
    expect(SPEECH_BUDGET_CONVERSATION.maxChars).toBeLessThanOrEqual(600);
  });
});

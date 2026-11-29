import { describe, expect, it } from "vitest";

import { DOC_BUDGETS, budgetFor, sectionBudget } from "./doc-budget";
import { MAX_DOC_CHARS } from "./errors";

describe("doc-budget (spec 079)", () => {
  it("chaque budget est borné : maxChars ≤ MAX_DOC_CHARS, timeout ≤ 240s", () => {
    for (const [kind, b] of Object.entries(DOC_BUDGETS)) {
      expect(b.maxChars, kind).toBeLessThanOrEqual(MAX_DOC_CHARS);
      expect(b.numPredict, kind).toBeGreaterThan(0);
      expect(b.timeoutMs, kind).toBeLessThanOrEqual(240_000);
      expect(b.maxSections, kind).toBeGreaterThan(0);
      expect(b.maxCalls, kind).toBeGreaterThan(0);
    }
  });

  it("budgetFor : retourne le budget de la famille", () => {
    expect(budgetFor("cdc-section").maxChars).toBe(MAX_DOC_CHARS);
    expect(budgetFor("coherence").numPredict).toBe(2048);
  });

  it("budgetFor : famille inconnue → erreur nommée", () => {
    expect(() => budgetFor("nope" as never)).toThrow(/Budget documentaire inconnu/);
  });

  it("sectionBudget : borné par le maxChars de la spec", () => {
    const b = sectionBudget(3_000);
    expect(b.maxChars).toBe(3_000);
    expect(b.numPredict).toBe(DOC_BUDGETS["cdc-section"].numPredict);
    const capped = sectionBudget(999_999);
    expect(capped.maxChars).toBe(MAX_DOC_CHARS);
  });
});

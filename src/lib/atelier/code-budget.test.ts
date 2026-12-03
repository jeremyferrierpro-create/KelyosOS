import { describe, expect, it } from "vitest";

import { CODE_BUDGETS, budgetForStage, budgetViolations, type CodeStageKey } from "./code-budget";
import { MAX_FILE_CHARS, MAX_PROJECT_FILES } from "./errors";

const STAGES: CodeStageKey[] = ["squelette", "donnees", "metier", "interface", "tests", "readme"];

describe("code-budget (spec 081)", () => {
  it("6 familles, chacune bornée sous les plafonds absolus", () => {
    expect(Object.keys(CODE_BUDGETS).sort()).toEqual([...STAGES].sort());
    for (const k of STAGES) {
      const b = budgetForStage(k);
      expect(b.maxFiles).toBeGreaterThan(0);
      expect(b.maxFiles).toBeLessThanOrEqual(MAX_PROJECT_FILES);
      expect(b.maxFileChars).toBeLessThanOrEqual(MAX_FILE_CHARS);
      expect(b.timeoutMs).toBeLessThanOrEqual(240_000);
      expect(b.maxLlmCalls).toBeGreaterThanOrEqual(0);
      expect(budgetViolations(k)).toEqual([]);
    }
  });

  it("appels LLM par famille : donnees 2 (docs), metier 1, interface 1 (repli design), reste 0", () => {
    expect(budgetForStage("donnees").maxLlmCalls).toBe(2);
    expect(budgetForStage("metier").maxLlmCalls).toBe(1);
    expect(budgetForStage("interface").maxLlmCalls).toBe(1);
    for (const k of ["squelette", "tests", "readme"] as CodeStageKey[]) {
      expect(budgetForStage(k).maxLlmCalls).toBe(0);
    }
  });

  it("budgetForStage inconnu → erreur nommée", () => {
    expect(() => budgetForStage("nope" as CodeStageKey)).toThrow(/inconnu/);
  });
});

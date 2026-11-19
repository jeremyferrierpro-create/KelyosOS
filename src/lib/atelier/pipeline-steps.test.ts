/**
 * specs/069 T006 — la liste des étapes est LE contrat : 6 clés ordonnées,
 * `isStepKey` borne la route, `nextStepAfter` pilote `stage`.
 */
import { describe, expect, it } from "vitest";
import { isStepKey, nextStepAfter, PIPELINE_STEPS } from "./pipeline-steps";

describe("PIPELINE_STEPS", () => {
  it("est exactement specify→deliver dans l'ordre du data-model", () => {
    expect([...PIPELINE_STEPS]).toEqual(["specify", "plan", "tasks", "generate", "verify", "deliver"]);
  });
});

describe("isStepKey", () => {
  it("accepte les 6 clés, refuse le reste", () => {
    for (const k of PIPELINE_STEPS) expect(isStepKey(k)).toBe(true);
    expect(isStepKey("brief")).toBe(false); // le brief est l'intrant, pas une étape
    expect(isStepKey("SPECIFY")).toBe(false);
    expect(isStepKey("")).toBe(false);
    expect(isStepKey(null)).toBe(false);
    expect(isStepKey(42)).toBe(false);
  });
});

describe("nextStepAfter", () => {
  it("enchaîne dans l'ordre et rend null après deliver", () => {
    expect(nextStepAfter("specify")).toBe("plan");
    expect(nextStepAfter("verify")).toBe("deliver");
    expect(nextStepAfter("deliver")).toBeNull();
  });
});

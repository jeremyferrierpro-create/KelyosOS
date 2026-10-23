import { describe, it, expect } from "vitest";
import { scanDwwmDirectory, queryDwwmKnowledge, BUILTIN_DWWM_COMPETENCIES } from "./scanner";

describe("DWWM Knowledge Scanner & Pipeline (Phase 3)", () => {
  it("should have all official DWWM competencies defined", () => {
    expect(BUILTIN_DWWM_COMPETENCIES.length).toBeGreaterThanOrEqual(10);

    const front = BUILTIN_DWWM_COMPETENCIES.filter((c) => c.activity === "AT1_FRONT");
    const back = BUILTIN_DWWM_COMPETENCIES.filter((c) => c.activity === "AT2_BACK");

    expect(front.length).toBe(5);
    expect(back.length).toBe(5);
  });

  it("should query DWWM rules by keyword correctly", () => {
    const a11yRules = queryDwwmKnowledge("RGAA accessibilite");
    expect(a11yRules.some((c) => c.code === "AT1-C5")).toBe(true);

    const dbRules = queryDwwmKnowledge("merise postgresql base");
    expect(dbRules.some((c) => c.code === "AT2-C1")).toBe(true);
  });

  it("should handle directory scan gracefully even if path does not exist", async () => {
    const result = await scanDwwmDirectory("D:\\FAKE_FORMATION_PATH_NON_EXISTENT");
    expect(result.isAccessible).toBe(false);
    expect(result.indexedCompetencies.length).toBe(BUILTIN_DWWM_COMPETENCIES.length);
  });
});

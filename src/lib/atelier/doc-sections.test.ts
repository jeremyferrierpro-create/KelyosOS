import { describe, expect, it } from "vitest";

import { CDC_PLAN, MAX_SECTIONS, planForDoc, sectionPath } from "./doc-sections";

describe("doc-sections (spec 079)", () => {
  it("CDC_PLAN : 10-20 sections ordonnées, bornes min ≤ max, maxChars borné", () => {
    expect(CDC_PLAN.skeleton.length).toBeGreaterThanOrEqual(10);
    expect(CDC_PLAN.skeleton.length).toBeLessThanOrEqual(MAX_SECTIONS);
    for (const s of CDC_PLAN.skeleton) {
      expect(s.key).toMatch(/^[a-z0-9-]+$/);
      expect(s.brief.length).toBeLessThanOrEqual(500);
      expect(s.minChars).toBeLessThanOrEqual(s.maxChars);
      expect(s.maxChars).toBeLessThanOrEqual(60_000);
    }
    // clés uniques et ordre stable
    const keys = CDC_PLAN.skeleton.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("planForDoc : CDC → plan, autres docs → null (mono-passe)", () => {
    expect(planForDoc("docs/cdc.md")).toBe(CDC_PLAN);
    expect(planForDoc("docs/planning.md")).toBeNull();
    expect(planForDoc("docs/spec.md")).toBeNull();
    expect(planForDoc("README.md")).toBeNull();
  });

  it("coherenceChecks : ≥3 questions de relecture", () => {
    expect(CDC_PLAN.coherenceChecks.length).toBeGreaterThanOrEqual(3);
  });

  it("sectionPath : chemin interne .engine borné et unique par section", () => {
    const p = sectionPath("docs/cdc.md", "vision");
    expect(p).toBe("docs/.engine/cdc/sec-vision.md");
    expect(sectionPath("docs/cdc.md", "perimetre")).not.toBe(p);
  });
});

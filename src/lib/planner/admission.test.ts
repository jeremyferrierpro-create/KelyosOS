import { describe, it, expect } from "vitest";
import { extractCandidateSteps, admitPlan } from "./admission";
import type { PlanStep } from "./types";

const ADMISSIBLE = new Set(["system.info", "project.analyze", "file.write"]);

function step(partial: Partial<PlanStep> & { id: string; tool: string }): PlanStep {
  return { args: {}, dependsOn: [], ...partial };
}

describe("extractCandidateSteps", () => {
  it("accepte un objet { steps: [...] }", () => {
    const out = extractCandidateSteps({ steps: [{ id: "s1", tool: "system.info" }] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "s1", tool: "system.info", args: {}, dependsOn: [] });
  });

  it("accepte un tableau nu", () => {
    const out = extractCandidateSteps([{ id: "a", tool: "x", dependsOn: ["b"] }]);
    expect(out).toHaveLength(1);
    expect(out[0].dependsOn).toEqual(["b"]);
  });

  it("jette les étapes sans id ni tool, et le junk non-array", () => {
    expect(extractCandidateSteps(null)).toEqual([]);
    expect(extractCandidateSteps("pas du json")).toEqual([]);
    const out = extractCandidateSteps({ steps: [{ id: "", tool: "x" }, { tool: "y" }, { id: "s3", tool: "ok" }] });
    expect(out.map((s) => s.id)).toEqual(["s3"]);
  });
});

describe("admitPlan — fail-closed", () => {
  it("admet un plan d'outils enregistrés chaînés", () => {
    const steps = [
      step({ id: "s1", tool: "system.info" }),
      step({ id: "s2", tool: "project.analyze", dependsOn: ["s1"] }),
    ];
    const r = admitPlan(steps, ADMISSIBLE, 8);
    expect(r.ok).toBe(true);
    expect(r.steps).toHaveLength(2);
    expect(r.rejectedTools).toEqual([]);
  });

  it("rejette en bloc si un outil est inconnu (outil fantôme)", () => {
    const steps = [
      step({ id: "s1", tool: "system.info" }),
      step({ id: "s2", tool: "web_search", dependsOn: ["s1"] }),
    ];
    const r = admitPlan(steps, ADMISSIBLE, 8);
    expect(r.ok).toBe(false);
    expect(r.steps).toEqual([]);
    expect(r.rejectedTools).toEqual(["web_search"]);
    expect(r.issues.some((i) => i.code === "UNKNOWN_TOOL")).toBe(true);
  });

  it("rejette un plan vide", () => {
    const r = admitPlan([], ADMISSIBLE, 8);
    expect(r.ok).toBe(false);
    expect(r.issues[0].code).toBe("INVALID_STRUCTURE");
  });

  it("rejette au-delà du plafond d'étapes (TOO_MANY_STEPS)", () => {
    const steps = [step({ id: "s1", tool: "system.info" }), step({ id: "s2", tool: "project.analyze", dependsOn: ["s1"] })];
    const r = admitPlan(steps, ADMISSIBLE, 1);
    expect(r.ok).toBe(false);
    expect(r.issues.some((i) => i.code === "TOO_MANY_STEPS")).toBe(true);
  });

  it("rejette une dépendance inconnue (structure)", () => {
    const steps = [step({ id: "s1", tool: "system.info", dependsOn: ["ghost"] })];
    const r = admitPlan(steps, ADMISSIBLE, 8);
    expect(r.ok).toBe(false);
    expect(r.issues[0].code).toBe("INVALID_STRUCTURE");
  });

  it("image_gen est refusé comme tout outil hors registre", () => {
    const r = admitPlan([step({ id: "s1", tool: "image_gen" })], ADMISSIBLE, 8);
    expect(r.ok).toBe(false);
    expect(r.rejectedTools).toContain("image_gen");
  });
});

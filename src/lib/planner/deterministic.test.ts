import { describe, it, expect } from "vitest";
import { buildDeterministicPlan } from "./deterministic";
import type { AdmissibleTool, PlanLimits } from "./types";

const LIMITS: PlanLimits = { maxSteps: 8, stepTimeoutMs: 15000, missionTimeoutMs: 40000 };

const TOOLS: AdmissibleTool[] = [
  { id: "system.info", description: "infos runtime", risk: "low", readOnly: true },
  { id: "project.analyze", description: "analyse projet", risk: "low", readOnly: true },
  { id: "file.write", description: "écriture fichier", risk: "high", readOnly: false },
  { id: "code.execute", description: "exécution JS", risk: "high", readOnly: false },
];

describe("buildDeterministicPlan — repli gouverné étiqueté", () => {
  it("n'utilise QUE des outils lecture seule / risque faible", () => {
    const plan = buildDeterministicPlan(TOOLS, LIMITS);
    expect(plan.origin).toBe("deterministic-fallback");
    expect(plan.steps.length).toBeGreaterThan(0);
    const writeTools = plan.steps.filter((s) => s.tool === "file.write" || s.tool === "code.execute");
    expect(writeTools).toHaveLength(0);
    expect(plan.steps.every((s) => ["system.info", "project.analyze"].includes(s.tool))).toBe(true);
  });

  it("enchaîne les étapes par dependsOn et respecte le plafond", () => {
    const plan = buildDeterministicPlan(TOOLS, LIMITS);
    expect(plan.steps.length).toBeLessThanOrEqual(2);
    expect(plan.steps[0].dependsOn).toEqual([]);
    if (plan.steps.length === 2) expect(plan.steps[1].dependsOn).toEqual(["s1"]);
  });

  it("ne propose rien si aucun outil lecture seule", () => {
    const plan = buildDeterministicPlan([TOOLS[2]], LIMITS); // file.write only
    expect(plan.steps).toEqual([]);
  });

  it("rationale mentionne le repli (jamais une décision LLM)", () => {
    const plan = buildDeterministicPlan(TOOLS, LIMITS, "cerveau indisponible");
    expect(plan.rationale).toMatch(/Repli déterministe/);
    expect(plan.rationale).toContain("cerveau indisponible");
  });
});

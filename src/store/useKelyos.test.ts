import { describe, it, expect, beforeEach } from "vitest";
import { useKelyos } from "./useKelyos";

describe("useKelyos Store - Mission Artifact Integrity (P0 Fix)", () => {
  beforeEach(() => {
    // Reset initial state
    useKelyos.setState({
      files: [],
      missions: [],
      activeMissionId: null,
    });
  });

  it("should create full artifact without empty sections when mission completes", async () => {
    const store = useKelyos.getState();
    const result = await store.runMission("Research and design a web dashboard");

    expect(result).toBeDefined();

    const files = useKelyos.getState().files;
    expect(files.length).toBeGreaterThan(0);

    const reportFile = files.find((f) => f.name.endsWith(".md"));
    expect(reportFile).toBeDefined();

    const content = reportFile!.content;
    expect(content).not.toBe("");
    expect(content).toContain("# Research and design a web dashboard");

    // Vérifier que chaque sous-titre d'agent est suivi d'un texte non vide
    expect(content).toContain("## Atlas —");
    expect(content).toContain("## Iris —");
    expect(content).toContain("## Sage —");
    expect(content).toContain("## Echo —");

    // Aucune section ne doit être vide (pas de saut de ligne immédiat vers une autre section)
    expect(content).not.toMatch(/## [^\n]+\n\n## /);
  });
});

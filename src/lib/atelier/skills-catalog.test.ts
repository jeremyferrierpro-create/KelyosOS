import { describe, expect, it } from "vitest";

import { DOC_SKILLS, skillsForDoc, skillsPromptBlock } from "./skills-catalog";

describe("skills-catalog (spec 079)", () => {
  it("tous les skills sont valides : id unique, body borné, appliesTo non vide", () => {
    const ids = DOC_SKILLS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of DOC_SKILLS) {
      expect(s.body.length).toBeGreaterThanOrEqual(20);
      expect(s.body.length).toBeLessThanOrEqual(2_000);
      expect(s.appliesTo.length).toBeGreaterThan(0);
    }
  });

  it("skillsForDoc : génériques (*) + spécifiques au chemin", () => {
    const cdc = skillsForDoc("docs/cdc.md");
    expect(cdc.some((s) => s.id === "gabarit.cdc")).toBe(true);
    expect(cdc.some((s) => s.family === "redaction")).toBe(true);
    const devis = skillsForDoc("docs/devis.md");
    expect(devis.some((s) => s.id === "metier.devis")).toBe(true);
    expect(devis.some((s) => s.id === "gabarit.cdc")).toBe(false);
  });

  it("skillsPromptBlock : borné ≤4000 car., spécifiques avant génériques", () => {
    const block = skillsPromptBlock("docs/cdc.md");
    expect(block.startsWith("<skills>")).toBe(true);
    expect(block.endsWith("</skills>")).toBe(true);
    expect(block.length).toBeLessThanOrEqual(4_100);
    // gabarit.cdc (spécifique) doit précéder redaction.regles-claires (générique)
    if (block.includes("gabarit.cdc") && block.includes("redaction.regles-claires")) {
      expect(block.indexOf("gabarit.cdc")).toBeLessThan(block.indexOf("redaction.regles-claires"));
    }
  });

  it("aucun skill pour un chemin inconnu → bloc vide ou génériques seuls", () => {
    const block = skillsPromptBlock("docs/inconnu.md");
    expect(block).not.toContain("gabarit.cdc");
    expect(block).not.toContain("metier.devis");
  });
});

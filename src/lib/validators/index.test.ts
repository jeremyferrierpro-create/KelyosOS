import { describe, it, expect } from "vitest";
import { ProjectCreateSchema, MissionCreateSchema, ArtifactSaveSchema } from "./index";

describe("Zod Validators (Phase 2)", () => {
  it("should validate a correct project payload", () => {
    const valid = ProjectCreateSchema.safeParse({
      name: "Refonte Site Client",
      clientName: "Acme Corp",
      status: "in_progress",
    });
    expect(valid.success).toBe(true);
  });

  it("should reject an artifact with empty content (P0 bug prevention)", () => {
    const invalid = ArtifactSaveSchema.safeParse({
      title: "Rapport de Mission",
      content: "", // contenu vide interdit !
      type: "doc",
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues[0].message).toContain("ne peut pas être vide");
    }
  });

  it("should validate a complete artifact payload", () => {
    const valid = ArtifactSaveSchema.safeParse({
      title: "Architecture Backend",
      type: "spec",
      content: "# Architecture\n\nSchéma Drizzle complet et vérifié.",
      version: 1,
      metadata: { authorAgent: "Atlas" },
    });
    expect(valid.success).toBe(true);
  });
});

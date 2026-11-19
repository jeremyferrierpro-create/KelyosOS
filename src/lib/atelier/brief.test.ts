/**
 * specs/069 T007 — le brief est l'unique intrant : chaque borne est
 * vérifiée, `constraints` est le seul optionnel, et le slug est stable.
 */
import { describe, expect, it } from "vitest";
import { briefSchema, slugifyProjectName } from "./brief";

const VALID = {
  idea: "Un site vitrine pour un salon de coiffure en centre-ville.",
  domain: "Coiffure",
  style: "Épuré et chaleureux",
  colors: "Noir profond, or, blanc cassé",
  goal: "Prendre des rendez-vous en ligne sans application mobile.",
};

describe("briefSchema", () => {
  it("accepte un brief minimal valide et normalise constraints à ''", () => {
    const out = briefSchema.parse(VALID);
    expect(out.idea).toContain("vitrine");
    expect(out.constraints).toBe("");
  });

  it("refuse une idée sous 20 caractères et un domaine sous 2", () => {
    expect(briefSchema.safeParse({ ...VALID, idea: "trop court" }).success).toBe(false);
    expect(briefSchema.safeParse({ ...VALID, domain: "a" }).success).toBe(false);
    expect(briefSchema.safeParse({ ...VALID, idea: "x".repeat(2001) }).success).toBe(false);
    expect(briefSchema.safeParse({ ...VALID, goal: "court" }).success).toBe(false);
  });

  it("accepte constraints jusqu'à 1000 et refuse au-delà", () => {
    expect(briefSchema.safeParse({ ...VALID, constraints: "y".repeat(1000) }).success).toBe(true);
    expect(briefSchema.safeParse({ ...VALID, constraints: "y".repeat(1001) }).success).toBe(false);
  });

  it("ignore les champs inconnus (zod strip : le brief persisté ne porte que le contrat)", () => {
    const out = briefSchema.parse({ ...VALID, admin: true });
    expect("admin" in out).toBe(false);
    expect(Object.keys(out).sort()).toEqual(["colors", "constraints", "domain", "goal", "idea", "style"]);
  });
});

describe("slugifyProjectName", () => {
  it("normalise accents, casse et espaces", () => {
    expect(slugifyProjectName("Site Vitrine Coiffure Élite")).toBe("site-vitrine-coiffure-elite");
  });
  it("tombe sur 'projet' pour un nom sans caractère slugifiable", () => {
    expect(slugifyProjectName("!!!")).toBe("projet");
  });
});

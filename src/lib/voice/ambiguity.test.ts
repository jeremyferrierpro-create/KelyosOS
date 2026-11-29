import { describe, expect, it } from "vitest";
import { parseAmbiguityError, resolveAmbiguity } from "./ambiguity";

describe("resolveAmbiguity (specs/072 FR-005)", () => {
  const coabs = ["Coab", "Coab2", "Coab Production"];

  it("liste vide → none", () => {
    expect(resolveAmbiguity([], "coab2")).toEqual({ kind: "none" });
  });

  it("un seul candidat + réponse affirmative → resolved", () => {
    expect(resolveAmbiguity(["Coab"], "oui")).toEqual({ kind: "resolved", value: "Coab" });
  });

  it("« le premier » → index 0", () => {
    expect(resolveAmbiguity(coabs, "le premier")).toEqual({ kind: "resolved", value: "Coab" });
  });

  it("« la deuxième » → index 1", () => {
    expect(resolveAmbiguity(coabs, "la deuxième")).toEqual({ kind: "resolved", value: "Coab2" });
  });

  it("match exact insensible casse/diacritiques", () => {
    expect(resolveAmbiguity(coabs, "COAB2")).toEqual({ kind: "resolved", value: "Coab2" });
    expect(resolveAmbiguity(["Café Central"], "cafe central")).toEqual({ kind: "resolved", value: "Café Central" });
  });

  it("candidat cité dans une phrase → resolved", () => {
    expect(resolveAmbiguity(coabs, "prends coab2")).toEqual({ kind: "resolved", value: "Coab2" });
  });

  it("réponse hors sujet → clarify avec noms réels", () => {
    const r = resolveAmbiguity(coabs, "peu importe");
    expect(r.kind).toBe("clarify");
    if (r.kind === "clarify") {
      expect(r.candidates).toEqual(coabs);
      expect(r.prompt).toContain("Coab");
      expect(r.prompt).toContain("Coab2");
    }
  });

  it("« non » sur un seul candidat → none (abandon honnête)", () => {
    expect(resolveAmbiguity(["Coab"], "non")).toEqual({ kind: "none" });
  });
});

describe("parseAmbiguityError", () => {
  it("extrait les noms d'un message « Plusieurs projets… »", () => {
    const msg = 'Plusieurs projets correspondent à « coab » : Coab, Coab2, Coab Production. Précisez le nom.';
    expect(parseAmbiguityError(msg)).toEqual(["Coab", "Coab2", "Coab Production"]);
  });

  it("message non ambigu → []", () => {
    expect(parseAmbiguityError("Aucun projet ne correspond")).toEqual([]);
    expect(parseAmbiguityError(undefined)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { extractObservation, OBSERVE_THRESHOLD } from "./observation";

describe("observation — corrections détectées (FR-014)", () => {
  it("extrait « non, je voulais dire … »", () => {
    const o = extractObservation("Non, je voulais dire que mon associé s'appelle Paul.");
    expect(o?.fact).toContain("associé");
    expect(o?.category).toBe("fait");
  });

  it("extrait « je t'ai déjà dit … »", () => {
    const o = extractObservation("Je t'ai déjà dit que le projet X est prioritaire.");
    expect(o?.fact).toContain("prioritaire");
  });

  it("extrait « corrige : … »", () => {
    const o = extractObservation("Corrige : le client s'appelle Martin.");
    expect(o?.fact).toContain("Martin");
  });

  it("catégorie preference sur marqueur de préférence", () => {
    const o = extractObservation("Non, je préfère les réponses courtes.");
    expect(o?.category).toBe("preference");
  });

  it("ne déclenche JAMAIS sur une phrase ordinaire", () => {
    for (const s of [
      "Bonjour Kelyos",
      "Quel temps fait-il ?",
      "En fait c'est normal",
      "Lis mes mails",
      "non",
      "Merci beaucoup",
    ]) {
      expect(extractObservation(s), s).toBeNull();
    }
  });

  it("borne le fait extrait", () => {
    const o = extractObservation(`Corrige : ${"x".repeat(900)}`);
    expect(o!.fact.length).toBeLessThanOrEqual(500);
  });

  it("seuil de proposition documenté", () => {
    expect(OBSERVE_THRESHOLD).toBe(2);
  });
});

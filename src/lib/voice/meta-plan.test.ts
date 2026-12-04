import { describe, expect, it } from "vitest";
import { detectMultiStep, splitVoiceSteps } from "./meta-plan";

describe("detectMultiStep", () => {
  it("détecte une suite d'actions reliée par « puis »", () => {
    expect(detectMultiStep("Ouvre le CRM puis crée une note")).toBe(true);
  });

  it("détecte « ensuite » / « après » / « d'abord »", () => {
    expect(detectMultiStep("D'abord lis mes mails ensuite réponds au premier")).toBe(true);
    expect(detectMultiStep("Crée un projet et après envoie le récap")).toBe(true);
  });

  it("rejette les questions et demandes simples", () => {
    expect(detectMultiStep("Quelle est la météo demain ?")).toBe(false);
    expect(detectMultiStep("Ouvre le CRM")).toBe(false);
    expect(detectMultiStep("Raconte-moi une blague")).toBe(false);
  });

  it("rejette un « et » simple sans connecteur temporel", () => {
    expect(detectMultiStep("Ouvre le CRM et la messagerie")).toBe(false);
  });
});

describe("splitVoiceSteps", () => {
  it("découpe en sous-buts ordonnés, connecteurs retirés", () => {
    expect(splitVoiceSteps("Ouvre le CRM puis crée une note")).toEqual([
      "Ouvre le CRM",
      "crée une note",
    ]);
  });

  it("fusionne les fragments trop courts au précédent", () => {
    const steps = splitVoiceSteps("D'abord lis mes mails ensuite réponds au premier");
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps.every((s) => s.length >= 4)).toBe(true);
  });

  it("borne à 4 étapes et ignore les vides", () => {
    const steps = splitVoiceSteps("un puis deux ensuite trois après quatre puis cinq");
    expect(steps.length).toBeLessThanOrEqual(4);
  });

  it("texte sans connecteur → une seule étape", () => {
    expect(splitVoiceSteps("ouvre juste le CRM")).toEqual(["ouvre juste le CRM"]);
  });
});

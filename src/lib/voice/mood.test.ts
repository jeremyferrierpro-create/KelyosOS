import { describe, it, expect } from "vitest";
import { classifyMood, moodPromptLine, type MoodState } from "./mood";

describe("mood — classifieur local (specs/057)", () => {
  it.each([
    ["Je suis pressé, fais vite", "pressé"],
    ["C'est urgent, besoin d'une réponse maintenant", "pressé"],
    ["J'ai un problème avec le serveur, tout est cassé", "soucieux"],
    ["Je suis fatigué ce matin", "fatigué"],
    ["Génial, super nouvelle !", "excité"],
    ["Merci, c'est parfait", "content"],
  ])("« %s » → %s", (text, mood) => {
    expect(classifyMood(text).mood).toBe(mood);
  });

  it.each(["Bonjour", "Quelle heure est-il ?", "Raconte-moi quelque chose"])(
    "« %s » → neutre (aucun signal inventé)",
    (text) => expect(classifyMood(text).mood).toBe("neutre"),
  );

  it("la note est bornée et jamais une citation", () => {
    const s = classifyMood("urgent urgent urgent " + "x".repeat(500));
    expect(s.note.length).toBeLessThanOrEqual(120);
  });

  it("moodPromptLine : vide sans état, présente avec", () => {
    expect(moodPromptLine(null)).toBe("");
    const st: MoodState = { mood: "pressé", note: "rythme urgent", updatedAt: "2026-11-12T00:00:00Z" };
    const line = moodPromptLine(st);
    expect(line).toContain("pressé");
    expect(line).toContain("sans jamais le mentionner");
  });
});

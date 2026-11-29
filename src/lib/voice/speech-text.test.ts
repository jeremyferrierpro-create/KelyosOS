import { describe, expect, it } from "vitest";
import { oralizeForSpeech } from "./speech-text";

describe("oralizeForSpeech", () => {
  it("texte brut inchangé (aux espaces de bord)", () => {
    expect(oralizeForSpeech("Bonjour, comment allez-vous ?")).toBe("Bonjour, comment allez-vous ?");
  });

  it("markdown gras/italique retiré, contenu gardé", () => {
    expect(oralizeForSpeech("Voici **les résultats** et *la suite*")).toBe("Voici les résultats et la suite");
  });

  it("titres et puces deviennent phrase continue", () => {
    const out = oralizeForSpeech("## Titre\n- premier point\n- second point");
    expect(out).not.toMatch(/[#*-]/);
    expect(out).toContain("premier point");
    expect(out).toContain("second point");
  });

  it("lien [texte](url) → texte seul ; URL nue → « lien »", () => {
    expect(oralizeForSpeech("Voir [la doc](https://x.fr) et https://y.fr")).toBe("Voir la doc et lien");
  });

  it("bloc de code retiré", () => {
    expect(oralizeForSpeech("Voici le code : ```ts\nfoo()\n``` terminé")).not.toContain("foo()");
  });

  it("tableau markdown → texte lisible", () => {
    const out = oralizeForSpeech("| a | b |\n|---|---|");
    expect(out).not.toContain("|");
  });

  it("déterministe", () => {
    const s = "**Gras** et [lien](http://x) ?";
    expect(oralizeForSpeech(s)).toBe(oralizeForSpeech(s));
  });
});

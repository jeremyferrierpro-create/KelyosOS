import { describe, expect, it } from "vitest";
import { resolveLocal, resoudreMath, resoudreConversion, resoudreTraduction, resoudreFrancais } from "./resolvers";

describe("resolveLocal — cascade", () => {
  it("répond aux salutations sans LLM", () => {
    const now = new Date("2026-11-14T09:00:00");
    expect(resolveLocal("bonjour kelyos", { userName: "Jérémy", now })).toMatch(/bonjour,? Jérémy/i);
    expect(resolveLocal("merci", { userName: "Jérémy", now })).toMatch(/plaisir|prie/i);
  });

  it("heure et date locales", () => {
    const now = new Date("2026-11-14T15:30:00");
    expect(resolveLocal("quelle heure est-il", { now })).toContain("15:30");
    expect(resolveLocal("quel jour sommes-nous", { now })).toContain("2026");
  });

  it("retourne null pour une vraie question (→ LLM)", () => {
    expect(resolveLocal("quel est le chiffre d'affaires du client Dupont")).toBeNull();
    expect(resolveLocal("ouvre l'application facturation")).toBeNull();
  });
});

describe("resoudreMath — évaluateur borné", () => {
  it("calcule + - * / ** et parenthèses", () => {
    expect(resoudreMath("combien font 12 plus 8")).toContain("20");
    expect(resoudreMath("calcule 3 fois 4 plus 2")).toContain("14");
    expect(resoudreMath("(10 + 5) divisé par 3")).toContain("5");
    expect(resoudreMath("2 puissance 10")).toContain("1024");
  });

  it("gère racine carrée", () => {
    expect(resoudreMath("racine carrée de 81")).toContain("9");
  });

  it("refuse l'injection et le non-math", () => {
    expect(resoudreMath("__import__('os').system('rm -rf /')")).toBeNull();
    expect(resoudreMath("bonjour comment vas-tu")).toBeNull();
    expect(resoudreMath("1/0")).toBeNull();
  });
});

describe("resoudreConversion", () => {
  it("km ↔ miles, °C ↔ °F, EUR ↔ USD, kg ↔ lb", () => {
    expect(resoudreConversion("100 km en miles")).toContain("62.14");
    expect(resoudreConversion("20 degrés celsius en fahrenheit")).toContain("68");
    expect(resoudreConversion("100 euros en dollars")).toContain("108");
    expect(resoudreConversion("5 kg en livres")).toContain("11.02");
  });

  it("null hors conversions", () => {
    expect(resoudreConversion("quelle heure est-il")).toBeNull();
  });
});

describe("resoudreFrancais / resoudreTraduction", () => {
  it("définitions et conjugaison", () => {
    expect(resoudreFrancais("définition de intelligence artificielle")).toContain("Ensemble de théories");
    expect(resoudreFrancais("conjugue être")).toContain("Je suis");
  });

  it("traduction mots courants", () => {
    expect(resoudreTraduction("traduis chat en anglais")).toContain("cat");
    expect(resoudreTraduction("comment dit-on maison en espagnol")).toContain("casa");
    expect(resoudreTraduction("quel temps fait-il")).toBeNull();
  });
});

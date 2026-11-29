import { describe, expect, it } from "vitest";

import { resolveTokens, isValidHex, deriveHover } from "./design-tokens";
import type { UiUxDesignResult } from "./uiux/search";
import type { Brief } from "./brief";

const brief = (over: Partial<Brief> = {}): Brief => ({
  idea: "Application de gestion pour une salle de sport associative",
  domain: "sport",
  style: "sobre professionnel",
  colors: "bleu marine et blanc",
  goal: "Gérer les réservations des adhérents",
  constraints: "",
  ...over,
});

const catalogue = (over: Partial<UiUxDesignResult> = {}): UiUxDesignResult => ({
  style: { dataset: "styles", id: "Minimalism & Swiss Style", score: 5, fields: {} },
  palette: {
    dataset: "colors", id: "SaaS (General)", score: 4,
    fields: { Primary: "#2563EB", Secondary: "#3B82F6", Accent: "#EA580C", Background: "#F8FAFC", Foreground: "#1E293B", Card: "#FFFFFF", "Muted Foreground": "#475569", Border: "#E2E8F0", Destructive: "#DC2626" },
  },
  type: { dataset: "typography", id: "Pairing A", score: 3, fields: { "Heading Font": "Inter", "Body Font": "Inter" } },
  rules: [],
  ...over,
});

describe("design-tokens (spec 080)", () => {
  it("isValidHex : #rgb et #rrggbb seulement", () => {
    expect(isValidHex("#fff")).toBe(true);
    expect(isValidHex("#2563EB")).toBe(true);
    expect(isValidHex("bleu")).toBe(false);
    expect(isValidHex("#12345")).toBe(false);
  });

  it("deriveHover : assombrit de façon déterministe", () => {
    expect(deriveHover("#2563EB")).toBe("#1f54c8");
    expect(deriveHover("#ffffff")).toBe("#d9d9d9");
    expect(deriveHover("pas-hex")).toBe("pas-hex");
  });

  it("brief avec hex → paletteSource brief-hex, couleurs valides", () => {
    const t = resolveTokens(brief({ colors: "#112233 et #445566" }), null);
    expect(t).not.toBeNull();
    expect(t!.paletteSource).toBe("brief-hex");
    expect(t!.colors.primary).toBe("#112233");
    expect(isValidHex(t!.colors.primaryHover)).toBe(true);
    expect(isValidHex(t!.colors.surface)).toBe(true);
  });

  it("sans hex mais catalogue → paletteSource catalogue, champs mappés", () => {
    const t = resolveTokens(brief(), catalogue());
    expect(t).not.toBeNull();
    expect(t!.paletteSource).toBe("catalogue");
    expect(t!.colors.primary).toBe("#2563eb");
    expect(t!.colors.surface).toBe("#f8fafc");
    expect(t!.colors.danger).toBe("#dc2626");
    expect(t!.catalogueIds).toContain("SaaS (General)");
    expect(t!.fonts.sans).toContain("Inter");
  });

  it("ni hex ni catalogue → null (repli LLM à la charge de l'appelant)", () => {
    expect(resolveTokens(brief(), null)).toBeNull();
    expect(resolveTokens(brief(), catalogue({ palette: undefined }))).toBeNull();
  });

  it("couleur catalogue invalide → null honnête, pas de fallback inventé", () => {
    const bad = catalogue();
    bad.palette!.fields["Primary"] = "bleu marine";
    expect(resolveTokens(brief(), bad)).toBeNull();
  });
});

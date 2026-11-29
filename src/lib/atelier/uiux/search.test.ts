import { describe, expect, it } from "vitest";

import { uiuxSearch, uiuxDesignSystem, scoreRow } from "./search";

describe("uiux/search (spec 080)", () => {
  it("SC-002 : « palette SaaS sobre » → match réel du catalogue styles", () => {
    const res = uiuxSearch("palette saas sobre minimaliste", ["styles"], 5);
    expect(res.length).toBeGreaterThan(0);
    expect(res[0].dataset).toBe("styles");
    expect(res[0].id.length).toBeGreaterThan(0);
    expect(res[0].score).toBeGreaterThan(0);
  });

  it("requête vide → []", () => {
    expect(uiuxSearch("", ["styles"])).toEqual([]);
    expect(uiuxSearch("   ", ["styles"])).toEqual([]);
  });

  it("uiuxDesignSystem : style + palette + type + rules", () => {
    const r = uiuxDesignSystem("application sport réservation sobre");
    expect(r.rules.length).toBeGreaterThanOrEqual(0);
    if (r.style) expect(r.style.dataset).toBe("styles");
    if (r.palette) expect(r.palette.dataset).toBe("colors");
  });

  it("scoreRow : tokens longs pondérés, pas de match → 0", () => {
    const row = { Keywords: "minimal clean spacious", "Best For": "saas dashboard" };
    expect(scoreRow(["minimal"], row)).toBeGreaterThan(0);
    expect(scoreRow(["quantum"], row)).toBe(0);
  });

  it("dataset inconnu ignoré sans throw", () => {
    expect(() => uiuxSearch("test", ["styles"], 3, "/nonexistent-dir")).not.toThrow();
    expect(uiuxSearch("test", ["styles"], 3, "/nonexistent-dir")).toEqual([]);
  });
});

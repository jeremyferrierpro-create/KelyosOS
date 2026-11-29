import { describe, expect, it } from "vitest";

import { clampRange, isLocalDate, localDateString } from "./dates";

describe("localDateString", () => {
  it("rend la date LOCALE, pas UTC", () => {
    // 2026-01-15T23:30:00Z = 16/01 en UTC+1 → doit rester le 15 en local négatif ou 16…
    // On vérifie la forme et la cohérence avec getFullYear/getMonth/getDate.
    const d = new Date(2026, 0, 15, 10, 30); // local
    expect(localDateString(d)).toBe("2026-01-15");
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(localDateString(d)).toBe(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  });
});

describe("isLocalDate", () => {
  it("accepte YYYY-MM-DD valide", () => {
    expect(isLocalDate("2026-01-15")).toBe(true);
    expect(isLocalDate("2026-13-40")).toBe(false);
    expect(isLocalDate("15/01/2026")).toBe(false);
    expect(isLocalDate(42)).toBe(false);
  });
});

describe("clampRange", () => {
  it("inverse from/to si nécessaire", () => {
    const r = clampRange("2026-02-10", "2026-02-01");
    expect(r.from <= r.to).toBe(true);
  });
  it("borne la fenêtre à 62 jours", () => {
    const r = clampRange("2020-01-01", "2026-01-01");
    const span = Math.round((Date.parse(`${r.to}T00:00:00`) - Date.parse(`${r.from}T00:00:00`)) / 86_400_000);
    expect(span).toBeLessThanOrEqual(62);
  });
  it("rejette les dates invalides → aujourd'hui", () => {
    const r = clampRange("nope", undefined);
    expect(r.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.from).toBe(r.to);
  });
});

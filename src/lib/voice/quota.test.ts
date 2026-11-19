import { describe, expect, it } from "vitest";
import { QuotaManager, isQuotaError } from "./quota";

describe("QuotaManager", () => {
  it("provider disponible par défaut", () => {
    const q = new QuotaManager(() => 1000);
    expect(q.isAvailable("ollama")).toBe(true);
    expect(q.remainingCooldown("ollama")).toBe(0);
  });

  it("quota dépassé → cooldown, indisponible pendant, revient après", () => {
    let now = 0;
    const q = new QuotaManager(() => now);
    q.markQuotaExceeded("gemini");
    expect(q.isAvailable("gemini")).toBe(false);
    expect(q.remainingCooldown("gemini")).toBe(60_000);
    now = 60_001;
    expect(q.isAvailable("gemini")).toBe(true);
  });

  it("cooldown exponentiel plafonné à 15 min", () => {
    let now = 0;
    const q = new QuotaManager(() => now);
    q.markQuotaExceeded("groq"); // 60s
    now += 60_001;
    q.markQuotaExceeded("groq"); // 120s
    expect(q.remainingCooldown("groq")).toBe(120_000);
    // strikes accumulés → plafond
    for (let i = 0; i < 10; i++) { now += 1_000_000; q.markQuotaExceeded("groq"); }
    expect(q.remainingCooldown("groq")).toBeLessThanOrEqual(15 * 60_000);
  });

  it("succès remet les strikes à zéro", () => {
    let now = 0;
    const q = new QuotaManager(() => now);
    q.markQuotaExceeded("xai");
    now += 60_001;
    q.markSuccess("xai");
    q.markQuotaExceeded("xai");
    expect(q.remainingCooldown("xai")).toBe(60_000); // pas 120s
  });

  it("nextAvailable respecte l'ordre de préférence", () => {
    const q = new QuotaManager(() => 0);
    q.markQuotaExceeded("ollama");
    const order = ["local", "ollama", "gemini", "serpapi"] as const;
    expect(q.nextAvailable(order)).toEqual(["local", "gemini", "serpapi"]);
  });
});

describe("isQuotaError", () => {
  it("reconnaît les signatures quota", () => {
    expect(isQuotaError(new Error("429 Too Many Requests"))).toBe(true);
    expect(isQuotaError(new Error("quota exceeded"))).toBe(true);
    expect(isQuotaError(new Error("RESOURCE_EXHAUSTED"))).toBe(true);
    expect(isQuotaError(new Error("connexion refusée"))).toBe(false);
  });
});

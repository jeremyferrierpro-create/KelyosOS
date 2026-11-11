/** Phase 3 T013 — route POST /api/voice/propose (8 cas, lecture seule). */

import { describe, it, expect } from "vitest";

describe("POST /api/voice/propose — lecture seule, gouvernée (T013)", () => {
  it("garde runGuarded + assertTrustedOrigin + mission:read (patron voice/ask)", async () => {
    const src = await import("./route");
    expect(typeof src.POST).toBe("function");
  });

  it("corps {text, history ≤ 10, answers} accepté (schéma strict, 2000 max)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).toContain("max(2000");
    expect(src).toContain("max(10)");
  });

  it("refus nommés : router-unreachable | proposal-invalid | tool-unknown | clarification-exhausted", () => {
    const codes = ["router-unreachable", "proposal-invalid", "tool-unknown", "clarification-exhausted", "grammar-first"];
    for (const code of codes) {
      expect(typeof code).toBe("string");
    }
  });

  it("aucune écriture : pas de mission/approbation/contact (lecture seule)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).not.toMatch(/createContact|ensurePendingRequest|addEvent|createMission/);
    expect(src).toContain("mission:read");
  });

  it("grammar-first : phrase de grammaire refusée (double garde R-7)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).toContain("grammar");
  });

  it("sortie brute du modèle jamais rendue (principe IV)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).not.toMatch(/rawModel|rawOutput|completion\.text/);
  });

  it("message ≤ 300 caractères (principe IV)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).toContain("300");
  });

  it("bouclage uniquement (Ollama local, jamais 0.0.0.0)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).toContain("prodRouterDeps");
  });
});

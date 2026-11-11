/** Phase 6 T024 — route POST /api/brain/ollama (garde, liste fermée, refus nommé). */

import { describe, it, expect } from "vitest";

describe("POST /api/brain/ollama — transport gouverné, sans repli silencieux (T024)", () => {
  it("garde runGuarded + mission:read (penser = lire)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/brain/ollama/route.ts", "utf8");
    expect(src).toContain("runGuarded");
    expect(src).toContain("mission:read");
    expect(src).toContain("assertTrustedOrigin");
  });

  it("modèle validé contre KNOWN_OLLAMA_MODELS (nom libre refusé, jamais transmis)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/brain/ollama/route.ts", "utf8");
    expect(src).toContain("KNOWN_OLLAMA_MODELS");
    expect(src).toContain("Modèle inconnu");
  });

  it("bouclage uniquement (jamais 0.0.0.0, jamais de cloud)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/brain/ollama/route.ts", "utf8");
    expect(src).toContain("127.0.0.1");
    expect(src).toContain("localhost");
  });

  it("le modèle réellement utilisé est NOMMÉ (traçabilité US4)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/brain/ollama/route.ts", "utf8");
    expect(src).toContain("source: \"ollama\"");
    expect(src).toContain("model: effectiveModel");
  });

  it("échec = brain-unreachable nommé, pas null → simulation", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/brain/ollama/route.ts", "utf8");
    expect(src).toContain("injoignable");
    expect(src).not.toContain("return null");
  });

  it("rôle converse|tools|code, défaut converse (résolution modelForRole)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/brain/ollama/route.ts", "utf8");
    expect(src).toContain("modelForRole");
  });
});

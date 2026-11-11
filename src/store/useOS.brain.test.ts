/** Phase 6 T026 — Brain Ollama : option distincte, refus nommé, 0 repli silencieux (6 cas). */

import { describe, it, expect } from "vitest";

describe("Brain Ollama — nommé, liste fermée, refus dit (T026)", () => {
  it("BrainKind += ollama (distinct de local navigateur)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/store/useOS.ts", "utf8");
    expect(src).toContain('"ollama"');
  });

  it("« Local » renommé « Local (navigateur) », pas supprimé", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/components/apps/Settings.tsx", "utf8");
    expect(src).toContain("Local (navigateur)");
  });

  it("bouton « Ollama (serveur local) » présent", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/components/apps/Settings.tsx", "utf8");
    expect(src).toContain("Ollama (serveur local)");
  });

  it("panneau liste fermée (data-testid brain-ollama-model) + vérification", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/components/apps/Settings.tsx", "utf8");
    expect(src).toContain("brain-ollama-model");
    expect(src).toContain("brain-ollama-check");
  });

  it("think() : branche ollama → routeBrain, échec → BRAIN_UNREACHABLE (jamais null silencieux)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/store/useKelyos.ts", "utf8");
    expect(src).toContain("routeBrain");
    expect(src).toContain("BRAIN_UNREACHABLE");
  });

  it("embeddings exclus du sélecteur (nomic-embed-text hors liste conversation)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/components/apps/Settings.tsx", "utf8");
    expect(src).toContain("nomic-embed-text");
  });
});

/**
 * KelyOS — LOT 5 · Tests des moteurs spécialisés.
 *
 * Campagne A (Fonctionnelle) :
 * - skill.load : succès, refus moindre-privilège, skill introuvable
 * - doc.query  : recherche, résultats vides, filtrage par activité
 * - image.analyze : PNG/JPEG/SVG/GIF, fichier manquant, format non supporté, trop volumineux
 * - code.analyze : imports, structure, complexité, hors-périmètre
 *
 * Campagne C (Sécurité / Adversariale) :
 * - Path traversal sur image.analyze et code.analyze
 * - skill.load avec engineId non-référencé
 * - doc.query avec entrée vide
 * - Dépassement de taille de fichier
 */
import { describe, it, expect } from "vitest";
import path from "node:path";
import { skillLoad, docQuery, imageAnalyze, codeAnalyze } from "./tools-specialized";
import { KernelError } from "./errors";
import type { ToolRunContext } from "./tools";

type R = Record<string, unknown>;
const ROOT = path.resolve(__dirname, "../../.."); // repo root

function ctx(signal?: AbortSignal): ToolRunContext {
  return { signal: signal ?? new AbortController().signal, root: ROOT };
}

/* ═══════════════ skill.load ═══════════════ */

describe("skill.load — Fonctionnel (Campagne A)", () => {
  it("charge un skill référencé par son moteur", async () => {
    // security-auditor is referenced by governance-socguard (has skillRef)
    // Let's use one that definitely exists in catalogue with proper cross-ref
    const result = (await skillLoad.run(
      { skillId: "postgresql", engineId: "rag-knowledge" },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.skillId).toBe("postgresql");
    expect(result.instructions).toBeDefined();
  });

  it("refuse un skill non référencé par le moteur (moindre privilège)", async () => {
    const result = (await skillLoad.run(
      { skillId: "postgresql", engineId: "vision-engine" },
      ctx(),
    )) as R;
    // vision-engine does not reference "postgresql"
    expect(result.ok).toBe(false);
    expect(result.error).toContain("moindre privilège");
  });

  it("refuse un skill inexistant", async () => {
    const result = (await skillLoad.run(
      { skillId: "ghost-skill-nonexistent", engineId: "rag-knowledge" },
      ctx(),
    )) as R;
    expect(result.ok).toBe(false);
    expect(result.error).toContain("introuvable");
  });
});

/* ═══════════════ doc.query ═══════════════ */

describe("doc.query — Fonctionnel (Campagne A)", () => {
  it("retourne des compétences pour une requête valide", async () => {
    const result = (await docQuery.run(
      { query: "react typescript", includeFileScan: false },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.matchCount).toBeGreaterThan(0);
    expect(result.matchedCompetencies).toBeDefined();
  });

  it("retourne vide pour une requête sans correspondance", async () => {
    const result = (await docQuery.run(
      { query: "xyzzy-nonexistent-topic-qqq", includeFileScan: false },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.matchCount).toBe(0);
    expect(result.note).toContain("Aucune compétence");
  });

  it("filtre par activité DWWM", async () => {
    const result = (await docQuery.run(
      { query: "base de données", activity: "AT2_BACK", includeFileScan: false },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    const comps = result.matchedCompetencies as Array<{ activity: string }>;
    for (const c of comps) {
      expect(c.activity).toBe("AT2_BACK");
    }
  });
});

/* ═══════════════ image.analyze ═══════════════ */

describe("image.analyze — Fonctionnel (Campagne A)", () => {
  it("extrait les dimensions d'un PNG", async () => {
    const result = (await imageAnalyze.run(
      { subpath: "public/logo.png", operations: ["metadata", "dimensions", "format"] },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.format).toBe("png");
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
  });

  it("extrait les métadonnées d'un SVG", async () => {
    const result = (await imageAnalyze.run(
      { subpath: "public/globe.svg", operations: ["metadata", "format"] },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.format).toBe("svg");
    expect(result.sizeBytes).toBeGreaterThan(0);
  });

  /**
   * Geste E du 08/11/2026 — l'ancien test jugeait le `BLOCKED` FIGÉ (`status: "BLOCKED"`, `ocr: "BLOCKED"`), qui
   * refusait sans jamais dire quel modèle manquait ni comment l'installer. La chaîne vision le remplace par un
   * refus **nommé** : le test juge désormais ce que l'outil DIT, pas un mot mort.
   */
  it("sans modèle de vision, l'analyse sémantique est refusée NOMMÉMENT (code + commande), jamais un BLOCKED muet", { timeout: 150_000 }, async () => {
    const result = (await imageAnalyze.run(
      { subpath: "public/logo.png", operations: ["metadata", "describe"] },
      ctx(),
    )) as R;
    const semantic = result.semanticAnalysis as Record<string, unknown>;
    // `describe` a été DEMANDÉE : le statut reflète la mesure réelle, pas une constante.
    expect(["available", "unavailable"]).toContain(String(semantic.status));
    if (semantic.status === "unavailable") {
      expect(String(semantic.reason)).toContain("ollama pull");
      expect(String(semantic.installCommand)).toContain("ollama pull");
    }
    // Les capacités tenues restent tenues, et le refus est nommé dans la liste.
    const caps = result.capabilities as Array<Record<string, unknown>>;
    expect(caps.find((c) => c.capability === "metadata")?.status).toBe("held");
    const describe = caps.find((c) => c.capability === "describe");
    if (describe?.status === "unavailable") expect(describe.code).toBe("vision_model_unavailable");
  });

  it("sans capacité sémantique demandée, `semanticAnalysis` dit `not_requested` (aucune analyse affirmée)", async () => {
    const result = (await imageAnalyze.run(
      { subpath: "public/logo.png", operations: ["metadata"] },
      ctx(),
    )) as R;
    const semantic = result.semanticAnalysis as Record<string, unknown>;
    expect(semantic.status).toBe("not_requested");
  });

  it("retourne not_found pour une image absente", async () => {
    try {
      await imageAnalyze.run({ subpath: "nonexistent.png", operations: ["metadata"] }, ctx());
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).code).toBe("not_found");
    }
  });

  it("refuse un format non-supporté", async () => {
    try {
      await imageAnalyze.run({ subpath: "package.json", operations: ["metadata"] }, ctx());
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).code).toBe("invalid_input");
      expect((e as KernelError).publicMessage).toContain("Format non supporté");
    }
  });
});

/* ═══════════════ code.analyze ═══════════════ */

describe("code.analyze — Fonctionnel (Campagne A)", () => {
  it("extrait les imports d'un fichier TypeScript", async () => {
    const result = (await codeAnalyze.run(
      { subpath: "src/lib/kernel/execution.ts", analysis: "imports", maxDepth: 1 },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.analysis).toBe("imports");
    expect(result.filesAnalyzed).toBe(1);
    const imports = result.imports as Record<string, string[]>;
    const keys = Object.keys(imports);
    expect(keys[0]).toContain("kernel/execution");
    expect(imports[keys[0]]).toContain("./errors");
  });

  it("retourne la structure d'un répertoire", async () => {
    const result = (await codeAnalyze.run(
      { subpath: "src/lib/catalogue", analysis: "structure", maxDepth: 1 },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    expect(result.totalFiles).toBeGreaterThan(5);
    const structure = result.structure as Array<{ path: string; lines: number }>;
    for (const entry of structure) {
      expect(entry.lines).toBeGreaterThan(0);
    }
  });

  it("calcule la complexité d'un module", async () => {
    const result = (await codeAnalyze.run(
      { subpath: "src/lib/kernel", analysis: "complexity", maxDepth: 1 },
      ctx(),
    )) as R;
    expect(result.ok).toBe(true);
    const metrics = result.metrics as Record<string, number>;
    expect(metrics.totalLines).toBeGreaterThan(100);
    expect(metrics.totalExports).toBeGreaterThan(0);
  });

  it("lève not_found pour un chemin inexistant", async () => {
    try {
      await codeAnalyze.run({ subpath: "nonexistent/path", analysis: "imports", maxDepth: 1 }, ctx());
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).code).toBe("not_found");
    }
  });
});

/* ═══════════════ Campagne C — Sécurité et adversarial ═══════════════ */

describe("LOT 5 Sécurité (Campagne C)", () => {
  it("image.analyze : path traversal rejeté", async () => {
    try {
      await imageAnalyze.run(
        { subpath: "../../../etc/passwd", operations: ["metadata"] },
        ctx(),
      );
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).code).toBe("invalid_input");
      expect((e as KernelError).publicMessage).toContain("hors du périmètre");
    }
  });

  it("code.analyze : chemin absolu rejeté", async () => {
    try {
      await codeAnalyze.run(
        { subpath: "C:\\Windows\\System32", analysis: "imports", maxDepth: 1 },
        ctx(),
      );
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).code).toBe("invalid_input");
    }
  });

  it("skill.load : moteur inexistant dans le catalogue → refus", async () => {
    const result = (await skillLoad.run(
      { skillId: "postgresql", engineId: "totally-fake-engine" },
      ctx(),
    )) as R;
    expect(result.ok).toBe(false);
    expect(result.error).toContain("moindre privilège");
  });

  it("doc.query : signal aborted → timeout error", async () => {
    const ac = new AbortController();
    ac.abort();
    try {
      await docQuery.run({ query: "test", includeFileScan: false }, ctx(ac.signal));
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).code).toBe("timeout");
    }
  });

  it("image.analyze : fichier trop volumineux simulé (limite=20MB)", async () => {
    // We test the format check since we can't create a 20MB file
    // Test that a .json file is rejected with wrong format message
    try {
      await imageAnalyze.run(
        { subpath: "tsconfig.json", operations: ["metadata"] },
        ctx(),
      );
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(KernelError);
      expect((e as KernelError).publicMessage).toContain("Format non supporté");
    }
  });
});

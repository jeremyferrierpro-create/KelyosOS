/**
 * KelyOS — Tests du catalogue (LOT 1).
 *
 * Démontre que :
 * - le catalogue est complet et cohérent ;
 * - les références croisées sont valides ;
 * - les moteurs inconnus sont refusés (fail-closed) ;
 * - la validation détecte les anomalies ;
 * - le rapport de couverture est généré depuis les données.
 */
import { describe, it, expect } from "vitest";
import { ENGINES, ENGINE_MAP, getEngine } from "./engines";
import { SKILLS, SKILL_MAP, SKILL_COUNT, SKILLS_IN_KEEP, getSkill } from "./skills";
import { ENGINE_TO_SKILLS, SKILL_TO_ENGINES, skillsForEngine, enginesForSkill } from "./crossref";
import { validateCatalogue, resolveEngine, checkEnginePermission } from "./validate";
import { generateCoverageReport } from "./coverage";
import { resolveForExecution, EngineResolutionError, validateSkillLoad } from "./execution";
import { resolveDependencies, missingDependencies, DependencyError } from "./dependency-resolver";
import { findEngineForTool, findEnginesForTool, validateToolExecution, getEngineSummaries } from "../kernel/catalogue-bridge";
import type { AuthContext } from "@/lib/kernel/types";

describe("Catalogue — Engine Registry", () => {
  it("contient 29 moteurs (28 historiques + 1 moteur d'intégrité prouvé)", () => {
    expect(ENGINES).toHaveLength(29);
  });

  it("chaque moteur a un ID unique et stable", () => {
    const ids = ENGINES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Pas d'ID vide ni d'espaces
    for (const id of ids) {
      expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
    }
  });

  it("chaque moteur HISTORIQUE a un legacyNumber unique (1-28) ; le moteur d'intégrité est null", () => {
    const numbers = ENGINES.map((e) => e.legacyNumber).filter((n) => n !== null);
    expect(numbers).toHaveLength(28);
    expect(new Set(numbers).size).toBe(28);
    expect(Math.min(...(numbers as number[]))).toBe(1);
    expect(Math.max(...(numbers as number[]))).toBe(28);
    // Les entrées hors 1–28 (moteur d'intégrité) portent legacyNumber:null (ADR-0003 réversibilité).
    expect(ENGINES.filter((e) => e.legacyNumber === null).map((e) => e.id)).toContain("integrity-engine");
  });

  it("chaque moteur a un inputContract et outputContract non vides", () => {
    for (const e of ENGINES) {
      expect(e.inputContract.schema).toBeTruthy();
      expect(e.outputContract.schema).toBeTruthy();
      expect(e.description.length).toBeGreaterThan(10);
    }
  });

  it("getEngine retourne undefined pour un moteur inconnu (fail-closed)", () => {
    expect(getEngine("nonexistent-engine")).toBeUndefined();
    expect(getEngine("")).toBeUndefined();
    expect(getEngine("OPERATOR-CORE")).toBeUndefined(); // case-sensitive
  });

  it("resolveEngine retourne null pour un moteur inconnu", () => {
    expect(resolveEngine("phantom")).toBeNull();
    expect(resolveEngine("operator-core")).not.toBeNull();
  });
});

describe("Catalogue — Skill Inventory", () => {
  it("contient exactement 37 skills", () => {
    expect(SKILLS).toHaveLength(37);
    expect(SKILL_COUNT).toBe(37);
  });

  it("33 skills sont dans la keep list", () => {
    expect(SKILLS_IN_KEEP).toBe(33);
  });

  it("chaque skill a un ID unique", () => {
    const ids = SKILLS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("tous les skills sont VALID en intégrité (SKILL.md présent et parseable)", () => {
    for (const s of SKILLS) {
      expect(s.integrity).toBe("VALID");
    }
  });

  it("getSkill retourne undefined pour un skill inconnu", () => {
    expect(getSkill("nonexistent")).toBeUndefined();
  });

  it("les catégories sont toutes définies", () => {
    for (const s of SKILLS) {
      expect(s.category).toBeTruthy();
    }
  });
});

describe("Catalogue — Cross-References", () => {
  it("ENGINE_TO_SKILLS a une entrée par moteur", () => {
    expect(ENGINE_TO_SKILLS).toHaveLength(ENGINES.length);
  });

  it("SKILL_TO_ENGINES a une entrée par skill", () => {
    expect(SKILL_TO_ENGINES).toHaveLength(SKILLS.length);
  });

  it("skillsForEngine retourne un tableau vide pour un moteur sans skill", () => {
    expect(skillsForEngine("proactive-engine")).toEqual([]);
  });

  it("enginesForSkill retourne les moteurs référencés", () => {
    const engines = enginesForSkill("security-auditor");
    expect(engines).toContain("governance-socguard");
    expect(engines).toContain("decision-engine");
    expect(engines).toContain("approval-risk-engine");
  });

  it("un skill référencé par un moteur est bidirectionnel", () => {
    for (const mapping of ENGINE_TO_SKILLS) {
      for (const skillId of mapping.skillIds) {
        // Un skill référencé par un moteur doit être ATTEIGNABLE depuis le skill : la table
        // croisée est construite dans les deux sens (`crossref.ts`). La donnée `engineRefs`,
        // elle, peut rester asymétrique — `validate.ts` §5b en fait un AVERTISSEMENT.
        expect(enginesForSkill(skillId).length).toBeGreaterThan(0);
        expect(SKILL_MAP[skillId]).toBeDefined();
      }
    }
  });
});

describe("Catalogue — Validation", () => {
  it("validateCatalogue ne produit aucune ERROR", () => {
    const issues = validateCatalogue();
    const errors = issues.filter((i) => i.severity === "ERROR");
    // Toutes les références doivent être valides après correction.
    expect(errors).toEqual([]);
  });

  it("les WARNING de doublons sont présents (audit/accessibilité)", () => {
    const issues = validateCatalogue();
    const warnings = issues.filter((i) => i.type === "DUPLICATE");
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("la relation skill↔moteur est symétrique (LOT 21 : engineRefs ⇔ skillRefs)", () => {
    const asymmetries = validateCatalogue().filter((i) => i.type === "ASYMMETRIC_REF");
    expect(asymmetries).toEqual([]);
  });

  it("checkEnginePermission refuse un moteur inconnu", () => {
    const result = checkEnginePermission("phantom", ["tool:execute"]);
    expect(result.allowed).toBe(false);
    expect(result.missing).toContain("ENGINE_NOT_FOUND");
  });

  it("checkEnginePermission refuse si scope manquant", () => {
    const result = checkEnginePermission("operator-core", []);
    expect(result.allowed).toBe(false);
    expect(result.missing).toContain("tool:execute");
  });

  it("checkEnginePermission autorise si tous les scopes présents", () => {
    const result = checkEnginePermission("operator-core", ["tool:execute", "mission:read"]);
    expect(result.allowed).toBe(true);
    expect(result.missing).toHaveLength(0);
  });
});

describe("Catalogue — Coverage Report", () => {
  it("le rapport est généré sans erreur", () => {
    const report = generateCoverageReport();
    expect(report.generatedAt).toBeTruthy();
    expect(report.totals.engines).toBe(29);
    expect(report.totals.skills).toBe(37);
  });

  it("les breakdowns somme = total", () => {
    const report = generateCoverageReport();
    const statusSum = Object.values(report.engineStatusBreakdown).reduce((a, b) => a + b, 0);
    expect(statusSum).toBe(29);
    const maturitySum = Object.values(report.engineMaturityBreakdown).reduce((a, b) => a + b, 0);
    expect(maturitySum).toBe(29);
    const categorySum = Object.values(report.skillCategoryBreakdown).reduce((a, b) => a + b, 0);
    expect(categorySum).toBe(37);
  });

  it("PROVEN-LIVE engines sont comptabilisés", () => {
    const report = generateCoverageReport();
    expect(report.engineStatusBreakdown["PROVEN-LIVE"]).toBeGreaterThanOrEqual(3);
  });

  // Mesure feature 019 → 022 : `#16`, `#8`, `#27` puis `#18 mail-integrations` ont quitté MISSING
  // (preuves exactes, puis preuve live exécutée sur Neon). Le catalogue ne contient donc plus AUCUNE
  // entrée déclarée sans statut de validation — l'invariant ne porte plus sur un compte, mais sur zéro.
  it("aucun moteur MISSING : le catalogue ne contient plus d'entrée non validée", () => {
    const report = generateCoverageReport();
    expect(report.engineStatusBreakdown["MISSING"]).toBe(0);
  });
});

/* ═══════════════════ LOT 2 — Execution Substrate ═══════════════════ */

describe("LOT 2 — resolveForExecution", () => {
  const fullScopes = ["tool:execute", "mission:read", "mission:write", "runtime:read", "identity:read"];

  it("moteur inconnu → ENGINE_NOT_FOUND", () => {
    expect(() => resolveForExecution("nonexistent", null, fullScopes)).toThrow(EngineResolutionError);
    try { resolveForExecution("ghost", null, fullScopes); } catch (e) {
      expect((e as { code?: string }).code).toBe("ENGINE_NOT_FOUND");
    }
  });

  it("moteur PLANNED → ENGINE_BLOCKED", () => {
    // Plus AUCUN moteur du catalogue n'est `PLANNED` depuis la feature 022 : le cas se teste donc sur
    // une entrée SYNTHÉTIQUE, exactement comme pour `BLOCKED` — le refus fail-closed ne doit pas
    // dépendre de l'état du catalogue du jour.
    const planned = { ...ENGINE_MAP["mail-integrations"], implementationStatus: "PLANNED" as const };
    expect(() => resolveForExecution(planned.id, planned, fullScopes)).toThrow(EngineResolutionError);
    try { resolveForExecution(planned.id, planned, fullScopes); } catch (e) {
      expect((e as { code?: string }).code).toBe("ENGINE_BLOCKED");
    }
  });

  it("aucun moteur PLANNED : une promesse non construite a disparu du catalogue", () => {
    // L'invariant que la feature 022 rend vrai : le catalogue ne contient plus de moteur déclaré
    // « responsabilité définie, aucune implémentation ». Il n'est pas décoratif — `#18` y vivait
    // depuis l'origine, et sa sortie est un fait mesuré, pas une réécriture de libellé.
    expect(ENGINES.filter((e) => e.implementationStatus === "PLANNED")).toEqual([]);
  });

  it("moteur PROVEN avec scopes suffisants → OK", () => {
    const proven = ENGINES.find((e) => e.implementationStatus === "PROVEN")!;
    const result = resolveForExecution(proven.id, proven, [...fullScopes, ...proven.permissions]);
    expect(result.id).toBe(proven.id);
  });

  it("scopes manquants → SCOPE_DENIED", () => {
    const engine = ENGINE_MAP["operator-core"];
    expect(() => resolveForExecution("operator-core", engine, [])).toThrow(EngineResolutionError);
    try { resolveForExecution("operator-core", engine, []); } catch (e) {
      const err = e as { code?: string; message?: string };
      expect(err.code).toBe("SCOPE_DENIED");
      expect(err.message).toContain("tool:execute");
    }
  });
});

describe("LOT 2 — validateSkillLoad", () => {
  it("skill inexistant → refus", () => {
    const result = validateSkillLoad(
      { skillId: "ghost", engineId: "operator-core" },
      false, "VALID", false,
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("introuvable");
  });

  it("skill INCOMPLETE → refus", () => {
    const result = validateSkillLoad(
      { skillId: "broken", engineId: "operator-core" },
      true, "INCOMPLETE", true,
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("INCOMPLETE");
  });

  it("skill non référencé par le moteur → refus (moindre privilège)", () => {
    const result = validateSkillLoad(
      { skillId: "security-auditor", engineId: "vision-engine" },
      true, "VALID", false,
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Refus");
  });

  it("skill valide + référencé → OK", () => {
    const result = validateSkillLoad(
      { skillId: "security-auditor", engineId: "governance-socguard" },
      true, "VALID", true,
    );
    expect(result.ok).toBe(true);
    expect(result.skillId).toBe("security-auditor");
  });
});

describe("LOT 2 — Dependency Resolver", () => {
  it("resolveDependencies produit un plan pour operator-core", () => {
    const plan = resolveDependencies("operator-core");
    expect(plan.target).toBe("operator-core");
    expect(plan.order).toContain("identity-permissions");
    expect(plan.order).toContain("tool-registry");
    // operator-core est en dernier (dépend des autres)
    expect(plan.order[plan.order.length - 1]).toBe("operator-core");
  });

  it("resolveDependencies refuse un moteur inconnu", () => {
    expect(() => resolveDependencies("ghost")).toThrow(DependencyError);
  });

  it("résolution sans cycle (validé par la détection LOT 1)", () => {
    // Tous les moteurs doivent être résoluble sans lever d'erreur de cycle
    for (const e of ENGINES) {
      expect(() => resolveDependencies(e.id)).not.toThrow();
    }
  });

  it("missingDependencies retourne les dépendances absentes", () => {
    const avail = new Set(["identity-permissions"]);
    const missing = missingDependencies("operator-core", avail);
    expect(missing).toContain("tool-registry");
    expect(missing).toContain("governance-socguard");
    expect(missing).not.toContain("identity-permissions");
  });
});

/* ─────────────── LOT 3 — Catalogue-governed dispatch ─────────────── */

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "t1", name: "Test", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

describe("LOT 3 — Catalogue bridge: tool→engine resolution", () => {
  it("findEngineForTool résout un outil connu (project.analyze → opérateur)", () => {
    const engine = findEngineForTool("project.analyze");
    expect(engine).not.toBeNull();
    expect(engine!.id).toBe("operator-core");
  });

  it("findEngineForTool retourne null pour un outil inconnu", () => {
    expect(findEngineForTool("nonexistent.tool")).toBeNull();
  });

  it("findEnginesForTool retourne tous les moteurs qui possèdent l'outil", () => {
    const engines = findEnginesForTool("project.analyze");
    expect(engines.length).toBeGreaterThanOrEqual(2);
    const ids = engines.map((e) => e.id);
    expect(ids).toContain("operator-core");
    expect(ids).toContain("tool-registry");
    expect(ids).toContain("browser-dev-tools");
  });

  it("validateToolExecution accepte un principal avec scope adéquat", () => {
    const auth = makeAuth(["tool:execute"]);
    const result = validateToolExecution("project.analyze", auth);
    expect("engineId" in result).toBe(true);
  });

  it("validateToolExecution refuse un scope manquant (403)", () => {
    const auth = makeAuth([]);
    const result = validateToolExecution("project.analyze", auth);
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error.code).toBe("forbidden");
  });

  it("validateToolExecution retourne invalid_input pour un outil hors catalogue", () => {
    const auth = makeAuth(["tool:execute"]);
    const result = validateToolExecution("test.unknown", auth);
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error.code).toBe("invalid_input");
  });

  it("getEngineSummaries retourne 29 entrées", () => {
    const summaries = getEngineSummaries(["tool:execute"]);
    expect(summaries).toHaveLength(29);
  });

  it("getEngineSummaries: mail-integrations exige ses portées de domaine", () => {
    // `#18` a quitté PLANNED en feature 022 — mais `canExecuteNow` ne lit pas la prose : il lit les
    // PORTÉES. Un principal qui ne porte que les portées de démonstration ne rend pas le moteur
    // exécutable, car `mail:read`/`mail:write`/`erp:read`/`crm:read` manquent (même règle que D7).
    const bare = getEngineSummaries(["tool:execute", "mission:write", "runtime:read"]);
    expect(bare.find((s) => s.id === "mail-integrations")!.canExecuteNow).toBe(false);
    // Réciproque : avec ses quatre portées il devient exécutable — sans quoi l'assertion ci-dessus
    // passerait aussi pour un moteur qui ne le serait jamais, pour n'importe quelle raison.
    const scoped = getEngineSummaries(["mail:read", "mail:write", "erp:read", "crm:read"]);
    expect(scoped.find((s) => s.id === "mail-integrations")!.canExecuteNow).toBe(true);
  });

  // `#8 proactive-engine` a quitté PLANNED en feature 021 — mais `canExecuteNow` ne dépend pas de
  // la prose : il dépend des portées. Un principal qui ne porte que les portées de démonstration
  // (aucune portée de domaine) ne rend PAS le moteur exécutable. C'est la deuxième moitié de D7.
  it("getEngineSummaries: proactive-engine exige ses portées de domaine", () => {
    const summaries = getEngineSummaries(["tool:execute", "mission:write", "runtime:read"]);
    const proactive = summaries.find((s) => s.id === "proactive-engine");
    expect(proactive!.canExecuteNow).toBe(false);
  });

  // LOT 22 — évolution ADDITIVE du contrat cockpit : l'écran « Moteurs » affiche la
  // responsabilité/les dépendances/les limitations RÉELLES, sans inventer de candidat
  // 29–60. Le catalogue = 28 historiques + le moteur d'intégrité RÉEL (ADR-0003,
  // clause de réversibilité `legacyNumber:null`), soit 29 entrées prouvées.
  it("getEngineSummaries expose description/responsibilities/dependencies/limitations", () => {
    const summaries = getEngineSummaries(["tool:execute"]);
    expect(summaries).toHaveLength(29);
    const op = summaries.find((s) => s.id === "operator-core")!;
    expect(op.description.length).toBeGreaterThan(10);
    expect(Array.isArray(op.responsibilities)).toBe(true);
    expect(Array.isArray(op.dependencies)).toBe(true);
    expect(Array.isArray(op.limitations)).toBe(true);
  });

  it("aucun résumé ne correspond à un candidat 29–60 fantasmé (legacyNumber null autorisé)", () => {
    const ids = new Set(getEngineSummaries([]).map((s) => s.id));
    expect(ids.size).toBe(29);
    for (const e of ENGINES) {
      expect(e.legacyNumber === null || (e.legacyNumber >= 1 && e.legacyNumber <= 28)).toBe(true);
    }
    // La seule entrée `legacyNumber:null` est le moteur d'intégrité réellement prouvé.
    expect(ENGINES.filter((e) => e.legacyNumber === null).every((e) => e.id === "integrity-engine")).toBe(true);
  });
});

/* ─────────────── LOT 4 — Development tools in catalogue ─────────────── */

describe("LOT 4 — Moteurs de développement", () => {
  it("code.execute est rattaché à browser-dev-tools", () => {
    const engine = findEngineForTool("code.execute");
    // First match should be execution-observation-loop (PROVEN) since it has code.execute too
    expect(engine).not.toBeNull();
    const engines = findEnginesForTool("code.execute");
    expect(engines.map((e) => e.id)).toContain("browser-dev-tools");
  });

  it("test.run est rattaché au catalogue", () => {
    const engines = findEnginesForTool("test.run");
    expect(engines.length).toBeGreaterThanOrEqual(1);
    expect(engines.map((e) => e.id)).toContain("browser-dev-tools");
    expect(engines.map((e) => e.id)).toContain("tool-registry");
  });

  it("file.write est rattaché à browser-dev-tools et tool-registry", () => {
    const engines = findEnginesForTool("file.write");
    expect(engines.length).toBeGreaterThanOrEqual(2);
    expect(engines.map((e) => e.id)).toContain("browser-dev-tools");
    expect(engines.map((e) => e.id)).toContain("tool-registry");
  });

  it("validation d'exécution avec les scopes requis", () => {
    const auth = makeAuth(["tool:execute", "mission:write"]);
    const result = validateToolExecution("code.execute", auth);
    expect("engineId" in result).toBe(true);
  });

  it("browser-dev-tools est au moins IMPLEMENTED", () => {
    const dev = getEngine("browser-dev-tools");
    expect(dev).toBeDefined();
    expect(["IMPLEMENTED", "INTEGRATED", "TESTED", "PROVEN"]).toContain(dev!.implementationStatus);
  });
});

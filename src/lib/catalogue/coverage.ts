/**
 * KelyOS — Génération du rapport de couverture (LOT 1).
 *
 * Le rapport est calculé à partir des DONNÉES du registre, pas écrit manuellement.
 * Il permet de connaître l'état réel de la couverture moteur/skills.
 */
import { ENGINES } from "./engines";
import { SKILLS } from "./skills";
import { validateCatalogue } from "./validate";
import type {
  CoverageReport,
  ValidationStatus,
  MaturityLevel,
  SkillCategory,
  EngineFamily,
  SkillEntry,
} from "./types";

export function generateCoverageReport(): CoverageReport {
  const engineStatusBreakdown = {} as Record<ValidationStatus, number>;
  const engineMaturityBreakdown = {} as Record<MaturityLevel, number>;
  const skillCategoryBreakdown = {} as Record<SkillCategory, number>;
  const skillIntegrityBreakdown = {} as Record<SkillEntry["integrity"], number>;
  const familyBreakdown = {} as Record<EngineFamily, { total: number; proven: number }>;

  // Init zeros
  const allStatuses: ValidationStatus[] = [
    "UNVALIDATED", "UNIT-PASSED", "INTEGRATION-PASSED", "E2E-PASSED",
    "PROVEN-LIVE", "CONTRACT-PROVEN", "NOT_PROVEN", "MISSING",
  ];
  const allMaturities: MaturityLevel[] = [
    "PLANNED", "SCAFFOLDED", "IMPLEMENTED", "INTEGRATED",
    "TESTED", "PROVEN", "BLOCKED", "DEPRECATED",
  ];
  const allCategories: SkillCategory[] = [
    "SECURITY", "ACCESSIBILITY", "DATABASE", "FRONTEND", "BACKEND",
    "DEVOPS", "TESTING", "DESIGN", "DOCUMENTATION", "ORCHESTRATION", "GENERAL",
  ];
  const allIntegrity: SkillEntry["integrity"][] = ["VALID", "INCOMPLETE", "UNREADABLE"];
  const allFamilies: EngineFamily[] = ["A-KERNEL", "B-COGNITION", "C-KNOWLEDGE", "D-DEV", "E-MULTIMODAL", "F-INTEGRATION"];

  for (const s of allStatuses) engineStatusBreakdown[s] = 0;
  for (const m of allMaturities) engineMaturityBreakdown[m] = 0;
  for (const c of allCategories) skillCategoryBreakdown[c] = 0;
  for (const i of allIntegrity) skillIntegrityBreakdown[i] = 0;
  for (const f of allFamilies) familyBreakdown[f] = { total: 0, proven: 0 };

  // Aggregate engines
  for (const e of ENGINES) {
    engineStatusBreakdown[e.validationStatus]++;
    engineMaturityBreakdown[e.implementationStatus]++;
    familyBreakdown[e.family].total++;
    if (e.validationStatus === "PROVEN-LIVE" || e.validationStatus === "E2E-PASSED") {
      familyBreakdown[e.family].proven++;
    }
  }

  // Aggregate skills
  for (const s of SKILLS) {
    skillCategoryBreakdown[s.category]++;
    skillIntegrityBreakdown[s.integrity]++;
  }

  // Skills with/without engine reference
  const skillsWithEngine = SKILLS.filter((s) => s.engineRefs.length > 0).length;

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      engines: ENGINES.length,
      skills: SKILLS.length,
      skillsInKeepList: SKILLS.filter((s) => s.inKeepList).length,
      skillsClassified: SKILLS.filter((s) => s.classification === "CLASSIFIED").length,
      skillsWithEngineRef: skillsWithEngine,
      skillsWithoutEngineRef: SKILLS.length - skillsWithEngine,
    },
    engineStatusBreakdown,
    engineMaturityBreakdown,
    skillCategoryBreakdown,
    skillIntegrityBreakdown,
    familyBreakdown,
    issues: validateCatalogue(),
  };
}

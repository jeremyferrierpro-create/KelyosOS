/**
 * KelyOS — Catalogue public API (LOT 1).
 *
 * Surface exportée pour le runtime et les consommateurs.
 */
export type {
  MaturityLevel,
  ValidationStatus,
  EngineFamily,
  PortContract,
  EngineEntry,
  SkillEntry,
  SkillCategory,
  EngineSkillMapping,
  SkillEngineMapping,
  CoverageReport,
  CatalogueIssue,
} from "./types";

export { ENGINES, ENGINE_MAP, getEngine } from "./engines";
export { SKILLS, SKILL_MAP, SKILL_COUNT, SKILLS_IN_KEEP, getSkill } from "./skills";
export {
  ENGINE_TO_SKILLS,
  SKILL_TO_ENGINES,
  skillsForEngine,
  enginesForSkill,
  enginesForAgent,
  TOTAL_RELATIONS,
} from "./crossref";
export { validateCatalogue, resolveEngine, checkEnginePermission } from "./validate";
export { generateCoverageReport } from "./coverage";
export {
  type EngineRunContext,
  type EngineRunResult,
  type EngineInstance,
  EngineResolutionError,
  resolveForExecution,
  validateSkillLoad,
  type SkillLoadRequest,
  type SkillLoadResult,
} from "./execution";
export {
  type ExecutionPlan,
  DependencyError,
  resolveDependencies,
  missingDependencies,
} from "./dependency-resolver";

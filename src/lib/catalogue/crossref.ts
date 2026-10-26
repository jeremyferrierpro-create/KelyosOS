/**
 * KelyOS — Références croisées skills ↔ moteurs (LOT 1).
 *
 * Relation plusieurs-à-plusieurs dérivée des champs `skillRefs` (moteur → skills)
 * et `engineRefs` (skill → moteurs). Les deux projections sont cohérentes par
 * construction et validées par le module `validate.ts`.
 */
import { ENGINES } from "./engines";
import { SKILLS } from "./skills";
import type { EngineSkillMapping, SkillEngineMapping } from "./types";

/** Moteur → skills utilisés. */
export const ENGINE_TO_SKILLS: EngineSkillMapping[] = ENGINES.map((e) => ({
  engineId: e.id,
  skillIds: e.skillRefs,
}));

/** Skill → moteurs qui l'utilisent (construit depuis les engineRefs des skills). */
export const SKILL_TO_ENGINES: SkillEngineMapping[] = SKILLS.map((s) => ({
  skillId: s.id,
  engineIds: s.engineRefs,
}));

/** Retourne les skills d'un moteur donné. */
export function skillsForEngine(engineId: string): string[] {
  const mapping = ENGINE_TO_SKILLS.find((m) => m.engineId === engineId);
  return mapping?.skillIds ?? [];
}

/** Retourne les moteurs qui utilisent un skill donné. */
export function enginesForSkill(skillId: string): string[] {
  const mapping = SKILL_TO_ENGINES.find((m) => m.skillId === skillId);
  return mapping?.engineIds ?? [];
}

/** Retourne tous les moteurs accessibles par un agent (par spécialité). */
export function enginesForAgent(agentSpecialties: string[]): string[] {
  const familyMap: Record<string, string[]> = {
    planning: ["planner-goal", "agent-orchestrator"],
    research: ["rag-knowledge", "context-engine", "memory-second-brain"],
    coding: ["browser-dev-tools", "tool-registry", "operator-core"],
    architecture: ["backend-architect", "api-integration-gateway", "project-workspace"],
    writing: ["artifact-document"],
    design: ["vision-engine", "artifact-document"],
    data: ["rag-knowledge", "observability-audit"],
    review: ["approval-risk-engine", "governance-socguard", "decision-engine"],
    qa: ["observability-audit", "execution-observation-loop"],
    synthesis: ["context-engine", "memory-second-brain"],
  };
  const result = new Set<string>();
  for (const spec of agentSpecialties) {
    for (const eid of familyMap[spec] ?? []) result.add(eid);
  }
  return [...result];
}

/** Nombre total de relations. */
export const TOTAL_RELATIONS = ENGINE_TO_SKILLS.reduce((n, m) => n + m.skillIds.length, 0);

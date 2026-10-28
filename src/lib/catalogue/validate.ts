/**
 * KelyOS — Validation du catalogue (LOT 1).
 *
 * Vérifie l'intégrité des références croisées, détecte les doublons, les
 * références invalides, les orphelins et les dépendances circulaires.
 * Le runtime appelle `validateCatalogue()` au chargement pour refuser
 * explicitement les moteurs inconnus ou non autorisés.
 */
import { ENGINES, ENGINE_MAP } from "./engines";
import { SKILLS, SKILL_MAP } from "./skills";
import type { CatalogueIssue, EngineEntry } from "./types";

const engineIds = new Set(ENGINES.map((e) => e.id));
const skillIds = new Set(SKILLS.map((s) => s.id));

/** Valide l'intégrité du catalogue et retourne la liste des problèmes. */
export function validateCatalogue(): CatalogueIssue[] {
  const issues: CatalogueIssue[] = [];

  // 1. Références moteur → skill invalides
  for (const e of ENGINES) {
    for (const sid of e.skillRefs) {
      if (!skillIds.has(sid)) {
        issues.push({
          severity: "ERROR",
          type: "INVALID_REF",
          message: `Moteur "${e.id}" référence le skill "${sid}" introuvable.`,
          entity: e.id,
        });
      }
    }
  }

  // 2. Références skill → moteur invalides
  for (const s of SKILLS) {
    for (const eid of s.engineRefs) {
      if (!engineIds.has(eid)) {
        issues.push({
          severity: "ERROR",
          type: "INVALID_REF",
          message: `Skill "${s.id}" référence le moteur "${eid}" introuvable.`,
          entity: s.id,
        });
      }
    }
  }

  // 3. Dépendances entre moteurs invalides
  for (const e of ENGINES) {
    for (const dep of e.dependencies) {
      if (!engineIds.has(dep)) {
        issues.push({
          severity: "ERROR",
          type: "MISSING_ENGINE",
          message: `Moteur "${e.id}" dépend de "${dep}" qui n'existe pas dans le catalogue.`,
          entity: e.id,
        });
      }
    }
  }

  // 4. Doublons de skills
  for (const s of SKILLS) {
    if (s.duplicateOf && skillIds.has(s.duplicateOf)) {
      issues.push({
        severity: "WARNING",
        type: "DUPLICATE",
        message: `Skill "${s.id}" est marqué comme doublon de "${s.duplicateOf}".`,
        entity: s.id,
      });
    }
  }

  // 5. Skills orphelins (aucun moteur ne les référence et pas dans engineRefs)
  const referencedSkills = new Set(ENGINES.flatMap((e) => e.skillRefs));
  for (const s of SKILLS) {
    if (!referencedSkills.has(s.id) && s.engineRefs.length === 0) {
      issues.push({
        severity: "INFO",
        type: "ORPHAN_SKILL",
        message: `Skill "${s.id}" n'est rattaché à aucun moteur.`,
        entity: s.id,
      });
    }
  }

  // 5b. Symétrie engineRefs ↔ skillRefs (LOT 21) : la relation est déclarée
  // bidirectionnelle dans crossref.ts — elle doit l'être dans les données.
  const skillsByEngine = new Map(ENGINES.map((e) => [e.id, new Set(e.skillRefs)]));
  for (const s of SKILLS) {
    for (const eid of s.engineRefs) {
      if (!skillsByEngine.get(eid)?.has(s.id)) {
        issues.push({
          severity: "WARNING",
          type: "ASYMMETRIC_REF",
          message: `Skill "${s.id}" référence le moteur "${eid}" mais "${eid}.skillRefs" ne lui revient pas.`,
          entity: s.id,
        });
      }
    }
  }

  // 6. Détection de cycles dans les dépendances (DFS)
  const visited = new Set<string>();
  const inStack = new Set<string>();
  function detectCycle(id: string, path: string[]): void {
    if (inStack.has(id)) {
      issues.push({
        severity: "ERROR",
        type: "CIRCULAR_DEP",
        message: `Cycle de dépendance détecté : ${[...path, id].join(" → ")}`,
        entity: id,
      });
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    inStack.add(id);
    const engine = ENGINE_MAP[id];
    if (engine) {
      for (const dep of engine.dependencies) {
        if (engineIds.has(dep)) detectCycle(dep, [...path, id]);
      }
    }
    inStack.delete(id);
  }
  for (const e of ENGINES) detectCycle(e.id, []);

  return issues;
}

/** Résolve un moteur par ID — retourne null si inconnu (fail-closed). */
export function resolveEngine(id: string): EngineEntry | null {
  return ENGINE_MAP[id] ?? null;
}

/** Vérifie qu'un moteur peut être appelé par les scopes donnés. */
export function checkEnginePermission(
  engineId: string,
  scopes: string[],
): { allowed: boolean; missing: string[] } {
  const engine = ENGINE_MAP[engineId];
  if (!engine) return { allowed: false, missing: ["ENGINE_NOT_FOUND"] };
  const missing = engine.permissions.filter((p) => p !== "*" && !scopes.includes(p));
  return { allowed: missing.length === 0, missing };
}

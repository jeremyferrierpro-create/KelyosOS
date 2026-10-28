/**
 * KelyOS — Catalogue central des moteurs et skills (LOT 1).
 *
 * Source de vérité typée, consommée par le runtime. Chaque moteur et chaque skill
 * possède un identifiant stable, un contrat, un statut de maturité et des références
 * croisées. Les validations d'intégrité détectent automatiquement les références
 * invalides, les doublons et les capacités manquantes.
 */

/* ───────────────────────── Maturité ───────────────────────── */

/** Niveau de maturité d'un moteur (exclusif, ordinal). */
export type MaturityLevel =
  | "PLANNED"       // responsabilité définie, aucune implémentation
  | "SCAFFOLDED"    // structure et contrats présents
  | "IMPLEMENTED"   // logique réelle écrite, intégration possible incomplète
  | "INTEGRATED"    // accessible via registre + runtime prévu
  | "TESTED"        // tests ciblés exécutés, résultats conservés
  | "PROVEN"        // comportement démontré dans les conditions annoncées
  | "BLOCKED"       // dépendance ou contrainte empêche l'achèvement
  | "DEPRECATED";   // remplacé par une autre capacité

/** Statut de validation (indépendant de la maturité). */
export type ValidationStatus =
  | "UNVALIDATED"
  | "UNIT-PASSED"
  | "INTEGRATION-PASSED"
  | "E2E-PASSED"
  | "PROVEN-LIVE"
  | "CONTRACT-PROVEN"
  | "NOT_PROVEN"
  | "MISSING";

/* ───────────────────────── Familles ───────────────────────── */

export type EngineFamily =
  | "A-KERNEL"      // Noyau et gouvernance
  | "B-COGNITION"   // Cognition et orchestration
  | "C-KNOWLEDGE"   // Contexte, connaissance et mémoire
  | "D-DEV"         // Développement logiciel
  | "E-MULTIMODAL"  // Multimodalité
  | "F-INTEGRATION"; // Intégrations et exploitation

/* ───────────────────────── Contrat d'entrée/sortie ───────────────────────── */

/** Décrit le type d'entrée ou de sortie d'un moteur. */
export interface PortContract {
  /** Schéma JSON simplifié ou référence TypeScript nominale. */
  schema: string;
  /** Description humaine du contenu. */
  description: string;
}

/* ───────────────────────── Moteur ───────────────────────── */

export interface EngineEntry {
  /** Identifiant stable, indépendant du fichier (slug, non-numbered). */
  id: string;
  /** Numéro de référence historique (1-28), pour traçabilité avec l'audit Phase 0. */
  legacyNumber: number | null;
  name: string;
  version: string;
  description: string;
  family: EngineFamily;
  domain: string;
  responsibilities: string[];
  inputContract: PortContract;
  outputContract: PortContract;
  /** IDs des autres moteurs dont celui-ci dépend. */
  dependencies: string[];
  /** IDs des skills qui alimentent ce moteur. */
  skillRefs: string[];
  /** IDs des outils (tools) exposés par ce moteur. */
  toolRefs: string[];
  /** Permissions/scopes requis pour l'exécution. */
  permissions: string[];
  /** Mode d'exécution attendu. */
  executionMode: "server" | "client" | "hybrid" | "external";
  /** Ressources nécessaires (LLM, DB, GPU, etc.). */
  resourceRequirements: string[];
  /** Schéma de configuration (si configurable). */
  configurationSchema?: string;
  /** Contrat d'erreur : quels codes d'erreur ce moteur peut produire. */
  errorContract: string[];
  /** Références de preuve (tests, audits, phases). */
  evidence: string[];
  /** Statut de maturité. */
  implementationStatus: MaturityLevel;
  /** Statut de validation. */
  validationStatus: ValidationStatus;
  /** Limitations connues. */
  limitations: string[];
}

/* ───────────────────────── Skill ───────────────────────── */

export interface SkillEntry {
  /** Identifiant = nom du répertoire. */
  id: string;
  name: string;
  /** Chemin relatif depuis .agent/skills/. */
  path: string;
  description: string;
  /** Catégorie dérivée de la taxonomie. */
  category: SkillCategory;
  /** Modèle de raisonnement suggéré dans le frontmatter. */
  modelHint: string;
  /** Instructions principales (extrait du SKILL.md, pas le fichier entier). */
  summary: string;
  /** Ressources supplémentaires présentes (references/, assets/, etc.). */
  hasResources: boolean;
  /** Scripts trouvés (NE JAMAIS exécuter automatiquement). */
  scripts: string[];
  /** Outils ou permissions déclarés dans le SKILL.md. */
  declaredPermissions: string[];
  /** Origine et provenance. */
  provenance: string;
  /** Intégrité : le SKILL.md est-il lisible et parseable. */
  integrity: "VALID" | "INCOMPLETE" | "UNREADABLE";
  /** Statut de classification. */
  classification: "CLASSIFIED" | "UNCLASSIFIED" | "AMBIGUOUS";
  /** IDs des moteurs reliés à ce skill. */
  engineRefs: string[];
  /** Doublon potentiel avec un autre skill. */
  duplicateOf: string | null;
  /** Présent dans keep.txt. */
  inKeepList: boolean;
}

export type SkillCategory =
  | "SECURITY"
  | "ACCESSIBILITY"
  | "DATABASE"
  | "FRONTEND"
  | "BACKEND"
  | "DEVOPS"
  | "TESTING"
  | "DESIGN"
  | "DOCUMENTATION"
  | "ORCHESTRATION"
  | "GENERAL";

/* ───────────────────────── Crossing ───────────────────────── */

/** Relation moteur → skills (plusieurs-à-plusieurs). */
export interface EngineSkillMapping {
  engineId: string;
  skillIds: string[];
}

/** Relation skill → moteurs. */
export interface SkillEngineMapping {
  skillId: string;
  engineIds: string[];
}

/* ───────────────────────── Couverture ───────────────────────── */

export interface CoverageReport {
  generatedAt: string;
  totals: {
    engines: number;
    skills: number;
    skillsInKeepList: number;
    skillsClassified: number;
    skillsWithEngineRef: number;
    skillsWithoutEngineRef: number;
  };
  engineStatusBreakdown: Record<ValidationStatus, number>;
  engineMaturityBreakdown: Record<MaturityLevel, number>;
  skillCategoryBreakdown: Record<SkillCategory, number>;
  skillIntegrityBreakdown: Record<SkillEntry["integrity"], number>;
  familyBreakdown: Record<EngineFamily, { total: number; proven: number }>;
  issues: CatalogueIssue[];
}

export interface CatalogueIssue {
  severity: "ERROR" | "WARNING" | "INFO";
  type: "INVALID_REF" | "DUPLICATE" | "MISSING_ENGINE" | "ORPHAN_SKILL" | "INCOMPLETE_SKILL" | "CIRCULAR_DEP" | "ASYMMETRIC_REF";
  message: string;
  entity: string;
}

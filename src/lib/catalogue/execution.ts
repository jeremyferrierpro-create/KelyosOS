/**
 * KelyOS — LOT 2 · Interfaces communes des moteurs.
 *
 * Définit le contrat que tout moteur doit implémenter pour être résolu et
 * exécuté par le runtime. Le catalogue (LOT 1) fournit les métadonnées ;
 * cette interface fournit le comportement.
 *
 * Séparation stricte :
 * - `EngineDefinition` = métadonnées statiques (déjà dans le catalogue)
 * - `EngineInstance` = capacité d'exécution liée au registre runtime
 * - `EngineResolver` = résolution + validation + fail-closed
 */
import type { EngineEntry, MaturityLevel } from "./types";

/* ─────────────── Contrat d'exécution d'un moteur ─────────────── */

/** Contexte passé à tout moteur au moment de l'exécution. */
export interface EngineRunContext {
  /** Identifiant de corrélation de la requête courante. */
  correlationId: string;
  /** ID du tenant autorisé. */
  tenantId: string;
  /** ID du principal qui invoque. */
  principalId: string;
  /** Scopes accordés au principal. */
  scopes: string[];
  /** Signal d'annulation. */
  signal: AbortSignal;
}

/** Sortie normalisée d'un moteur. */
export interface EngineRunResult<T = unknown> {
  ok: boolean;
  engineId: string;
  correlationId: string;
  /** Résultat structuré si ok=true. */
  data?: T;
  /** Erreur structurée si ok=false. */
  error?: { code: string; message: string };
  /** Métadonnées d'exécution. */
  meta: {
    durationMs: number;
    /** Le moteur a-t-il réellement produit un effet, ou est-ce simulé ? */
    real: boolean;
    /** Niveau de maturité au moment de l'exécution. */
    maturity: MaturityLevel;
  };
}

/** Interface que toute instance de moteur doit respecter. */
export interface EngineInstance {
  /** L'ID stable doit correspondre au catalogue. */
  readonly engineId: string;
  /** Exécute le moteur avec ses entrées et le contexte. */
  run(input: unknown, ctx: EngineRunContext): Promise<EngineRunResult>;
}

/* ─────────────── Résolution et validation ─────────────── */

/** Erreur de résolution de moteur (fail-closed). */
export class EngineResolutionError extends Error {
  constructor(
    public readonly code: "ENGINE_NOT_FOUND" | "ENGINE_BLOCKED" | "ENGINE_DEPRECATED" | "SCOPE_DENIED",
    message: string,
    public readonly engineId?: string,
  ) {
    super(message);
    this.name = "EngineResolutionError";
  }
}

/** Résout un moteur par ID depuis le catalogue et vérifie son exécutabilité. */
export function resolveForExecution(
  engineId: string,
  catalogEntry: EngineEntry | null,
  scopes: string[],
): EngineEntry {
  if (!catalogEntry) {
    throw new EngineResolutionError("ENGINE_NOT_FOUND", `Moteur inconnu : "${engineId}".`, engineId);
  }
  if (catalogEntry.implementationStatus === "DEPRECATED") {
    throw new EngineResolutionError("ENGINE_DEPRECATED", `Moteur déprécié : "${engineId}".`, engineId);
  }
  if (catalogEntry.implementationStatus === "BLOCKED" || catalogEntry.implementationStatus === "PLANNED") {
    throw new EngineResolutionError(
      "ENGINE_BLOCKED",
      `Moteur non disponible : "${engineId}" (statut : ${catalogEntry.implementationStatus}).`,
      engineId,
    );
  }
  // Check permission scopes
  const missing = catalogEntry.permissions.filter((p) => p !== "*" && !scopes.includes(p));
  if (missing.length > 0) {
    throw new EngineResolutionError(
      "SCOPE_DENIED",
      `Scopes manquants pour "${engineId}" : ${missing.join(", ")}.`,
      engineId,
    );
  }
  return catalogEntry;
}

/* ─────────────── Chargement contrôlé des skills ─────────────── */

export interface SkillLoadRequest {
  skillId: string;
  /** Le moteur qui demande le skill. */
  engineId: string;
}

export interface SkillLoadResult {
  ok: boolean;
  skillId: string;
  /** Contenu du SKILL.md (instructions brutes, NON fiables). */
  instructions?: string;
  /** Erreur si le skill est introuvable ou invalide. */
  error?: string;
}

/**
 * Valide qu'un skill peut être chargé par un moteur donné.
 * Vérifie : existence, intégrité, et relation dans le catalogue.
 * NE charge PAS le contenu du fichier (c'est la responsabilité du caller).
 */
export function validateSkillLoad(
  request: SkillLoadRequest,
  skillExists: boolean,
  skillIntegrity: "VALID" | "INCOMPLETE" | "UNREADABLE",
  skillIsReferencedByEngine: boolean,
): SkillLoadResult {
  if (!skillExists) {
    return { ok: false, skillId: request.skillId, error: "Skill introuvable dans l'inventaire." };
  }
  if (skillIntegrity !== "VALID") {
    return { ok: false, skillId: request.skillId, error: `Skill non valide (intégrité : ${skillIntegrity}).` };
  }
  if (!skillIsReferencedByEngine) {
    return {
      ok: false,
      skillId: request.skillId,
      error: `Skill "${request.skillId}" n'est pas référencé par le moteur "${request.engineId}". Refus (principe du moindre privilège).`,
    };
  }
  return { ok: true, skillId: request.skillId };
}

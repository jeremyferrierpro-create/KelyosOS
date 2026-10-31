/**
 * Feature 006 (PHASE MOTEUR 03+19) — configuration du planificateur.
 *
 * Défauts D6 ratifiés : Ollama local sur bouclage, génération `qwen3:1.7b`,
 * embeddings `nomic-embed-text`. Surcharge **optionnelle** par variables
 * d'environnement. Ce module ne lit ni n'affiche jamais un `.env` : il ne
 * consomme que `process.env` de façon typée et bornée (constitution, sécurité).
 */

/** Hôte Ollama par défaut (bouclage uniquement, jamais 0.0.0.0). */
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
/** Modèle de génération ratifié par D6. */
export const DEFAULT_GEN_MODEL = "qwen3:1.7b";
/** Modèle d'embeddings ratifié par D6. */
export const DEFAULT_EMBED_MODEL = "nomic-embed-text";

/** Défauts de bornées de planification (plafonds explicites, SC-004). */
const DEFAULT_MAX_STEPS = 8;
const DEFAULT_PLAN_TIMEOUT_MS = 60_000; // cerveau à froid peut être lent ; au-delà → repli
const DEFAULT_STEP_TIMEOUT_MS = 15_000;
const DEFAULT_MISSION_TIMEOUT_MS = 40_000;

function envStr(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : fallback;
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Tronque la base URL (slash final) pour éviter les `//api/...`. */
function normalizeBase(url: string): string {
  return url.replace(/\/+$/, "");
}

export interface PlannerConfig {
  ollamaUrl: string;
  genModel: string;
  embedModel: string;
  maxSteps: number;
  planTimeoutMs: number;
  stepTimeoutMs: number;
  missionTimeoutMs: number;
}

/** Résout la configuration à chaque appel (lit `process.env` typé, borné). */
export function plannerConfig(): PlannerConfig {
  return {
    ollamaUrl: normalizeBase(envStr("OLLAMA_URL", DEFAULT_OLLAMA_URL)),
    genModel: envStr("OLLAMA_GEN_MODEL", DEFAULT_GEN_MODEL),
    embedModel: envStr("OLLAMA_EMBED_MODEL", DEFAULT_EMBED_MODEL),
    maxSteps: envInt("KELYOS_PLAN_MAX_STEPS", DEFAULT_MAX_STEPS, 1, 20),
    planTimeoutMs: envInt("KELYOS_PLAN_TIMEOUT_MS", DEFAULT_PLAN_TIMEOUT_MS, 1_000, 180_000),
    stepTimeoutMs: DEFAULT_STEP_TIMEOUT_MS,
    missionTimeoutMs: DEFAULT_MISSION_TIMEOUT_MS,
  };
}

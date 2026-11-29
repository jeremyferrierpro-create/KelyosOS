/**
 * Feature 006 (PHASE MOTEUR 03+19) — configuration du planificateur.
 *
 * Défauts D6 ratifiés : Ollama local sur bouclage, génération `qwen3:1.7b`,
 * embeddings `nomic-embed-text`. Surcharge **optionnelle** par variables
 * d'environnement. Ce module ne lit ni n'affiche jamais un `.env` : il ne
 * consomme que `process.env` de façon typée et bornée (constitution, sécurité).
 *
 * 10/11/2026 — routage par usage : chaque moteur/app choisit le modèle le plus
 * adapté (`OLLAMA_MODEL_CONVERSE/TOOLS/CODE`), avec repli sur `OLLAMA_GEN_MODEL`
 * puis le défaut D6. Liste fermée côté serveur : un nom hors liste est refusé
 * avant tout appel réseau (aucune injection de modèle).
 */

/** Hôte Ollama par défaut (bouclage uniquement, jamais 0.0.0.0). */
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
/** Modèle de génération ratifié par D6. */
export const DEFAULT_GEN_MODEL = "qwen3:1.7b";
/** Modèle d'embeddings ratifié par D6. */
export const DEFAULT_EMBED_MODEL = "nomic-embed-text";

/** Modèles Ollama installés sur le poste (mesuré `ollama list`, 11/11/2026) — inclut la gamme LFM-3 de Liquid AI. */
export const KNOWN_OLLAMA_MODELS = [
  "lfm3:1.7b",
  "lfm2.5:8b",
  "lfm2.5:24b",
  "hf.co/LiquidAI/LFM3-VL-2B-GGUF",
  "hf.co/LiquidAI/LFM3-Audio-2B-GGUF",
  "hf.co/LiquidAI/LFM3-Omni-2B-GGUF",
  "gemma4:e2b",
  "qwen3:4b",
  "qwen2.5-coder:3b",
  "qwen3:1.7b",
  "nomic-embed-text",
] as const;
export type KnownOllamaModel = (typeof KNOWN_OLLAMA_MODELS)[number];

/** Rôles d'usage : la conversation, les outils et le code n'ont pas le même besoin. */
export type OllamaModelRole = "converse" | "tools" | "code" | "doc" | "design";

/**
 * Affectation par défaut, mesurée sur les tailles : rapide / costaud / spécialisé.
 * 12/11/2026 — benchmark routeur vocal (`scripts/bench-voice-router.ts`, 10 cas FR) :
 * lfm2.5:8b, qwen3:4b, lfm3:1.7b et qwen3:1.7b extraient LES MÊMES 5 intentions
 * valides ; lfm3:1.7b répond en ~1,5 s contre ~4,1 s pour lfm2.5:8b. Le rôle `tools`
 * bascule sur lfm3:1.7b — `OLLAMA_MODEL_TOOLS` reste le réglage de repli.
 */
export const DEFAULT_ROLE_MODELS: Record<OllamaModelRole, string> = {
  converse: "lfm3:1.7b",
  tools: "lfm3:1.7b",
  // 15/11/2026 — bench-all-models.ts (13 modèles × 3 rôles, JSON bench-all-models.json) :
  // qwen2.5-coder:3b = code propre + exemple d'usage, 3 s ; lfm3:1.7b correct mais
  // sans la spécialisation. qwen3:4b/lfm2.5 fuient leur raisonnement même avec
  // think:false — écartés du rôle code comme du rôle converse.
  code: "qwen2.5-coder:3b",
  // 29/11/2026 — spec 079 : rôle documentaire du moteur multi-passes.
  // Défaut = converse tant qu'aucun bench dédié n'a mesuré un meilleur
  // modèle pour la rédaction longue (honnêteté : pas de choix inventé).
  doc: "lfm3:1.7b",
  // 29/11/2026 — spec 080 : repli direction créative design (palette
  // JSON) quand ni le brief ni le catalogue ui-ux ne suffisent.
  // Défaut = converse : pas de modèle « vision » dédié mesuré.
  design: "lfm3:1.7b",
};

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
  /** Modèle par rôle, résolu au démarrage (env → défaut). */
  roleModels: Record<OllamaModelRole, string>;
}

/** Résout le modèle d'un rôle : `OLLAMA_MODEL_<ROLE>` → `OLLAMA_GEN_MODEL` → défaut. */
export function modelForRole(role: OllamaModelRole, cfg?: Pick<PlannerConfig, "genModel" | "roleModels">): string {
  const fromRole = cfg?.roleModels?.[role]?.trim();
  if (fromRole && (KNOWN_OLLAMA_MODELS as readonly string[]).includes(fromRole)) return fromRole;
  const gen = cfg?.genModel?.trim();
  if (gen && (KNOWN_OLLAMA_MODELS as readonly string[]).includes(gen)) return gen;
  return DEFAULT_ROLE_MODELS[role];
}

/** Résout la configuration à chaque appel (lit `process.env` typé, borné). */
export function plannerConfig(): PlannerConfig {
  const genModel = envStr("OLLAMA_GEN_MODEL", DEFAULT_GEN_MODEL);
  const pick = (env: string, fallback: string): string => {
    const v = envStr(env, fallback).trim();
    return (KNOWN_OLLAMA_MODELS as readonly string[]).includes(v) ? v : fallback;
  };
  return {
    ollamaUrl: normalizeBase(envStr("OLLAMA_URL", DEFAULT_OLLAMA_URL)),
    genModel,
    embedModel: envStr("OLLAMA_EMBED_MODEL", DEFAULT_EMBED_MODEL),
    maxSteps: envInt("KELYOS_PLAN_MAX_STEPS", DEFAULT_MAX_STEPS, 1, 20),
    planTimeoutMs: envInt("KELYOS_PLAN_TIMEOUT_MS", DEFAULT_PLAN_TIMEOUT_MS, 1_000, 180_000),
    stepTimeoutMs: DEFAULT_STEP_TIMEOUT_MS,
    missionTimeoutMs: DEFAULT_MISSION_TIMEOUT_MS,
    roleModels: {
      converse: pick("OLLAMA_MODEL_CONVERSE", DEFAULT_ROLE_MODELS.converse),
      tools: pick("OLLAMA_MODEL_TOOLS", DEFAULT_ROLE_MODELS.tools),
      code: pick("OLLAMA_MODEL_CODE", DEFAULT_ROLE_MODELS.code),
      doc: pick("OLLAMA_MODEL_DOC", DEFAULT_ROLE_MODELS.doc),
      design: pick("OLLAMA_MODEL_DESIGN", DEFAULT_ROLE_MODELS.design),
    },
  };
}

// @kelyos/governor/config — FOUNDATION-14 single source of Governor truth.
// The VRAM caps and the local-model admission budget were previously scattered
// as hardcoded constants across registry.ts. They are consolidated here into ONE
// configuration, resolved from the environment with bounded validation, and the
// registry/governor import these defaults. Nothing here touches the network or
// a model; this is pure, deterministic policy data.
//
// Target hardware (mission §CONTRAINTe): Quadro P2000, 5120 MiB VRAM. A local
// model must fit UNDER the 3.5 GiB (3584 MiB) admission budget; anything bigger
// is NON-ADMISSIBLE (never a RAM/swap fallback). These are POLICY defaults, not
// a universal physical truth, and are overridable per deployment.

import type { ResourceBudget } from "@kelyos/contracts";

export class GovernorConfigError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "GovernorConfigError";
    this.code = code;
  }
}

export interface GovernorConfig {
  vramTotalMiB: number;
  vramCapMiB: number;
  localModelBudgetMiB: number;
  maxLoadedModels: number;
  maxConcurrency: number;
  queueMax: number;
  /** Conservative POLICY ceiling (not a model measurement) used as the context
   *  window ONLY when neither a request hint nor a registry-documented window is
   *  known. It never gates by default (minRequired stays null); it exists so the
   *  ceiling is a positive, deterministic number rather than an invented measure. */
  defaultContextCeilingTokens: number;
}

/** Physical VRAM of the reference GPU (planning ceiling). */
export const DEFAULT_VRAM_TOTAL_MIB = 5120;
/** Hard safety cap after WDDM overhead (was registry's VRAM_CAP_MIB). */
export const DEFAULT_VRAM_CAP_MIB = 4600;
/** A local model must stay strictly UNDER this to be admissible (3.5 GiB). */
export const DEFAULT_LOCAL_MODEL_BUDGET_MIB = 3584;
export const DEFAULT_MAX_LOADED_MODELS = 1;
export const DEFAULT_MAX_CONCURRENCY = 1;
export const DEFAULT_QUEUE_MAX = 20;
/** Safe default window for the small admissible local models (policy, not a measure). */
export const DEFAULT_CONTEXT_CEILING_TOKENS = 8192;

export const DEFAULT_GOVERNOR_CONFIG: GovernorConfig = {
  vramTotalMiB: DEFAULT_VRAM_TOTAL_MIB,
  vramCapMiB: DEFAULT_VRAM_CAP_MIB,
  localModelBudgetMiB: DEFAULT_LOCAL_MODEL_BUDGET_MIB,
  maxLoadedModels: DEFAULT_MAX_LOADED_MODELS,
  maxConcurrency: DEFAULT_MAX_CONCURRENCY,
  queueMax: DEFAULT_QUEUE_MAX,
  defaultContextCeilingTokens: DEFAULT_CONTEXT_CEILING_TOKENS,
};

/** Parse one positive-integer env var, bounded to [min,max]; absent => default.
 *  An out-of-range OR malformed value is REJECTED fail-closed (never silently
 *  ignored), because a wrong VRAM cap is a hardware-safety decision. */
function readInt(env: NodeJS.ProcessEnv, key: string, def: number, min: number, max: number): number {
  const raw = (env[key] ?? "").trim();
  if (raw === "") return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new GovernorConfigError(
      "GOVERNOR_CONFIG_INVALID",
      `${key} must be an integer in ${min}..${max} (got ${JSON.stringify(raw)})`,
    );
  }
  return n;
}

/** ENV-only, bounded, fail-closed configuration (mirrors resolveOllamaConfig).
 *  Never reads DATABASE_URL and never emits a secret. */
export function resolveGovernorConfig(env: NodeJS.ProcessEnv = process.env): GovernorConfig {
  const vramTotalMiB = readInt(env, "KELYOS_VRAM_TOTAL_MIB", DEFAULT_VRAM_TOTAL_MIB, 256, 131072);
  const vramCapMiB = readInt(env, "KELYOS_VRAM_CAP_MIB", DEFAULT_VRAM_CAP_MIB, 256, 131072);
  const localModelBudgetMiB = readInt(env, "KELYOS_LOCAL_MODEL_BUDGET_MIB", DEFAULT_LOCAL_MODEL_BUDGET_MIB, 256, 131072);
  const maxLoadedModels = readInt(env, "KELYOS_MAX_LOADED_MODELS", DEFAULT_MAX_LOADED_MODELS, 1, 8);
  const maxConcurrency = readInt(env, "KELYOS_MAX_AI_CONCURRENCY", DEFAULT_MAX_CONCURRENCY, 1, 8);
  const queueMax = readInt(env, "KELYOS_GOVERNOR_QUEUE_MAX", DEFAULT_QUEUE_MAX, 1, 1000);
  const defaultContextCeilingTokens = readInt(env, "KELYOS_CONTEXT_CEILING_TOKENS", DEFAULT_CONTEXT_CEILING_TOKENS, 1, 1048576);
  // Ordering safety: the local admission budget must never exceed the hard cap.
  if (localModelBudgetMiB > vramCapMiB) {
    throw new GovernorConfigError(
      "GOVERNOR_CONFIG_INVALID",
      `KELYOS_LOCAL_MODEL_BUDGET_MIB (${localModelBudgetMiB}) cannot exceed KELYOS_VRAM_CAP_MIB (${vramCapMiB})`,
    );
  }
  return { vramTotalMiB, vramCapMiB, localModelBudgetMiB, maxLoadedModels, maxConcurrency, queueMax, defaultContextCeilingTokens };
}

/** Build a deterministic ResourceBudget from a config + a model's declared VRAM
 *  estimate + a context window. Unknown dimensions stay null (UNKNOWN). The
 *  vram breakdown is NOT a measurement; it is a planning decomposition. */
export function resourceBudgetFrom(
  cfg: GovernorConfig,
  opts: { modelWeightMiB?: number | null; contextTokens?: number | null; minRequiredTokens?: number | null } = {},
): ResourceBudget {
  return {
    vram: {
      modelWeightMiB: opts.modelWeightMiB ?? null,
      kvCacheMiB: null,
      contextMiB: null,
      runtimeOverheadMiB: null,
      gpuAllocationMiB: cfg.vramCapMiB,
    },
    ramMiB: null,
    cpu: { maxThreads: null },
    durationMs: null,
    maxLoadedModels: cfg.maxLoadedModels,
    concurrency: { gpu: cfg.maxConcurrency, task: null, cpu: null, audio: null },
    context: {
      maxContextTokens: opts.contextTokens ?? 1,
      minRequiredTokens: opts.minRequiredTokens ?? null,
    },
  };
}

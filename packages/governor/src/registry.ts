// @kelyos/governor/registry — deterministic model registry (F01 + FOUNDATION-07).
// Figures from OS2 config/llm_registry.json via blueprint §models.
// Local budget: Quadro P2000 5120 MiB, usable cap 4600 MiB (WDDM overhead).
// F07 §3/§17: registry estimates are NOT measured runtime VRAM. A CANDIDATE is
// never implicitly promoted to CERTIFIED; anything unmeasured stays UNKNOWN.
// FOUNDATION-14: the VRAM caps are sourced from the SINGLE config module
// (config.ts) rather than scattered literals; a local model must additionally
// fit the < 3.5 GiB admission budget to be admissible.

import { DEFAULT_GOVERNOR_CONFIG, type GovernorConfig } from "./config.js";

export const VRAM_TOTAL_MIB = DEFAULT_GOVERNOR_CONFIG.vramTotalMiB;
export const VRAM_CAP_MIB = DEFAULT_GOVERNOR_CONFIG.vramCapMiB;
export const MAX_LOCAL_AI_CONCURRENCY = DEFAULT_GOVERNOR_CONFIG.maxConcurrency;
export const MAX_LOADED_MODELS = DEFAULT_GOVERNOR_CONFIG.maxLoadedModels;
export const QUEUE_MAX = DEFAULT_GOVERNOR_CONFIG.queueMax;

export type ModelStatus = "CERTIFIED_DEFAULT" | "CANDIDATE" | "FORBIDDEN" | "EXTERNAL_ONLY";

/** F07 §3 certification tier (distinct from the runtime allow/deny status). */
export const MODEL_CERTIFICATIONS = ["CERTIFIED", "CANDIDATE", "UNLISTED"] as const;
export type ModelCertification = (typeof MODEL_CERTIFICATIONS)[number];

/** F07 §3 availability view. UNKNOWN until a real probe/measurement is done. */
export type ModelAvailability = "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN";

export interface ModelEntry {
  modelId: string;
  task: string;
  estimatedVramMiB: number;
  status: ModelStatus;
  localAllowed: boolean;
  // -- FOUNDATION-07 additive metadata ---------------------------------------
  provider: string;
  capabilities: string[];
  /** Token window when documented; null stays UNKNOWN (never invented). */
  contextSizeTokens: number | null;
  licenseClass: string;
  certification: ModelCertification;
  availability: ModelAvailability;
  /** Allowed tenants/policies; null => governed by the status/local gate only. */
  allowedTenants: string[] | null;
  /** FOUNDATION-14: relative inference cost (a planning value, NOT a measure);
   *  absent/null => UNKNOWN. Never invented and never used as a safety bound. */
  cost?: number | null;
}

export const MODEL_REGISTRY: ModelEntry[] = [
  {
    modelId: "lfm2.5-2.6b-q4_k_m",
    task: "chat",
    estimatedVramMiB: 1740,
    status: "CERTIFIED_DEFAULT",
    localAllowed: true,
    provider: "local",
    capabilities: ["chat", "plan", "code"],
    contextSizeTokens: null,
    licenseClass: "CERTIFIED",
    certification: "CERTIFIED",
    availability: "UNKNOWN",
    allowedTenants: null,
  },
  {
    modelId: "nomic-embed-text",
    task: "embedding",
    estimatedVramMiB: 310,
    status: "CERTIFIED_DEFAULT",
    localAllowed: true,
    provider: "local",
    capabilities: ["embedding"],
    contextSizeTokens: 2048,
    licenseClass: "Apache-2.0",
    certification: "CERTIFIED",
    availability: "UNKNOWN",
    allowedTenants: null,
  },
  {
    modelId: "moondream:1.8b",
    task: "vision",
    estimatedVramMiB: 1230,
    status: "CERTIFIED_DEFAULT",
    localAllowed: true,
    provider: "local",
    capabilities: ["vision", "chat"],
    contextSizeTokens: null,
    licenseClass: "Apache-2.0",
    certification: "CERTIFIED",
    availability: "UNKNOWN",
    allowedTenants: null,
  },
  {
    // FOUNDATION-28 — the FIRST genuinely MEASURED + CERTIFIED local model.
    // Unlike the planning-only entries above, this certification rests on a REAL
    // hardware measurement on the target Quadro P2000 (5120 MiB, ~3943 MiB free):
    // the model was pulled (1.4 GB), loaded, inferred sequentially (no OOM) and
    // released. Driving it through the GOVERNED path at the backend default
    // context measured a PEAK of 2784 MiB GPU used (2226 MiB still free), a
    // resident model footprint of ~1708 MiB over the ~1076 MiB idle baseline; VRAM
    // returned cleanly to baseline on release. estimatedVramMiB records that
    // MEASURED footprint, held comfortably under the 3584 MiB local admission
    // budget. availability is MEASURED (the model is installed), not assumed from
    // a name/config. It is reached ONLY through the governed Governor -> Gateway
    // -> single provider-frontier path (guards 14a/14n/14p).
    modelId: "qwen3:1.7b",
    task: "chat",
    estimatedVramMiB: 1708,
    status: "CERTIFIED_DEFAULT",
    localAllowed: true,
    provider: "local",
    capabilities: ["chat", "plan"],
    contextSizeTokens: null,
    licenseClass: "Apache-2.0",
    certification: "CERTIFIED",
    availability: "AVAILABLE",
    allowedTenants: null,
    cost: null,
  },
  {
    modelId: "llama3.1:8b",
    task: "chat",
    estimatedVramMiB: 4900,
    status: "EXTERNAL_ONLY",
    localAllowed: false,
    provider: "external",
    capabilities: ["chat", "plan"],
    contextSizeTokens: 128000,
    licenseClass: "Llama-3.1",
    // Declared CANDIDATE in the blueprint. Never auto-promoted to CERTIFIED,
    // and still EXTERNAL_ONLY for the local runtime gate (F01 preserved).
    certification: "CANDIDATE",
    availability: "UNKNOWN",
    allowedTenants: null,
  },
  // -- FOUNDATION-14: small candidate models studied by the mission (F13 §10). --
  // These are DECLARED with a PLANNING estimate only. Nothing is installed or
  // downloaded here, and none is MEASURED: availability stays UNKNOWN until a
  // real probe; certification stays CANDIDATE until real evidence is supplied.
  // They are small enough to fit the < 3.5 GiB local admission budget.
  {
    modelId: "qwen3:0.6b",
    task: "chat",
    estimatedVramMiB: 500,
    status: "CANDIDATE",
    localAllowed: true,
    provider: "local",
    capabilities: ["chat"],
    contextSizeTokens: null,
    licenseClass: "UNVERIFIED",
    certification: "CANDIDATE",
    availability: "UNKNOWN",
    allowedTenants: null,
    cost: null,
  },
  {
    modelId: "qwen2.5:3b",
    task: "chat",
    estimatedVramMiB: 2200,
    status: "CANDIDATE",
    localAllowed: true,
    provider: "local",
    capabilities: ["chat", "code"],
    contextSizeTokens: null,
    licenseClass: "UNVERIFIED",
    certification: "CANDIDATE",
    availability: "UNKNOWN",
    allowedTenants: null,
    cost: null,
  },
  {
    modelId: "llama3.2:3b",
    task: "chat",
    estimatedVramMiB: 2100,
    status: "CANDIDATE",
    localAllowed: true,
    provider: "local",
    capabilities: ["chat"],
    contextSizeTokens: null,
    licenseClass: "UNVERIFIED",
    certification: "CANDIDATE",
    availability: "UNKNOWN",
    allowedTenants: null,
    cost: null,
  },
  {
    modelId: "phi3:mini",
    task: "chat",
    estimatedVramMiB: 2300,
    status: "CANDIDATE",
    localAllowed: true,
    provider: "local",
    capabilities: ["chat"],
    contextSizeTokens: null,
    licenseClass: "UNVERIFIED",
    certification: "CANDIDATE",
    availability: "UNKNOWN",
    allowedTenants: null,
    cost: null,
  },
];

export const FORBIDDEN_LOCAL_MODELS = [
  "hermes3:8b",
  "deepseek-r1:8b",
  "deepseek-coder-v2:16b",
  "ornith:9b",
  "qwen3-embedding:4b",
  "llama3.1:8b",
];

export class ModelRegistryError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "ModelRegistryError";
    this.code = code;
  }
}

export function findModel(modelId: string): ModelEntry | undefined {
  return MODEL_REGISTRY.find((m) => m.modelId === modelId);
}

/** True when a model may run locally: known or unknown-but-small is DENIED by default (fail-closed). */
export function isLocalAllowed(modelId: string, cfg: GovernorConfig = DEFAULT_GOVERNOR_CONFIG): boolean {
  if (FORBIDDEN_LOCAL_MODELS.includes(modelId)) return false;
  const entry = findModel(modelId);
  if (!entry) return false; // unknown model => fail-closed, explicit DENY
  if (!entry.localAllowed) return false;
  if (entry.estimatedVramMiB > cfg.vramCapMiB) return false;
  // FOUNDATION-14 §4: a local model must fit STRICTLY UNDER the 3.5 GiB budget.
  if (entry.estimatedVramMiB >= cfg.localModelBudgetMiB) return false;
  return true;
}

export function localDenyReason(modelId: string, cfg: GovernorConfig = DEFAULT_GOVERNOR_CONFIG): string {
  if (FORBIDDEN_LOCAL_MODELS.includes(modelId)) return "MODEL_FORBIDDEN_LOCAL";
  const entry = findModel(modelId);
  if (!entry) return "MODEL_UNKNOWN_DENY";
  if (!entry.localAllowed) return "MODEL_EXTERNAL_ONLY";
  if (entry.estimatedVramMiB > cfg.vramCapMiB) return "MODEL_EXCEEDS_VRAM_CAP";
  if (entry.estimatedVramMiB >= cfg.localModelBudgetMiB) return "MODEL_EXCEEDS_LOCAL_BUDGET";
  return "MODEL_DENIED";
}

// -- FOUNDATION-07 registry queries ----------------------------------------

export function listModels(): readonly ModelEntry[] {
  return MODEL_REGISTRY;
}

export function getModel(modelId: string): ModelEntry | undefined {
  return findModel(modelId);
}

export function modelCapabilities(modelId: string): string[] {
  return findModel(modelId)?.capabilities ?? [];
}

export function isCertified(modelId: string): boolean {
  return findModel(modelId)?.certification === "CERTIFIED";
}

/** Evidence of a REAL hardware measurement. In this phase nothing is measured,
 *  so no caller legitimately holds one — that is exactly why a CANDIDATE can
 *  never be promoted implicitly (F07-12). */
export interface CertificationEvidence {
  measuredVramMiB: number;
  benchmark: string;
}

/** Certification promotion is explicit and evidence-gated. A CANDIDATE or
 *  UNLISTED model can only become CERTIFIED with a supplied measurement;
 *  without it, the promotion is REFUSED (fail-closed, never implicit). */
export function certifyModel(modelId: string, evidence?: CertificationEvidence): ModelEntry {
  const entry = findModel(modelId);
  if (!entry) throw new ModelRegistryError("MODEL_UNKNOWN_DENY", `unknown model ${modelId}`);
  if (entry.certification === "CERTIFIED") return entry;
  const valid =
    evidence &&
    typeof evidence.measuredVramMiB === "number" &&
    evidence.measuredVramMiB > 0 &&
    typeof evidence.benchmark === "string" &&
    evidence.benchmark.trim().length > 0;
  if (!valid) {
    throw new ModelRegistryError(
      "MODEL_CERTIFICATION_REFUSED",
      `${modelId} is ${entry.certification}; promotion to CERTIFIED requires real measured evidence`,
    );
  }
  return { ...entry, certification: "CERTIFIED" };
}

/** Registry estimate (a planning number, NOT a measurement). */
export function estimateVramMiB(modelId: string): number | null {
  return findModel(modelId)?.estimatedVramMiB ?? null;
}

/** F07 §13/§17: measured runtime VRAM. Always UNKNOWN in this phase — the
 *  registry estimate must never be presented as a real memory measurement. */
export function measuredVramMiB(modelId: string): { value: number | null; source: "MEASURED" | "UNKNOWN" } {
  if (!findModel(modelId)) return { value: null, source: "UNKNOWN" };
  // No hardware measurement has been performed; we never fabricate one.
  return { value: null, source: "UNKNOWN" };
}

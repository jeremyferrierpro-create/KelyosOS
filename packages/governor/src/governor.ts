// @kelyos/governor/governor — ResourceGovernor, the ONLY AI decision door.
// MAX_LOCAL_AI_CONCURRENCY = 1, MAX_LOADED_MODELS = 1. Exclusive swap.
// Never forces a load: incompatible requests get an explicit DENY/DEFER.
// FOUNDATION-15: the LOCAL admission (eligibility + budget + context + GPU
// availability) is delegated to the SINGLE policy function `decideAdmission`.
// ResourceGovernor remains the only stateful door (slot + queue bookkeeping and
// the external-fallback mapping); it does NOT re-implement an admission policy.
// There is therefore exactly ONE effective admission authority in the runtime.

import type {
  DecisionRecord,
  GovernorRequest,
  GovernorVerdict,
} from "@kelyos/contracts";
import { validateGovernorRequest } from "@kelyos/contracts";
import {
  MAX_LOADED_MODELS,
  MAX_LOCAL_AI_CONCURRENCY,
  QUEUE_MAX,
  VRAM_CAP_MIB,
  VRAM_TOTAL_MIB,
  findModel,
  isLocalAllowed,
  localDenyReason,
} from "./registry.js";
import {
  DEFAULT_GOVERNOR_CONFIG,
  resourceBudgetFrom,
  type GovernorConfig,
} from "./config.js";
import { decideAdmission, type SlotState } from "./admission.js";

export interface GovernorState {
  residentModel: string | null;
  activeCount: number;
  queueDepth: number;
  maxConcurrency: number;
  maxLoadedModels: number;
  vramCapMiB: number;
  vramTotalMiB: number;
  vramUsedMiB: number;
}

interface QueueEntry {
  requestId: string;
  modelId: string;
}

export class ResourceGovernor {
  private residentModel: string | null = null;
  private activeCount = 0;
  private queue: QueueEntry[] = [];
  private lastRecord: DecisionRecord | null = null;
  /** FOUNDATION-15: the injected Governor policy (VRAM budget, context ceiling,
   *  concurrency, queue). Defaults to the single-source DEFAULT_GOVERNOR_CONFIG. */
  private readonly cfg: GovernorConfig;

  constructor(cfg: GovernorConfig = DEFAULT_GOVERNOR_CONFIG) {
    this.cfg = cfg;
  }

  getState(): GovernorState {
    return {
      residentModel: this.residentModel,
      activeCount: this.activeCount,
      queueDepth: this.queue.length,
      maxConcurrency: this.cfg.maxConcurrency,
      maxLoadedModels: this.cfg.maxLoadedModels,
      vramCapMiB: this.cfg.vramCapMiB,
      vramTotalMiB: this.cfg.vramTotalMiB,
      vramUsedMiB: this.estimateVram(),
    };
  }

  lastDecision(): DecisionRecord | null {
    return this.lastRecord;
  }

  private estimateVram(): number {
    if (!this.residentModel) return 0;
    return findModel(this.residentModel)?.estimatedVramMiB ?? 0;
  }

  decide(req: GovernorRequest): GovernorVerdict {
    const validity = validateGovernorRequest(req);
    const ai = req?.aiRequest;
    const taskClass = req?.taskClass ?? "L2_LOCAL_AI";
    const requestedModel = ai?.modelId ?? null;
    const base = {
      taskClass,
      tenantId: ai?.tenantId ?? "",
      traceId: ai?.traceId ?? "",
      requestedModel,
      activeModel: this.residentModel,
    };
    const emit = (v: GovernorVerdict): GovernorVerdict => {
      this.lastRecord = { ...base, governorVerdict: v.verdict, reason: v.reason, degraded: v.degraded };
      return v;
    };

    // 1. Structural validation.
    if (!validity.ok) {
      const first = validity.errors[0] ?? "INVALID_REQUEST";
      if (first.startsWith("TENANT_MISSING"))
        return emit({ verdict: "DENY", reason: "TENANT_MISSING", degraded: true });
      if (first.startsWith("TRACE_MISSING"))
        return emit({ verdict: "DENY", reason: "TRACE_MISSING", degraded: true });
      return emit({ verdict: "DENY", reason: "INVALID_REQUEST", degraded: true });
    }

    // 2. External path (L3). Permission/privacy, orthogonal to resource
    //    admission: the external provider only ever receives an ALREADY-ALLOWED
    //    demand, and NEVER a GPU escalation (mission §10/§16).
    if (taskClass === "L3_EXTERNAL_AI") {
      const ok =
        ai.allowCloudFallback === true &&
        ai.explicitOptIn === true &&
        ai.redacted === true &&
        (ai.dataClass === "PUBLIC" || ai.dataClass === "INTERNAL");
      if (!ok) {
        const reason =
          ai.dataClass === "CONFIDENTIAL" || ai.dataClass === "SENSITIVE"
            ? "PRIVACY_GATE_DENY"
            : "EXTERNAL_OPTIN_REQUIRED";
        return emit({ verdict: "DENY", reason, degraded: true });
      }
      return emit({ verdict: "FALLBACK_EXTERNAL", reason: "EXTERNAL_OPTIN_OK", degraded: false });
    }

    // 3-5. LOCAL admission is decided by the SINGLE policy function
    //      `decideAdmission` (FOUNDATION-15). ResourceGovernor supplies the
    //      budget + context (built from the config + registry, with transient
    //      request hints) and the current slot state, then performs ONLY the
    //      stateful scheduling (occupy / enqueue) and the verdict mapping.
    const model = findModel(ai.modelId);
    const ctxMax = ai.contextMaxTokens ?? model?.contextSizeTokens ?? this.cfg.defaultContextCeilingTokens;
    const minReq = ai.contextMinRequiredTokens ?? null;
    const budget = resourceBudgetFrom(this.cfg, {
      modelWeightMiB: model?.estimatedVramMiB ?? null,
      contextTokens: ctxMax,
      minRequiredTokens: minReq,
    });
    const slot: SlotState = {
      gpuBusy: this.activeCount >= this.cfg.maxConcurrency,
      queueDepth: this.queue.length,
      residentModel: this.residentModel,
    };
    const ar = decideAdmission({
      cfg: this.cfg,
      modelId: ai.modelId,
      model,
      budget,
      context: { maxContextTokens: ctxMax, minRequiredTokens: minReq },
      contextText: ai.prompt ?? "",
      slot,
    });

    const canFallBack =
      ai.allowCloudFallback === true &&
      ai.explicitOptIn === true &&
      ai.redacted === true &&
      (ai.dataClass === "PUBLIC" || ai.dataClass === "INTERNAL");

    switch (ar.verdict) {
      case "FAIL_CLOSED":
        // A budget we cannot reason about is a fail-closed DENY (never a guess).
        return emit({ verdict: "DENY", reason: "INVALID_REQUEST", degraded: true, admissionVerdict: "FAIL_CLOSED", admissionReason: ar.reason });

      case "DENY": {
        // A locally-ineligible model with a valid cloud opt-in may fall back to
        // the EXTERNAL provider — NEVER a GPU escalation. Other denials are final
        // (MODEL_TOO_LARGE / CONTEXT_TOO_LARGE stay distinct in admissionReason).
        const modelEligibilityDeny =
          ar.reason === "MODEL_UNKNOWN" || ar.reason === "MODEL_FORBIDDEN_LOCAL" || ar.reason === "MODEL_TOO_LARGE";
        if (modelEligibilityDeny && canFallBack) {
          return emit({ verdict: "FALLBACK_EXTERNAL", reason: ar.reason, degraded: false, admissionVerdict: "DENY", admissionReason: ar.reason });
        }
        return emit({ verdict: "DENY", reason: ar.reason, degraded: true, admissionVerdict: "DENY", admissionReason: ar.reason });
      }

      case "DEFER": {
        // GPU busy: schedule on the single exclusive slot, never force a load.
        // A full queue is an explicit back-pressure DENY (pre-F15 contract).
        if (this.queue.length >= this.cfg.queueMax) {
          return emit({ verdict: "DENY", reason: "QUEUE_FULL_RETRY_LATER", retryAfterMs: 5000, degraded: true, admissionVerdict: "DEFER", admissionReason: ar.reason });
        }
        const pos = this.queue.length + 1;
        this.queue.push({ requestId: ai.requestId, modelId: ai.modelId });
        const reason =
          this.residentModel && this.residentModel !== ai.modelId ? "MODEL_SWAP_EXCLUSIVE_BUSY" : "SLOT_BUSY";
        return emit({ verdict: "DEFER", reason, queuePos: pos, retryAfterMs: 2000, degraded: false, admissionVerdict: "DEFER", admissionReason: ar.reason });
      }

      case "ADMIT":
      default: {
        // ADMIT: occupy the single slot. This is the ONLY producer of ALLOW.
        this.activeCount = this.cfg.maxConcurrency;
        this.residentModel = ai.modelId;
        return emit({ verdict: "ALLOW", reason: "SLOT_GRANTED", degraded: false, admissionVerdict: "ADMIT", admissionReason: ar.reason });
      }
    }
  }

  /** Release the single slot (unload semantics). Safe to call when idle. */
  release(modelId?: string): void {
    if (modelId && this.residentModel && modelId !== this.residentModel) return;
    this.activeCount = 0;
    // Dequeue next waiter implicitly frees ordering; resident stays until swap.
    this.queue.shift();
    if (this.queue.length === 0) this.residentModel = null;
    else this.residentModel = this.queue[0]?.modelId ?? null;
  }

  reset(): void {
    this.residentModel = null;
    this.activeCount = 0;
    this.queue = [];
    this.lastRecord = null;
  }
}

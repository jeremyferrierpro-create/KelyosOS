// @kelyos/governor/admission — FOUNDATION-14 measured admission decision (§6).
// A PURE, deterministic function that turns (config + model + budget + context +
// slot state) into one of ADMIT / DEFER / DENY / FAIL_CLOSED. It performs NO
// network call and loads NOTHING: it only DECIDES. The ResourceGovernor remains
// the single AI door; this is its budget/context/slot policy, factored out so it
// can be tested and reasoned about in isolation (mission §6, example:
//   qwen3:0.6b -> budget OK -> ADMIT).
//
// Ordering encodes the hardware-safety priority from the mission §4:
//   1. structurally invalid budget  -> FAIL_CLOSED (cannot reason safely);
//   2. model not locally admissible -> DENY (UNKNOWN / FORBIDDEN / TOO_LARGE).
//      A too-large model is NEVER loaded, even if the GPU were free;
//   3. context over its ceiling     -> DENY CONTEXT_TOO_LARGE (no escalation);
//   4. GPU busy                     -> DEFER GPU_BUSY;
//   5. queue full                   -> DENY QUEUE_FULL;
//   6. exclusive swap conflict      -> DEFER MODEL_SWAP_EXCLUSIVE_BUSY;
//   7. otherwise                    -> ADMIT.
// The three refusals stay DISTINCT: MODEL_TOO_LARGE vs CONTEXT_TOO_LARGE vs
// RESOURCE_UNAVAILABLE/GPU_BUSY (never collapsed into one generic denial).

import type { AdmissionResult, AdmissionReason, ResourceBudget, ContextBudget } from "@kelyos/contracts";
import { validateResourceBudget } from "@kelyos/contracts";
import { type GovernorConfig } from "./config.js";
import { isLocalAllowed, localDenyReason } from "./registry.js";
import { evaluateContextBudget } from "./context-budget.js";

/** Snapshot of the exclusive GPU/slot at decision time. No IO — the caller
 *  (ResourceGovernor / ledger) reads its own state and passes it down. */
export interface SlotState {
  /** GPU (the single local slot) is currently reserved by another inference. */
  gpuBusy: boolean;
  /** Waiting queue depth right now. */
  queueDepth: number;
  /** Model currently resident in the slot, if any. */
  residentModel: string | null;
}

export interface AdmissionInput {
  cfg: GovernorConfig;
  modelId: string;
  /** The model entry from the registry. null/undefined => UNKNOWN model. */
  model: { estimatedVramMiB: number } | null | undefined;
  budget: ResourceBudget;
  context: ContextBudget;
  /** Optional context body to measure/reduce before admission (never persisted). */
  contextText?: string;
  slot: SlotState;
}

const RETRY_DEFER_MS = 2000;
const RETRY_QUEUE_MS = 5000;

function result(
  verdict: AdmissionResult["verdict"],
  reason: AdmissionReason,
  input: AdmissionInput,
  extra: Partial<AdmissionResult> = {},
): AdmissionResult {
  return {
    verdict,
    reason,
    modelId: input.modelId,
    degraded: verdict === "DENY" || verdict === "FAIL_CLOSED",
    budgetVramMiB: input.model?.estimatedVramMiB ?? null,
    ...extra,
  };
}

/** Map a registry local-deny reason to a distinct admission reason. */
function mapModelDeny(deny: string): AdmissionReason {
  switch (deny) {
    case "MODEL_UNKNOWN_DENY":
      return "MODEL_UNKNOWN";
    case "MODEL_FORBIDDEN_LOCAL":
      return "MODEL_FORBIDDEN_LOCAL";
    case "MODEL_EXTERNAL_ONLY":
      return "MODEL_FORBIDDEN_LOCAL";
    case "MODEL_EXCEEDS_VRAM_CAP":
    case "MODEL_EXCEEDS_LOCAL_BUDGET":
      return "MODEL_TOO_LARGE";
    default:
      return "MODEL_UNKNOWN";
  }
}

/** Deterministic admission decision. Pure: same input => same output. */
export function decideAdmission(input: AdmissionInput): AdmissionResult {
  // 1. Fail-closed on a structurally invalid budget: we will NOT guess.
  const budgetOk = validateResourceBudget(input.budget);
  if (!budgetOk.ok) {
    return result("FAIL_CLOSED", "INVALID_REQUEST", input);
  }

  // 2. Model admissibility (registry owns the < 3.5 GiB / forbidden / unknown
  //    gates). A model that can never fit locally is DENIED before availability.
  if (!isLocalAllowed(input.modelId, input.cfg)) {
    const reason = mapModelDeny(localDenyReason(input.modelId, input.cfg));
    return result("DENY", reason, input);
  }

  // 3. Context: measure + reduce, then check the ceiling. Over-ceiling minimum
  //    => CONTEXT_TOO_LARGE (DENY). Never escalates to a bigger window/model.
  const ctx = evaluateContextBudget(input.contextText ?? "", input.context);
  if (!ctx.ok) {
    const reason: AdmissionReason = ctx.outcome === "CONTEXT_TOO_LARGE" ? "CONTEXT_TOO_LARGE" : "INVALID_REQUEST";
    return result("DENY", reason, input, { contextTokens: ctx.tokens });
  }

  // 4. GPU already reserved => DEFER (retry), NOT a denial.
  if (input.slot.gpuBusy) {
    return result("DEFER", "GPU_BUSY", input, {
      contextTokens: ctx.tokens,
      retryAfterMs: RETRY_DEFER_MS,
    });
  }

  // 5. Waiting queue full => DENY (back-pressure), retry later.
  if (input.slot.queueDepth >= input.cfg.queueMax) {
    return result("DENY", "QUEUE_FULL", input, {
      contextTokens: ctx.tokens,
      retryAfterMs: RETRY_QUEUE_MS,
    });
  }

  // 6. A different resident model implies an exclusive swap => DEFER.
  if (input.slot.residentModel && input.slot.residentModel !== input.modelId) {
    return result("DEFER", "MODEL_SWAP_EXCLUSIVE_BUSY", input, {
      contextTokens: ctx.tokens,
      queuePos: input.slot.queueDepth + 1,
      retryAfterMs: RETRY_DEFER_MS,
    });
  }

  // 7. Admitted: model fits the local budget, context fits, slot is free.
  return result("ADMIT", "ADMITTED", input, { contextTokens: ctx.tokens });
}

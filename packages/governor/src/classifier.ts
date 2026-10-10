// @kelyos/governor/classifier — FOUNDATION-07 deterministic AI DEMAND classifier.
// Decides, WITHOUT any model, whether a demand actually needs AI and at which
// level (mission F07 §2): L0_DIRECT / L1_DETERMINISTIC_TOOL / L2_LOCAL_AI /
// L3_EXTERNAL_AI / L4_DENIED. Inputs are pure signals: capability, tool
// availability, policy, tenant, sensitivity, consent, resource availability,
// external-AI permission and trace/run validity. Fail-closed: a missing tenant,
// run or trace, or a denied policy, always yields L4_DENIED. This module never
// references the model endpoint and never executes anything (see 14a/14g).

import type { AiDemand, AiDemandDecision, DemandLevel, TaskClass } from "@kelyos/contracts";
import { validateAiDemand, validateAiDemandContext } from "@kelyos/contracts";

/** Capabilities served without any model AND without a tool invocation step. */
const DIRECT_CAPABILITIES = new Set([
  "clock",
  "time",
  "date",
  "system.health",
  "health",
  "status",
  "run.get",
  "run.list",
  "tool.list",
]);

/** Capabilities served by a deterministic tool (still never a model). */
const DETERMINISTIC_TOOL_CAPABILITIES = new Set([
  "math",
  "calculate",
  "convert",
  "evaluate",
  "echo",
  "identity",
]);

/** Capabilities that legitimately require an AI model (open-ended synthesis). */
const AI_CAPABILITIES = new Set([
  "summarize",
  "analyze",
  "synthetize",
  "explain",
  "generate",
  "write",
  "chat",
  "code",
  "embed",
  "vision",
]);

/** Level -> existing TaskClass (single aligned taxonomy, no parallel enum). */
const LEVEL_TO_TASK_CLASS: Record<DemandLevel, TaskClass> = {
  L0_DIRECT: "L0_DIRECT",
  L1_DETERMINISTIC_TOOL: "L1_LOCAL",
  L2_LOCAL_AI: "L2_LOCAL_AI",
  L3_EXTERNAL_AI: "L3_EXTERNAL_AI",
  L4_DENIED: "L4_HUMAN_APPROVAL",
};

export interface ClassifierEnv {
  /** A deterministic tool exists for the capability (default true). */
  toolAvailable?: boolean;
  /** Local AI resources are physically free right now (default true). The
   *  governor/reservation owns DEFER; the classifier only reports the LEVEL. */
  resourceAvailable?: boolean;
  /** An external provider is configured and reachable (default false => an
   *  external path is still classified L3, but the gateway fails closed). */
  externalProviderConfigured?: boolean;
  /** Explicit policy overrides (default allow local; deny external unless the
   *  demand itself carries consent + a redacted, low-sensitivity payload). */
  policyAllowLocal?: boolean;
  policyAllowExternal?: boolean;
}

function decide(
  demand: Partial<AiDemand> | null | undefined,
  level: DemandLevel,
  reason: string,
  opts: { aiRequired?: boolean; denied?: boolean } = {},
): AiDemandDecision {
  return {
    demandId: demand?.demandId ?? "",
    level,
    aiRequired: opts.aiRequired ?? (level === "L2_LOCAL_AI" || level === "L3_EXTERNAL_AI"),
    taskClass: LEVEL_TO_TASK_CLASS[level],
    reason,
    denied: opts.denied ?? level === "L4_DENIED",
  };
}

/** Classify one AI demand deterministically. Never calls a model, never runs a
 *  tool, never touches the network. */
export function classifyAiDemand(raw: unknown, env: ClassifierEnv = {}): AiDemandDecision {
  // 1. tenant/run/trace binding gate (mission §11): fail closed, in priority
  //    order so F07-07/08/09 each get their explicit reason.
  const ctx = validateAiDemandContext(raw);
  if (!ctx.ok) {
    const first = ctx.errors[0] ?? "TENANT_MISSING";
    const reason = first.startsWith("TENANT_MISSING")
      ? "TENANT_MISSING"
      : first.startsWith("RUN_MISSING")
        ? "RUN_MISSING"
        : "TRACE_MISSING";
    return decide(raw as Partial<AiDemand>, "L4_DENIED", reason);
  }

  // 2. structural shape gate.
  const shape = validateAiDemand(raw);
  if (!shape.ok) {
    return decide(raw as Partial<AiDemand>, "L4_DENIED", "INVALID_DEMAND");
  }

  const demand = raw as AiDemand;
  const capability = demand.capability.toLowerCase();

  // 3. explicit policy denial.
  const wantsExternal = demand.requestedLevel === "L3_EXTERNAL_AI" || demand.externalAllowed;
  if (wantsExternal && env.policyAllowExternal === false) {
    return decide(demand, "L4_DENIED", "POLICY_DENIED_EXTERNAL");
  }
  if (!wantsExternal && env.policyAllowLocal === false && AI_CAPABILITIES.has(capability)) {
    return decide(demand, "L4_DENIED", "POLICY_DENIED_LOCAL");
  }

  // 4. deterministic levels never require a model.
  if (DIRECT_CAPABILITIES.has(capability)) {
    return decide(demand, "L0_DIRECT", "DIRECT_ACTION", { aiRequired: false });
  }
  if (DETERMINISTIC_TOOL_CAPABILITIES.has(capability)) {
    if (env.toolAvailable === false) {
      // No tool available for a tool-served capability => deny, never escalate.
      return decide(demand, "L4_DENIED", "NO_DETERMINISTIC_TOOL", { aiRequired: false });
    }
    return decide(demand, "L1_DETERMINISTIC_TOOL", "DETERMINISTIC_TOOL", { aiRequired: false });
  }

  // 5. non-AI, unknown capability that is neither direct, tool, nor a known AI
  //    capability => out of the deterministic scope => deny (never guess).
  if (!AI_CAPABILITIES.has(capability)) {
    return decide(demand, "L4_DENIED", "UNKNOWN_CAPABILITY_DENY", { aiRequired: false });
  }

  // 6. external AI path: controlled, requires explicit per-call consent.
  if (wantsExternal) {
    const privacySensitive =
      demand.sensitivity === "HIGH" || demand.inputClass === "CONFIDENTIAL" || demand.inputClass === "SENSITIVE";
    const consentOk = demand.externalAllowed === true && demand.externalOptIn === true && demand.redacted === true;
    const dataOk = demand.inputClass === "PUBLIC" || demand.inputClass === "INTERNAL";
    if (privacySensitive) {
      return decide(demand, "L4_DENIED", "PRIVACY_GATE_DENY");
    }
    if (!consentOk || !dataOk) {
      return decide(demand, "L4_DENIED", "EXTERNAL_OPTIN_REQUIRED");
    }
    return decide(demand, "L3_EXTERNAL_AI", "EXTERNAL_AI_ALLOWED");
  }

  // 7. local AI path.
  return decide(demand, "L2_LOCAL_AI", "AI_REQUIRED_LOCAL");
}

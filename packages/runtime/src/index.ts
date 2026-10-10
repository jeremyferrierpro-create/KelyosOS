// @kelyos/runtime — KelyOS vNext runtime orchestrator (FOUNDATION-01).
// START -> Runtime -> deterministic router -> L0/L1/L2 classification ->
// AI Gateway -> Resource Governor. No model is ever loaded at boot:
// start() only performs an informative state check, never generate/chat/load.

import type {
  AIRequest,
  ExecutionContext,
  KelyosResponse,
  LocalModelProvider,
  TaskClass,
} from "@kelyos/contracts";
import { newRequestId, validateKelyosRequest } from "@kelyos/contracts";
import { routeIntent } from "@kelyos/router";
import { AIGateway, ResourceGovernor, queryLoadedModels } from "@kelyos/governor";
import { assertExecutionContext, assertNoDirectExecution } from "@kelyos/security";
import { executeDeterministic } from "@kelyos/core";

export interface BootProof {
  startedAt: string;
  modelEndpointReachable: boolean;
  modelsLoaded: string[];
  zeroModelAtBoot: boolean;
  gatewayCallsAtBoot: number;
  llmGenerateCallsAtBoot: number;
}

export interface RuntimeOptions {
  governor?: ResourceGovernor;
  gateway?: AIGateway;
  provider?: LocalModelProvider;
  defaultTenant?: string;
}

const DEFAULT_MODEL_BY_TASK: Record<string, string> = {
  L2_LOCAL_AI: "lfm2.5-2.6b-q4_k_m",
  L3_EXTERNAL_AI: "external",
};

export function defaultModelFor(taskClass: TaskClass, task: AIRequest["task"]): string {
  if (task === "embedding") return "nomic-embed-text";
  if (task === "vision") return "moondream:1.8b";
  return DEFAULT_MODEL_BY_TASK[taskClass] ?? "lfm2.5-2.6b-q4_k_m";
}

export class KelyosRuntime {
  readonly governor: ResourceGovernor;
  readonly gateway: AIGateway;
  private started = false;
  private bootProof: BootProof | null = null;

  constructor(opts: RuntimeOptions = {}) {
    this.governor = opts.governor ?? new ResourceGovernor();
    this.gateway = opts.gateway ?? new AIGateway(this.governor, opts.provider);
  }

  isStarted(): boolean {
    return this.started;
  }

  bootProofOrNull(): BootProof | null {
    return this.bootProof;
  }

  /** Start without loading any model. Informative endpoint check only. */
  async start(): Promise<BootProof> {
    // Read-only state check lives in the gateway module (sole endpoint owner).
    const { reachable, models: modelsLoaded } = await queryLoadedModels();
    this.bootProof = {
      startedAt: new Date().toISOString(),
      modelEndpointReachable: reachable,
      modelsLoaded,
      zeroModelAtBoot: modelsLoaded.length === 0,
      gatewayCallsAtBoot: this.gateway.calls,
      llmGenerateCallsAtBoot: 0, // runtime never calls generate/chat at boot — by construction
    };
    this.started = true;
    return this.bootProof;
  }

  async handleText(input: string, ctx: ExecutionContext): Promise<KelyosResponse> {
    assertNoDirectExecution(input);
    assertExecutionContext(ctx);
    const validity = validateKelyosRequest({ ...ctx, input });
    if (!validity.ok) {
      return {
        ok: false,
        taskClass: "L1_LOCAL",
        execution: "refused",
        aiGateway: "NOT_CALLED",
        output: `Requête invalide : ${validity.errors[0]}.`,
        record: {
          tenantId: ctx.tenantId ?? "",
          traceId: ctx.traceId ?? "",
          taskClass: "L1_LOCAL",
          requestedModel: null,
          activeModel: this.governor.getState().residentModel,
          governorVerdict: "NOT_ASKED",
          reason: validity.errors[0] ?? "INVALID_REQUEST",
          degraded: true,
        },
      };
    }

    const decision = routeIntent(input);

    // L0/L1/L4 + CLARIFY/REFUSE: deterministic, gateway never called.
    if (!decision.aiRequired) {
      if (decision.route === "CLARIFY") {
        return {
          ok: true,
          taskClass: decision.taskClass,
          execution: "clarify",
          aiGateway: "NOT_CALLED",
          output: "Pouvez-vous préciser votre demande ? (clarification déterministe, aucun modèle appelé).",
          record: {
            tenantId: ctx.tenantId,
            traceId: ctx.traceId,
            taskClass: decision.taskClass,
            requestedModel: null,
            activeModel: this.governor.getState().residentModel,
            governorVerdict: "NOT_ASKED",
            reason: decision.reason,
            degraded: false,
          },
        };
      }
      if (decision.route === "REFUSE") {
        return {
          ok: false,
          taskClass: decision.taskClass,
          execution: "refused",
          aiGateway: "NOT_CALLED",
          output: "Demande hors périmètre du socle Foundation-01 : refus explicite.",
          record: {
            tenantId: ctx.tenantId,
            traceId: ctx.traceId,
            taskClass: decision.taskClass,
            requestedModel: null,
            activeModel: this.governor.getState().residentModel,
            governorVerdict: "NOT_ASKED",
            reason: decision.reason,
            degraded: true,
          },
        };
      }
      const result = executeDeterministic(decision, input, ctx.tenantId);
      return {
        ok: result.status === "OK",
        taskClass: decision.taskClass,
        execution: "deterministic",
        aiGateway: "NOT_CALLED",
        output: result.output,
        record: {
          tenantId: ctx.tenantId,
          traceId: ctx.traceId,
          taskClass: decision.taskClass,
          requestedModel: null,
          activeModel: this.governor.getState().residentModel,
          governorVerdict: "NOT_ASKED",
          reason: decision.reason,
          degraded: result.status !== "OK",
        },
      };
    }

    // L2/L3: single gated path — caller -> AIRequest -> AI Gateway -> Governor.
    const aiRequest: AIRequest = {
      ...ctx,
      requestId: newRequestId("aireq"),
      task: "chat",
      modelId: defaultModelFor(decision.taskClass, "chat"),
      priority: "operator-plan",
      timeoutMs: 60000,
      idempotencyKey: newRequestId("idem"),
      dataClass: "INTERNAL",
    };
    const gw = await this.gateway.request(aiRequest, decision.taskClass);
    return {
      ok: gw.ok,
      taskClass: decision.taskClass,
      execution: "ai-gated",
      aiGateway: "CALLED",
      output: gw.ok
        ? `Réponse IA (${gw.outputRef}).`
        : `IA indisponible : verdict ${gw.verdict.verdict} (${gw.verdict.reason}). Aucun faux succès.`,
      record: gw.record,
    };
  }
}

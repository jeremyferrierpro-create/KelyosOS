// @kelyos/governor/gateway — AI Gateway, the SINGLE frontier to models.
// ARCHITECTURE INVARIANT: this file is the only module in packages/ and
// services/ allowed to contact the local model endpoint (verified by the
// endpoint + fetch allowlist scans in tests/unit/architecture.test.mjs,
// guards 14a/14n). Every other module must go through AIGateway.
// FOUNDATION-08: the local provider gains lifecycle operations (status/load/
// unload) so a model can be prepared and released under strict governance.
// FOUNDATION-09: the real Ollama HTTP is delegated to the single authorized
// backend adapter providers/ollama.ts (the abstraction strictly permitted
// "behind this frontier", mission rule 3). gateway.ts keeps the policy decision
// and the calls counter; the provider performs the only real IO. A load NEVER
// downloads a model: an uninstalled/unreachable backend is reported honestly
// (OLLAMA_UNAVAILABLE / MODEL_NOT_INSTALLED / OLLAMA_TIMEOUT), never faked.

import type {
  AIRequest,
  DecisionRecord,
  ExecutionContext,
  ExternalAIProvider,
  GovernorVerdict,
  InferenceUsage,
  LocalModelProvider,
  ProviderLoadResult,
  ProviderStatus,
  TaskClass,
} from "@kelyos/contracts";
import { validateAIRequest } from "@kelyos/contracts";
import { assertExecutionContext, sanitizeForLog } from "@kelyos/security";
import { ResourceGovernor } from "./governor.js";

// FOUNDATION-09: the real Ollama IO lives in the provider module — the single
// authorized backend adapter behind this frontier. No other module may fetch.
import { OLLAMA_DEFAULT_BASE_URL, OllamaProvider } from "./providers/ollama.js";

/** Fixed local model endpoint (single source of truth is the provider). */
export const LOCAL_MODEL_ENDPOINT = OLLAMA_DEFAULT_BASE_URL;

export interface GatewayResult {
  ok: boolean;
  verdict: GovernorVerdict;
  outputRef: string | null;
  /** FOUNDATION-09: normalized real generated text, when produced (else null). */
  text?: string | null;
  /** FOUNDATION-09: real measured token usage, or null when UNKNOWN. */
  usage?: InferenceUsage | null;
  record: DecisionRecord;
  error?: string;
}

/**
 * The AI Gateway: policy frontier + the ONLY consumer of a LocalModelProvider.
 * It owns the calls counter and the governor decision; FOUNDATION-09 delegates
 * the real Ollama IO to the injected provider (default: OllamaProvider).
 */
export class AIGateway {
  /** Counts actual provider invocations (boot + E2E-01 proofs rely on it). */
  calls = 0;
  private governor: ResourceGovernor;
  private provider: LocalModelProvider;
  private external?: ExternalAIProvider;

  constructor(governor: ResourceGovernor, provider?: LocalModelProvider, external?: ExternalAIProvider) {
    this.governor = governor;
    // FOUNDATION-09: production default is the REAL Ollama provider; injected
    // stubs exist only for contract tests (mission rule 8).
    this.provider = provider ?? new OllamaProvider();
    this.external = external;
  }

  /** FOUNDATION-09: the active provider identity, surfaced to the inference
   *  engine so the record reflects the real backend rather than a placeholder. */
  get providerId(): string {
    return this.provider.id;
  }

  /** FOUNDATION-08: provider-backed availability probe, gateway-frontier only.
   *  A provider without lifecycle support is reported PROVIDER_UNSUPPORTED. */
  async modelAvailability(modelId: string): Promise<ProviderStatus> {
    if (!this.provider.status) return { available: false, reason: "PROVIDER_UNSUPPORTED", installed: [] };
    return this.provider.status(modelId);
  }

  /** FOUNDATION-08: read the backend's installed models (state read, not an
   *  inference). Returns [] for a provider without discovery or an unreachable
   *  backend — never a fabricated list. */
  async discoverModels(): Promise<string[]> {
    if (!this.provider.discover) return [];
    return this.provider.discover();
  }

  async loadModel(modelId: string): Promise<ProviderLoadResult> {
    if (!this.provider.load) return { ok: false, state: "UNAVAILABLE", error: "PROVIDER_UNSUPPORTED" };
    return this.provider.load(modelId);
  }

  async unloadModel(modelId: string): Promise<ProviderLoadResult> {
    if (!this.provider.unload) return { ok: false, state: "UNAVAILABLE", error: "PROVIDER_UNSUPPORTED" };
    return this.provider.unload(modelId);
  }

  async request(aiRequest: AIRequest, taskClass: TaskClass): Promise<GatewayResult> {
    // Security frontier: tenant + trace mandatory, request shape validated.
    assertExecutionContext(aiRequest as ExecutionContext);
    const validity = validateAIRequest(aiRequest);
    if (!validity.ok) {
      const verdict: GovernorVerdict = { verdict: "DENY", reason: "INVALID_REQUEST", degraded: true };
      return {
        ok: false,
        verdict,
        outputRef: null,
        record: this.record(aiRequest, taskClass, verdict),
        error: sanitizeForLog({ errors: validity.errors }) as unknown as string,
      };
    }

    const verdict = this.governor.decide({ aiRequest, taskClass });

    if (verdict.verdict === "FALLBACK_EXTERNAL") {
      // Fail-closed: no external provider configured in FOUNDATION-01 and
      // no real cloud call. Explicit opt-in was already checked by governor.
      if (!this.external) {
        return {
          ok: false,
          verdict,
          outputRef: null,
          record: this.record(aiRequest, taskClass, verdict, true),
          error: "EXTERNAL_PROVIDER_NOT_CONFIGURED",
        };
      }
      const out = await this.external.request("[redacted]", aiRequest);
      return {
        ok: out.ok,
        verdict,
        outputRef: out.outputRef ?? null,
        record: this.record(aiRequest, taskClass, verdict, !out.ok),
        error: out.error,
      };
    }

    if (verdict.verdict !== "ALLOW") {
      return { ok: false, verdict, outputRef: null, record: this.record(aiRequest, taskClass, verdict, true) };
    }

    // ALLOW: sole path to the provider. Slot released afterwards (unload).
    try {
      this.calls += 1;
      const out = await this.provider.infer(aiRequest);
      return {
        ok: out.ok,
        verdict,
        outputRef: out.outputRef ?? null,
        // FOUNDATION-09: normalized real text + measured usage (null = UNKNOWN).
        text: out.text ?? null,
        usage: out.usage ?? null,
        record: this.record(aiRequest, taskClass, verdict, !out.ok),
        error: out.error,
      };
    } finally {
      this.governor.release(aiRequest.modelId);
    }
  }

  private record(ai: AIRequest, taskClass: TaskClass, v: GovernorVerdict, degraded = v.degraded): DecisionRecord {
    return {
      tenantId: ai.tenantId,
      traceId: ai.traceId,
      taskClass,
      requestedModel: ai.modelId,
      activeModel: this.governor.getState().residentModel,
      governorVerdict: v.verdict,
      reason: v.reason,
      degraded,
    };
  }
}

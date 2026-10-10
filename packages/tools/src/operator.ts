// @kelyos/tools/operator — FOUNDATION-06 deterministic OPERATOR (mission §8).
//
// The Operator is the SINGLE front door of the tool plane. HTTP routes and the
// application engine reach the plane ONLY through it. It orchestrates:
//   * discovery/inspection (list/get/schema) — metadata only, never executes;
//   * fail-closed version + input pre-checks before any delegation;
//   * deterministic risk classification (RiskEngine, never a model);
//   * delegation of the actual execution to the ToolExecutor.
//
// HARD INVARIANT (OPERATOR != TOOL EXECUTOR): the Operator NEVER runs a tool
// handler, NEVER writes SQL, NEVER calls a model, NEVER creates a Run or appends
// an Event itself, and NEVER bypasses the registry / policy / approval store.
// ToolExecutor remains the sole execution authority; RunRegistry and EventStore
// remain single. The Operator only adds the plane-level gates and observes the
// persisted result.

import {
  classifyRisk,
  isVersionCompatible,
  validateToolInput,
  ToolError,
  type RiskClass,
  type ToolCallContext,
  type ToolDefinition,
  type ToolOutcome,
} from "./types.js";
import { ToolRegistry } from "./registry.js";
import { ToolExecutor } from "./executor.js";

export interface OperatorDeps {
  registry: ToolRegistry;
  executor: ToolExecutor;
}

/** The execution outcome enriched with the deterministic risk band observed
 *  for the tool (null when the tool could not be resolved). */
export interface OperatorOutcome extends ToolOutcome {
  riskClass: RiskClass | null;
}

export interface ExecuteOptions {
  /** Optional requested contract version (§5 step 2); incompatible => deny. */
  version?: string | null;
}

export class ToolPlaneOperator {
  constructor(private deps: OperatorDeps) {}

  // -- discovery (§4): deterministic inspection, never executes a tool --------

  /** Safe descriptors of every tool visible to the tenant (no internals). */
  discover(ctx: Pick<ToolCallContext, "tenantId">) {
    return this.deps.registry.listDescriptors(ctx);
  }

  /** Safe metadata for one tool, tenant-gated. Unknown/forbidden => throw. */
  describe(ctx: Pick<ToolCallContext, "tenantId">, toolId: string) {
    return this.deps.registry.describe(ctx, toolId);
  }

  /** Input/output schema for one tool, tenant-gated. Never executes. */
  schema(ctx: Pick<ToolCallContext, "tenantId">, toolId: string) {
    return this.deps.registry.schema(ctx, toolId);
  }

  /** Fail-closed pre-flight validation of a would-be call, WITHOUT executing.
   *  Returns the deterministic risk band and any structured errors. */
  validate(ctx: Pick<ToolCallContext, "tenantId">, toolId: string, input: unknown, version?: string | null) {
    const errors: string[] = [];
    let def: ToolDefinition | null = null;
    try {
      def = this.deps.registry.resolve(ctx, toolId).def;
    } catch (e) {
      return { ok: false, riskClass: null as RiskClass | null, errors: [e instanceof ToolError ? e.code : "UNKNOWN_TOOL"] };
    }
    if (!isVersionCompatible(def.version, version)) errors.push("TOOL_VERSION_UNSUPPORTED");
    if (input === undefined || input === null) errors.push("INVALID_PARAMS: input is required");
    const validity = validateToolInput(def, input ?? {});
    if (!validity.ok) errors.push(...validity.errors);
    return { ok: errors.length === 0, riskClass: classifyRisk(def), errors };
  }

  // -- orchestration: gate, then delegate to the sole execution authority -----

  async execute(ctx: ToolCallContext, toolId: string, input: Record<string, unknown>, opts: ExecuteOptions = {}): Promise<OperatorOutcome> {
    // §5 step 2: a requested contract version is checked fail-closed before we
    // delegate. An unknown tool is left to the executor so it still produces a
    // denied run + event trace (single authority — no bypass, no partial run).
    if (opts.version && this.deps.registry.has(toolId)) {
      const def = this.deps.registry.resolve(ctx, toolId).def;
      if (!isVersionCompatible(def.version, opts.version)) {
        throw new ToolError("TOOL_VERSION_UNSUPPORTED", `tool ${toolId} is not compatible with version ${opts.version}`);
      }
    }

    // Delegate: policy + tenant + schema + permission + approval + idempotency
    // + timeout + run lifecycle + events all happen inside the ToolExecutor.
    const outcome = await this.deps.executor.execute(ctx, toolId, input);

    // Observe (never mutate): attach the deterministic risk band when known.
    let riskClass: RiskClass | null = null;
    try {
      riskClass = classifyRisk(this.deps.registry.resolve(ctx, toolId).def);
    } catch {
      riskClass = null;
    }
    return { ...outcome, riskClass };
  }
}

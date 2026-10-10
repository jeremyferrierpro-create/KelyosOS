// @kelyos/tools/registry — ToolRegistry + ToolResolver.
// Independent of any LLM: registration is explicit code, resolution is a
// pure lookup + tenant allowlist check. No network, no model.

import {
  ToolError,
  toolDescriptor,
  validateToolInput,
  type ToolCallContext,
  type ToolDefinition,
  type ToolHandler,
} from "./types.js";

export interface RegisteredTool {
  def: ToolDefinition;
  handler: ToolHandler;
}

export class ToolRegistry {
  private tools = new Map<string, RegisteredTool>();

  register(def: ToolDefinition, handler: ToolHandler): void {
    if (!def.id || !def.id.trim()) throw new ToolError("INVALID_TOOL", "tool id is required");
    if (!def.version || !def.version.trim()) throw new ToolError("INVALID_TOOL", "tool version is required");
    if (typeof handler !== "function") throw new ToolError("INVALID_TOOL", "tool handler must be a function");
    if (this.tools.has(def.id)) throw new ToolError("TOOL_CONFLICT", `tool ${def.id} already registered`);
    this.tools.set(def.id, { def, handler });
  }

  has(toolId: string): boolean {
    return this.tools.has(toolId);
  }

  /** Resolve a tool for a tenant: unknown id or allowlist miss => throw. */
  resolve(ctx: Pick<ToolCallContext, "tenantId">, toolId: string): RegisteredTool {
    const found = this.tools.get(toolId);
    if (!found) throw new ToolError("UNKNOWN_TOOL", `unknown tool ${toolId}`);
    const allow = found.def.allowedTenants;
    if (allow && !allow.includes(ctx.tenantId)) {
      throw new ToolError("TOOL_FORBIDDEN_TENANT", `tool ${toolId} not allowed for tenant`);
    }
    return found;
  }

  list(ctx: Pick<ToolCallContext, "tenantId">): ToolDefinition[] {
    return [...this.tools.values()]
      .filter(({ def }) => !def.allowedTenants || def.allowedTenants.includes(ctx.tenantId))
      .map(({ def }) => def);
  }

  // -- FOUNDATION-06 discovery (§4): metadata-only, never executes a tool. ----

  /** Safe public list of tool descriptors visible to the tenant. Excludes any
   *  handler / allowlist / internal field (only non-sensitive metadata). */
  listDescriptors(ctx: Pick<ToolCallContext, "tenantId">) {
    return this.list(ctx).map(toolDescriptor);
  }

  /** Safe metadata for one tool, tenant-gated. Unknown/forbidden => throw. */
  describe(ctx: Pick<ToolCallContext, "tenantId">, toolId: string) {
    return toolDescriptor(this.resolve(ctx, toolId).def);
  }

  /** Input schema for one tool, tenant-gated. Discovery only, never executes. */
  schema(ctx: Pick<ToolCallContext, "tenantId">, toolId: string) {
    const found = this.resolve(ctx, toolId);
    return {
      toolId: found.def.id,
      version: found.def.version,
      inputSchema: found.def.inputSchema,
      outputSchema: found.def.outputSchema ?? null,
    };
  }

  validateInput(toolId: string, input: unknown): { ok: boolean; errors: string[] } {
    const found = this.tools.get(toolId);
    if (!found) return { ok: false, errors: [`UNKNOWN_TOOL: ${toolId}`] };
    return validateToolInput(found.def, input);
  }

  ids(): string[] {
    return [...this.tools.keys()].sort();
  }
}

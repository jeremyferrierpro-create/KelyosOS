// @kelyos/tools — deterministic tool plane (FOUNDATION-02).
// Chain: ToolRegistry -> ToolResolver -> policy -> risk -> approval gate ->
// ToolExecutor -> RunRegistry -> event log. No LLM anywhere in this chain.

export { ToolError, validateToolInput } from "./types.js";
export { classifyRisk, isVersionCompatible, toolDescriptor, RISK_CLASSES, IDEMPOTENCY_POLICIES } from "./types.js";
export type {
  IdempotencyPolicy,
  RiskClass,
  RiskLevel,
  ToolCallContext,
  ToolDefinition,
  ToolHandler,
  ToolInputSchema,
  ToolOutcome,
} from "./types.js";
export { ToolRegistry } from "./registry.js";
export type { RegisteredTool } from "./registry.js";
export { ToolExecutor } from "./executor.js";
export type { ExecutorDeps } from "./executor.js";
export { idempotentRunId } from "./executor.js";
export { ToolPlaneOperator } from "./operator.js";
export type { OperatorDeps, OperatorOutcome, ExecuteOptions } from "./operator.js";
export { registerBuiltins, safeEvaluate } from "./builtin.js";
export type { BuiltinRunSurface } from "./builtin.js";

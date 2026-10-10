// @kelyos/data — deterministic data plane (FOUNDATION-02).
// Single chain: tenants/users/runs/run_events/approvals/tools/
// tool_executions. No LLM, no network, no filesystem here.

export { assertTenantContext, DataError, validateTenantContext } from "./context.js";
export type { TenantContext } from "./context.js";
export {
  DataStore,
  newId,
  nowIso,
} from "./store.js";
export type {
  ApprovalRow,
  ApprovalStatus,
  RunEventRow,
  RunRow,
  RunStatus,
  TenantRow,
  ToolExecutionRow,
  ToolRow,
  UserRow,
} from "./store.js";
export { allowedTransitions, isTerminal, RunRegistry } from "./runs.js";
export { buildEventRow, EventStore, isKnownEventType, RUN_EVENT_TYPES } from "./events.js";
export type { RunEventType } from "./events.js";
export { ApprovalStore, DEFAULT_APPROVAL_TTL_MS } from "./approvals.js";
export type { DataStorePort, IdempotencyRow, MaybePromise, StoreCounts } from "./port.js";
export * as postgres from "./postgres/index.js";

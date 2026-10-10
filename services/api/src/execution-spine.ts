// services/api/execution-spine — FOUNDATION-51 GENERIC GOVERNED VERTICAL EXECUTION SPINE.
//
// THE SINGLE ExecutionProof DERIVATION DOOR shared by every governed vertical
// slice (mission F51 §5/§9). FOUNDATION-49 and FOUNDATION-50 deliberately kept
// this derivation MODULE-PRIVATE and DUPLICATED, because a proof helper with only
// ONE consumer would have been a premature abstraction (F49 W1 / F50 §19 — "une
// abstraction n'est permise que si elle possède au moins deux consommateurs
// réels"). FOUNDATION-50 created the SECOND real consumer: the DOCUMENT slice
// re-derives proofs with BYTE-IDENTICAL semantics to the PROJECT slice. Two real
// consumers now exist, so the duplication is consolidated into ONE generic
// derivation.
//
// THIS IS NOT A NEW AUTHORITY (§8): it reuses the single DataStorePort read
// surface (getRun + listEvents, tenant-gated) and the single ExecutionProof
// contract, and constructs no validator/governor/executor/store/renderer/server
// and knows no clock/random/network/fs/env. It only ASSEMBLES the reused type.
//
// CAPABILITY-FREE (§5 / §18-E): this module references no PROJECT, no DOCUMENT,
// no CRM/ERP concept and no concrete tool identity. It is parameterised purely on
// generic contracts (DataStorePort / TenantContext / ExecutionProof / isTerminal),
// so a future vertical reuses the SAME door without either this core or the
// contracts learning about any specific capability.

import { isTerminal, type DataStorePort, type TenantContext } from "@kelyos/data";
import type { ExecutionProof } from "@kelyos/contracts";

/**
 * Reconstruct the governed ExecutionProof for one run from the PERSISTED run row
 * and its event ledger, read ONLY through the injected DataStorePort (tenant-
 * gated). Fail-closed: an unreadable or foreign run yields {@code null} — a proof
 * is never fabricated (F51 §9).
 *
 * The returned proof carries the full execution lineage verbatim from the
 * persisted authorities (runId / tenantId / traceId / eventSeq / eventTypes /
 * executionId / finalized / toolId / status / result / idempotencyKey /
 * timestamps), so consolidating the derivation loses NO capability-specific
 * detail: both the PROJECT and the DOCUMENT slices observe an identical shape
 * because the body was previously byte-identical in each vertical.
 */
export function deriveExecutionProof(
  store: DataStorePort,
  ctx: TenantContext,
  runId: string,
  executionId: string | null,
): Promise<ExecutionProof | null> {
  return (async () => {
    try {
      const run = await store.getRun(ctx, runId);
      const events = await store.listEvents(ctx, runId);
      return {
        runId: run.runId,
        tenantId: run.tenantId,
        traceId: run.traceId,
        eventSeq: events.map((e) => e.seq),
        eventTypes: events.map((e) => e.type),
        executionId,
        finalized: isTerminal(run.status),
        toolId: run.toolName ?? null,
        status: run.status,
        result: run.result ?? null,
        idempotencyKey: run.idempotencyKey ?? null,
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      };
    } catch {
      return null;
    }
  })();
}

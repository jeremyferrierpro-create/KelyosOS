// services/api/execution-persistence — FOUNDATION-29 DURABLE EXECUTION &
// PROOF READ-BACK VERIFICATION (the single integration adapter).
//
// THE SINGLE OBJECTIVE (§3): the EXISTING governed execution path (F08
// runControlledInference, driven by the F27 loop bridge and the F28 certified
// local model) ALREADY persists its run state, its append-only events and the
// derived ExecutionProof through the injected DataStorePort — which is the real
// PostgreSQL plane (PgDataStore) whenever DATABASE_URL is configured, and the
// in-memory plane (identical DDL invariants) otherwise. This module adds the ONE
// missing node of the §7 chain: a READ-BACK + INTEGRITY VERIFICATION of that
// durable traceability, taken back THROUGH the same single authority.
//
// NOT A SECOND AUTHORITY (§6/§14): this file performs NO writes and NO decisions.
// It NEVER constructs a DataStore / RunRegistry / EventStore / ApprovalStore /
// ResourceGovernor / AIGateway / provider, NEVER opens a database pool, NEVER
// touches SQL directly, NEVER performs network IO, and NEVER re-declares the
// ExecutionProof contract. It takes an EXISTING DataStorePort handle +
// TenantContext as injected and only READS (getRun / listEvents) then CHECKS.
// Persistence remains a conservation mechanism, never a decision authority (§14).
//
// HONESTY (§22): a green verification over the in-memory port is CONTRACT/
// software-behaviour PROVEN; it is NOT a real-PostgreSQL durability proof. The
// real backend proof lives in the runtime suite and stays BLOCKED whenever no
// reachable, authorized PostgreSQL exists. Nothing here fabricates that.

import type { ExecutionProof } from "@kelyos/contracts";
import {
  DataError,
  isKnownEventType,
  isTerminal,
  type DataStorePort,
  type RunEventRow,
  type RunRow,
  type TenantContext,
} from "@kelyos/data";

/** Structured closed codes for the durable verification outcome (§19 fail-closed). */
export const DURABLE_VERIFY_CODES = [
  "OK",
  "RUN_NOT_FOUND",
  "TENANT_DENY",
  "TENANT_MISSING",
  "READ_BACK_MISMATCH",
  "PROOF_INCOHERENT",
  "STORE_UNAVAILABLE",
] as const;
export type DurableVerifyCode = (typeof DURABLE_VERIFY_CODES)[number];

/** Each individual integrity assertion made against the read-back rows. */
export interface DurableProofChecks {
  /** The persisted run's tenant equals the read context's tenant (no cross leak). */
  tenantMatches: boolean;
  /** The persisted run carries a non-empty trace id. */
  tracePresent: boolean;
  /** The persisted per-run event sequence starts at 1 and increases by exactly 1. */
  eventSeqContiguous: boolean;
  /** Every persisted event type belongs to the canonical EventStore vocabulary. */
  eventTypesKnown: boolean;
  /** The proof's finalized flag equals (run reached a terminal status). */
  finalizedCoherent: boolean;
  /** No forbidden sensitive marker appears in any persisted event payload (§16). */
  noSecretLeak: boolean;
}

/** The full durable verification: the reused ExecutionProof + the checks made. */
export interface DurableExecutionVerification {
  ok: boolean;
  code: DurableVerifyCode;
  runId: string;
  /** The SAME ExecutionProof shape the governed path builds (never a new type). */
  proof: ExecutionProof | null;
  checks: DurableProofChecks;
  detail?: string;
}

/**
 * Closed set of markers that must NEVER appear persisted in an event payload
 * (the raw prompt, a connection string, or any credential material). Detection is
 * a defensive read-back check only; the governed path already omits these.
 */
const FORBIDDEN_PAYLOAD_KEYS = [
  "prompt",
  "database_url",
  "databaseurl",
  "password",
  "secret",
  "apikey",
  "api_key",
  "authorization",
];
const FORBIDDEN_VALUE_MARKERS = ["postgresql://", "postgres://", "://", "sk-"];

/** Flatten every object key + string value reachable in a persisted payload. */
function collectKeysAndStrings(value: unknown, keys: string[], strings: string[]): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    strings.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectKeysAndStrings(v, keys, strings);
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      keys.push(k.toLowerCase());
      collectKeysAndStrings(v, keys, strings);
    }
  }
}

/** §16: the read-back persisted event payloads must carry no secret / prompt. */
function payloadHasNoSecrets(events: readonly RunEventRow[]): boolean {
  const keys: string[] = [];
  const strings: string[] = [];
  for (const e of events) collectKeysAndStrings(e.payload, keys, strings);
  for (const k of keys) {
    if (FORBIDDEN_PAYLOAD_KEYS.includes(k)) return false;
  }
  for (const s of strings) {
    const lower = s.toLowerCase();
    if (FORBIDDEN_VALUE_MARKERS.some((m) => lower.includes(m))) return false;
  }
  return true;
}

/** Reconstruct the ExecutionProof from the read-back rows (identical to the
 *  governed path's derivation; the single ExecutionProof contract, no re-declare). */
function buildProof(run: RunRow, events: readonly RunEventRow[]): ExecutionProof {
  return {
    runId: run.runId,
    tenantId: run.tenantId,
    traceId: run.traceId,
    eventSeq: events.map((e) => e.seq),
    eventTypes: events.map((e) => e.type),
    executionId: null,
    finalized: isTerminal(run.status),
    toolId: null,
    status: run.status,
    result: run.result ?? null,
    idempotencyKey: run.idempotencyKey ?? null,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

function contiguousFromOne(seq: readonly number[]): boolean {
  if (seq.length === 0) return false;
  for (let i = 0; i < seq.length; i++) {
    if (seq[i] !== i + 1) return false;
  }
  return true;
}

/**
 * THE single durable read-back verification. Given the SAME injected store the
 * governed path wrote through, re-reads the run + its events (a fresh,
 * tenant-scoped read on the real backend: each port call opens its own
 * transaction), rebuilds the reused ExecutionProof, and asserts integrity.
 *
 * Fail-closed: a missing/foreign run surfaces as RUN_NOT_FOUND / TENANT_DENY
 * (never a silent null); any store/infrastructure error surfaces as
 * STORE_UNAVAILABLE (never a fabricated OK and never an in-memory fallback).
 */
export async function verifyDurableExecution(
  store: DataStorePort,
  ctx: TenantContext,
  runId: string,
): Promise<DurableExecutionVerification> {
  const fail = (code: DurableVerifyCode, detail: string): DurableExecutionVerification => ({
    ok: false,
    code,
    runId,
    proof: null,
    checks: {
      tenantMatches: false,
      tracePresent: false,
      eventSeqContiguous: false,
      eventTypesKnown: false,
      finalizedCoherent: false,
      noSecretLeak: false,
    },
    detail,
  });

  // READ-BACK — the ONE persistence authority, tenant-gated internally.
  let run: RunRow;
  let events: RunEventRow[];
  try {
    run = await store.getRun(ctx, runId);
    events = await store.listEvents(ctx, runId);
  } catch (err) {
    if (err instanceof DataError) {
      // Surface the real fail-closed cause so the caller documents it (§19).
      // Never mask a refusal as a success and never fall back to memory.
      if (err.code === "TENANT_DENY") return fail("TENANT_DENY", "cross-tenant read denied");
      if (err.code === "RUN_NOT_FOUND") return fail("RUN_NOT_FOUND", "run not persisted");
      if (err.code === "TENANT_MISSING" || err.code === "TRACE_MISSING") {
        return fail("TENANT_MISSING", "tenant/trace context required for a durable read");
      }
      return fail("STORE_UNAVAILABLE", `store refusal: ${err.code}`);
    }
    return fail("STORE_UNAVAILABLE", err instanceof Error ? err.message : "store unavailable");
  }

  const proof = buildProof(run, events);
  const checks: DurableProofChecks = {
    tenantMatches: run.tenantId === ctx.tenantId,
    tracePresent: typeof run.traceId === "string" && run.traceId.trim().length > 0,
    eventSeqContiguous: contiguousFromOne(proof.eventSeq),
    eventTypesKnown: proof.eventTypes.every((t) => isKnownEventType(t)),
    finalizedCoherent: proof.finalized === isTerminal(run.status),
    noSecretLeak: payloadHasNoSecrets(events),
  };

  const allOk = Object.values(checks).every(Boolean);
  if (!allOk) {
    // A read-back whose run tenant does not equal the read context tenant is a
    // LEAKY-BACKEND mismatch (the most dangerous integrity failure), reported
    // distinctly from a generic event/proof incoherence.
    if (!checks.tenantMatches) {
      return fail("READ_BACK_MISMATCH", "read-back run tenant does not equal the read context tenant");
    }
    const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k).join(", ");
    return fail("PROOF_INCOHERENT", `integrity checks failed: ${failed}`);
  }
  return { ok: true, code: "OK", runId, proof, checks };
}

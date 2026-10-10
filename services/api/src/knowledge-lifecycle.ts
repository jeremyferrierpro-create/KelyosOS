// services/api/knowledge-lifecycle — FOUNDATION-68 VERSION LIFECYCLE WRAPPER.
// A thin, DETERMINISTIC orchestration layer that composes OVER the existing
// F62 ingestion pipeline and the F63 durable store. It adds NO second pipeline,
// NO second retrieval engine, NO new authority and NO execution door.
//
// What it provides:
//   - ingestKnowledgeVersion: stamps a monotonic per-source versionNumber and
//     an explicit supersedes link, runs the ONE existing ingestion, then flips
//     the prior ACTIVE version to SUPERSEDED (cascading its chunks out of the
//     retrieval pool via the store). Re-ingesting identical content is a
//     DUPLICATE no-op that never creates a redundant version.
//   - transitionVersion: fail-closed lifecycle transition, validated against
//     the single VERSION_TRANSITIONS authority before any write. An illegal
//     transition is BLOCKED, NEVER coerced into success.
//   - listVersions / getActiveVersion: read the version chain.
//   - describeProvenance: a read-only KnowledgeProvenanceChain projection.
//
// Purity of LOGIC: no fetch/network/clock/random here. `createdAt` is either
// producer-supplied or left to the store's now(). All version numbers are
// derived from persisted maxima, so the result is deterministic and idempotent.
//
// Retrieval safety: superseded/invalid/deleted versions cascade their chunks to
// STALE/ARCHIVED, and BOTH retrieval paths already filter `status='ACTIVE'`, so
// a non-ACTIVE version can never appear in default retrieval. This module never
// re-implements filtering.

import type {
  KnowledgeSource,
  KnowledgeRecord,
  KnowledgeProvenanceChain,
  Provenance,
  RecordStatus,
  VersionLifecycleStatus,
  EmbeddingVector,
} from "@kelyos/contracts";
import {
  canTransitionVersion,
  validateKnowledgeProvenanceChain,
  VERSION_LIFECYCLE_STATUSES,
} from "@kelyos/contracts";
import { ingestKnowledgeDocument, type IngestionResult } from "./knowledge-ingestion.js";
import type { KnowledgeStore } from "./knowledge-store.js";

/** Lifecycle outcome codes. `ok:false` results are BLOCKED, never SUCCESS. */
export const LIFECYCLE_CODES = [
  "INGESTED",
  "DUPLICATE",
  "EMBEDDING_BLOCKED",
  "TRANSITIONED",
  "TRANSITION_BLOCKED",
  "LIFECYCLE_UNSUPPORTED",
  "FAILED",
] as const;
export type LifecycleCode = (typeof LIFECYCLE_CODES)[number];

export interface LifecycleResult {
  ok: boolean;
  code: LifecycleCode;
  record?: KnowledgeRecord;
  supersededRecordId?: string;
  error?: { code: string; message: string };
}

/** A store must implement these four methods for versioning to be available. */
interface LifecycleStore extends KnowledgeStore {
  findVersionsBySource: NonNullable<KnowledgeStore["findVersionsBySource"]>;
  getActiveVersion: NonNullable<KnowledgeStore["getActiveVersion"]>;
  maxVersionNumber: NonNullable<KnowledgeStore["maxVersionNumber"]>;
  setVersionStatus: NonNullable<KnowledgeStore["setVersionStatus"]>;
}

function hasLifecycle(s: KnowledgeStore | undefined): s is LifecycleStore {
  return (
    !!s &&
    typeof s.findVersionsBySource === "function" &&
    typeof s.getActiveVersion === "function" &&
    typeof s.maxVersionNumber === "function" &&
    typeof s.setVersionStatus === "function"
  );
}

export interface IngestVersionArgs {
  tenantId: string;
  source: KnowledgeSource;
  text: string;
  /** Explicit version string (producer-defined). Carried into the record. */
  version: string;
  embed?: (text: string) => Promise<EmbeddingVector | null>;
  store?: KnowledgeStore;
  provenance?: Provenance;
  createdAt?: string;
}

/**
 * Ingest a NEW version of a source's knowledge. Deterministic + idempotent:
 *   - identical content re-ingested -> DUPLICATE, no new version, no supersede.
 *   - changed content -> new version (versionNumber = persisted max + 1),
 *     `supersedes` points at the prior ACTIVE version, which is then flipped to
 *     SUPERSEDED and cascaded out of retrieval.
 */
export async function ingestKnowledgeVersion(
  args: IngestVersionArgs,
): Promise<LifecycleResult & { ingestion?: IngestionResult }> {
  const { tenantId, source, text, version, embed, store, provenance, createdAt } = args;
  if (!hasLifecycle(store)) {
    return {
      ok: false,
      code: "LIFECYCLE_UNSUPPORTED",
      error: {
        code: "LIFECYCLE_UNSUPPORTED",
        message: "the persistence store does not implement the version lifecycle methods",
      },
    };
  }
  const svc: LifecycleStore = store;

  const priorActive = await svc.getActiveVersion(tenantId, source.sourceId);
  const nextNumber = (await svc.maxVersionNumber(tenantId, source.sourceId)) + 1;

  const ingestion = await ingestKnowledgeDocument({
    tenantId,
    source,
    text,
    version,
    embed,
    store: svc,
    provenance,
    createdAt,
    versionNumber: nextNumber,
    ...(priorActive ? { supersedes: priorActive.recordId } : {}),
  });

  if (!ingestion.ok) {
    return {
      ok: false,
      code: "FAILED",
      ingestion,
      error: ingestion.error ?? { code: "INGESTION_FAILED", message: "ingestion failed" },
    };
  }

  const record = ingestion.document ?? null;

  // DUPLICATE (or embedding-blocked on an already-existing row): the identical
  // content is already the current knowledge. Never supersede, never renumber.
  if (ingestion.status === "DUPLICATE") {
    return { ok: true, code: "DUPLICATE", record: record ?? undefined, ingestion };
  }

  // A genuinely new version was persisted and is ACTIVE. Flip the prior ACTIVE
  // version to SUPERSEDED so exactly one version stays selectable.
  let supersededRecordId: string | undefined;
  if (priorActive && record && priorActive.recordId !== record.recordId) {
    await svc.setVersionStatus(tenantId, priorActive.recordId, "SUPERSEDED");
    supersededRecordId = priorActive.recordId;
  }

  return {
    ok: true,
    code: ingestion.status === "EMBEDDING_BLOCKED" ? "EMBEDDING_BLOCKED" : "INGESTED",
    record: record ?? undefined,
    supersededRecordId,
    ingestion,
  };
}

export interface TransitionArgs {
  tenantId: string;
  recordId: string;
  to: RecordStatus;
  store?: KnowledgeStore;
}

/**
 * Fail-closed lifecycle transition of a single version. The transition is
 * validated against the VERSION_TRANSITIONS authority BEFORE any write; an
 * illegal move returns TRANSITION_BLOCKED (ok:false) and mutates nothing.
 */
export async function transitionVersion(args: TransitionArgs): Promise<LifecycleResult> {
  const { tenantId, recordId, to, store } = args;
  if (!hasLifecycle(store)) {
    return {
      ok: false,
      code: "LIFECYCLE_UNSUPPORTED",
      error: { code: "LIFECYCLE_UNSUPPORTED", message: "store lacks lifecycle methods" },
    };
  }
  const svc: LifecycleStore = store;
  const current = await svc.findRecord(tenantId, recordId);
  if (!current) {
    return {
      ok: false,
      code: "FAILED",
      error: { code: "VERSION_NOT_FOUND", message: `record ${recordId} not found for tenant` },
    };
  }
  // The version machine governs ACTIVE/SUPERSEDED/INVALID/DELETED. ARCHIVED is
  // a separate content-withdrawal state and is NOT a node in this machine, so
  // any transition to/from it is rejected fail-closed (never silently allowed).
  const fromIsVersion = (VERSION_LIFECYCLE_STATUSES as readonly string[]).includes(current.status);
  const toIsVersion = (VERSION_LIFECYCLE_STATUSES as readonly string[]).includes(to);
  if (!fromIsVersion || !toIsVersion || !canTransitionVersion(current.status as VersionLifecycleStatus, to as VersionLifecycleStatus)) {
    return {
      ok: false,
      code: "TRANSITION_BLOCKED",
      record: current,
      error: {
        code: "ILLEGAL_TRANSITION",
        message: `illegal transition ${current.status} -> ${to}`,
      },
    };
  }
  await svc.setVersionStatus(tenantId, recordId, to);
  return { ok: true, code: "TRANSITIONED", record: { ...current, status: to } };
}

/** All versions of a source, ordered by versionNumber ascending. */
export async function listVersions(
  tenantId: string,
  sourceId: string,
  store: KnowledgeStore,
): Promise<readonly KnowledgeRecord[]> {
  if (!hasLifecycle(store)) return [];
  return store.findVersionsBySource(tenantId, sourceId);
}

/** The single currently-ACTIVE version of a source, or null. */
export async function getActiveVersion(
  tenantId: string,
  sourceId: string,
  store: KnowledgeStore,
): Promise<KnowledgeRecord | null> {
  if (!hasLifecycle(store)) return null;
  return store.getActiveVersion(tenantId, sourceId);
}

/**
 * Build a read-only KnowledgeProvenanceChain for a version. Pure projection
 * over persisted rows + (when object-backed) the source's object reference.
 * Validation is fail-closed: a malformed chain returns null, never a guess.
 */
export async function describeProvenance(
  tenantId: string,
  recordId: string,
  store: KnowledgeStore,
): Promise<KnowledgeProvenanceChain | null> {
  const record = await store.findRecord(tenantId, recordId);
  if (!record) return null;

  let objectRefId: string | null = null;
  if (typeof store.findObjectsByTenant === "function") {
    const objs = await store.findObjectsByTenant(tenantId);
    const match = objs.find((o) => o.sourceId === record.sourceId && o.status === "ACTIVE");
    if (match) objectRefId = match.objectRefId;
  }

  const chain: KnowledgeProvenanceChain = {
    tenantId: record.tenantId,
    sourceId: record.sourceId,
    recordId: record.recordId,
    version: record.version,
    versionNumber: record.versionNumber ?? 0,
    contentHash: record.contentHash,
    lifecycleStatus: record.status,
    supersedes: record.supersedes ?? null,
    objectRefId,
  };
  // versionNumber 0 (legacy row without an ordinal) would fail validation; that
  // is honest — an un-versioned legacy record cannot produce a provenance
  // chain, rather than fabricating an ordinal.
  const valid = validateKnowledgeProvenanceChain(chain);
  return valid.ok ? chain : null;
}

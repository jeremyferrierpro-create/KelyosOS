// tests/unit/foundation-68-lifecycle.test.mjs
// FOUNDATION-68 — KNOWLEDGE VERSION LIFECYCLE / PROVENANCE / VERSIONING.
// Deterministic unit coverage of the pure contract machine (transitions,
// validators, provenance chain) and the in-memory lifecycle wrapper (version
// numbering, supersession, idempotency, retrieval exclusion, tenant isolation).
// Synthetic data ONLY; nothing here proves PostgreSQL durability (that is the
// live DB suite) or any provider.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  VERSION_LIFECYCLE_STATUSES,
  VERSION_TRANSITIONS,
  canTransitionVersion,
  validateVersionTransition,
  validateKnowledgeProvenanceChain,
  validateKnowledgeRecord,
  validateKnowledgeChunk,
  RECORD_STATUSES,
  hashContent,
} from "../../packages/contracts/dist/index.js";
import { createInMemoryKnowledgeStore } from "../../services/api/dist/knowledge-store.js";
import {
  ingestKnowledgeVersion,
  transitionVersion,
  listVersions,
  getActiveVersion,
  describeProvenance,
} from "../../services/api/dist/knowledge-lifecycle.js";

const TENANT = "f68-unit-tenant";
const prov = (createdAt = "2026-01-01T00:00:00.000Z") => ({
  source: "kelyos-ingestion",
  provider: "kelyos-core",
  model: "deterministic-v1",
  modelVersion: "1",
  promptVersion: "n/a",
  irVersion: "n/a",
  validatorVersion: "f68.1",
  createdAt,
  confidence: null,
});
const src = (sourceId, version = "1") => ({
  sourceId,
  tenantId: TENANT,
  kind: "DOCUMENT",
  version,
  status: "ACTIVE",
});

describe("F68 contract — version lifecycle machine", () => {
  it("exposes exactly the four version states (no unnecessary statuses)", () => {
    assert.deepEqual([...VERSION_LIFECYCLE_STATUSES], ["ACTIVE", "SUPERSEDED", "INVALID", "DELETED"]);
  });

  it("RECORD_STATUSES is a strict superset covering the version machine", () => {
    for (const s of VERSION_LIFECYCLE_STATUSES) assert.ok(RECORD_STATUSES.includes(s), `${s} present`);
    assert.ok(RECORD_STATUSES.includes("ARCHIVED"), "ARCHIVED retained");
  });

  it("allows only the sanctioned forward transitions", () => {
    assert.deepEqual([...VERSION_TRANSITIONS.ACTIVE], ["SUPERSEDED", "INVALID", "DELETED"]);
    assert.deepEqual([...VERSION_TRANSITIONS.SUPERSEDED], ["INVALID", "DELETED"]);
    assert.deepEqual([...VERSION_TRANSITIONS.INVALID], ["DELETED"]);
    assert.deepEqual([...VERSION_TRANSITIONS.DELETED], []);
  });

  it("canTransitionVersion: legal, idempotent, and rejects regressions", () => {
    assert.equal(canTransitionVersion("ACTIVE", "SUPERSEDED"), true);
    assert.equal(canTransitionVersion("SUPERSEDED", "DELETED"), true);
    assert.equal(canTransitionVersion("ACTIVE", "ACTIVE"), true, "self = idempotent");
    assert.equal(canTransitionVersion("SUPERSEDED", "ACTIVE"), false, "no resurrection");
    assert.equal(canTransitionVersion("DELETED", "ACTIVE"), false, "terminal");
    assert.equal(canTransitionVersion("DELETED", "INVALID"), false, "terminal");
  });

  it("validateVersionTransition is fail-closed and never coerces to ok", () => {
    assert.equal(validateVersionTransition("ACTIVE", "INVALID").ok, true);
    const bad = validateVersionTransition("DELETED", "ACTIVE");
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => /ILLEGAL|illegal/i.test(e)), "explains the illegal transition");
  });

  it("provenance chain validator requires tenant + ordinal + status", () => {
    const good = {
      tenantId: TENANT, sourceId: "s", recordId: "r", version: "1", versionNumber: 1,
      contentHash: hashContent("x"), lifecycleStatus: "ACTIVE", supersedes: null, objectRefId: null,
    };
    assert.equal(validateKnowledgeProvenanceChain(good).ok, true);
    assert.equal(validateKnowledgeProvenanceChain({ ...good, tenantId: "" }).ok, false);
    assert.equal(validateKnowledgeProvenanceChain({ ...good, versionNumber: 0 }).ok, false);
    assert.equal(validateKnowledgeProvenanceChain({ ...good, lifecycleStatus: "NOPE" }).ok, false);
    assert.equal(validateKnowledgeProvenanceChain({ ...good, objectRefId: undefined }).ok, false, "must be string or null");
  });

  it("record/chunk validators accept the new optional lifecycle fields", () => {
    const rec = {
      recordId: "kr_1", sourceId: "s", tenantId: TENANT, version: "1", content: { text: "a" },
      contentHash: hashContent("a"), provenance: prov(), status: "ACTIVE", versionNumber: 3, supersedes: "kr_0",
    };
    assert.equal(validateKnowledgeRecord(rec).ok, true);
    assert.equal(validateKnowledgeRecord({ ...rec, versionNumber: -2 }).ok, false);
    const chunk = {
      chunkId: "chunk_1", documentId: "kr_1", sourceId: "s", tenantId: TENANT, chunkIndex: 0,
      content: "a", contentHash: hashContent("a"), status: "ACTIVE", version: "1", versionNumber: 3,
    };
    assert.equal(validateKnowledgeChunk(chunk).ok, true);
    assert.equal(validateKnowledgeChunk({ ...chunk, versionNumber: 0 }).ok, false);
  });
});

describe("F68 wrapper — versioning + supersession over the in-memory store", () => {
  it("first version gets ordinal 1, is ACTIVE, and is the active version", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-first";
    const r = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "alpha content one", version: "1", store });
    assert.equal(r.ok, true);
    // No embed fn supplied -> the ONE pipeline honestly reports EMBEDDING_BLOCKED
    // while still persisting the version. Both codes mean the version was created.
    assert.ok(["INGESTED", "EMBEDDING_BLOCKED"].includes(r.code), `created: ${r.code}`);
    assert.equal(r.record.versionNumber, 1);
    assert.equal(r.record.supersedes, undefined);
    const active = await getActiveVersion(TENANT, sourceId, store);
    assert.equal(active.recordId, r.record.recordId);
  });

  it("changed content creates v2, stamps supersedes, and flips v1 to SUPERSEDED", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-super";
    const v1 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "billing report 2025", version: "1", store });
    const v2 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "2"), text: "billing report 2026 revised", version: "2", store });
    assert.ok(["INGESTED", "EMBEDDING_BLOCKED"].includes(v2.code), `created v2: ${v2.code}`);
    assert.equal(v2.record.versionNumber, 2);
    assert.equal(v2.record.supersedes, v1.record.recordId);
    assert.equal(v2.supersededRecordId, v1.record.recordId);

    const versions = await listVersions(TENANT, sourceId, store);
    assert.equal(versions.length, 2);
    assert.equal(versions[0].status, "SUPERSEDED", "oldest is superseded");
    assert.equal(versions[1].status, "ACTIVE", "newest is active");

    const active = await getActiveVersion(TENANT, sourceId, store);
    assert.equal(active.recordId, v2.record.recordId, "exactly one ACTIVE");
  });

  it("identical content re-ingested is DUPLICATE and never supersedes", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-dup";
    const v1 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "stable doc body", version: "1", store });
    const again = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "stable doc body", version: "1", store });
    assert.equal(again.code, "DUPLICATE");
    assert.equal(again.supersededRecordId, undefined, "no supersession on duplicate");
    const versions = await listVersions(TENANT, sourceId, store);
    assert.equal(versions.length, 1, "no redundant version created");
    assert.equal(versions[0].recordId, v1.record.recordId);
  });

  it("superseded version is excluded from default retrieval, active is present", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-retr";
    await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "atlas migration completed on schedule", version: "1", store });
    await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "2"), text: "atlas migration postponed to next quarter", version: "2", store });

    const hits = await store.searchByTokenOverlap("atlas migration", TENANT, 10);
    assert.ok(hits.length > 0, "some result returned");
    const docIds = new Set(hits.map((h) => h.chunk.documentId));
    assert.equal(docIds.size, 1, "only the ACTIVE version's chunks are selectable");
    const active = await getActiveVersion(TENANT, sourceId, store);
    assert.ok(docIds.has(active.recordId), "the retrievable chunks belong to the active version");
  });

  it("tenant isolation: another tenant cannot see or supersede the version chain", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-iso";
    await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "private body", version: "1", store });
    const other = "f68-other-tenant";
    const versions = await listVersions(other, sourceId, store);
    assert.equal(versions.length, 0, "other tenant sees no versions");
    const active = await getActiveVersion(other, sourceId, store);
    assert.equal(active, null);
  });

  it("transitionVersion cascades statuses out of retrieval and blocks illegal moves", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-trans";
    const v1 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "retractable knowledge body", version: "1", store });
    // self-transition is an idempotent success (never an error).
    const idem = await transitionVersion({ tenantId: TENANT, recordId: v1.record.recordId, to: "ACTIVE", store });
    assert.equal(idem.ok, true, "ACTIVE -> ACTIVE is idempotent");
    // a legal forward move to the terminal DELETED state
    const del = await transitionVersion({ tenantId: TENANT, recordId: v1.record.recordId, to: "DELETED", store });
    assert.equal(del.ok, true);
    assert.equal(del.record.status, "DELETED");
    // DELETED is terminal -> any revive is BLOCKED, mutating nothing
    const revive = await transitionVersion({ tenantId: TENANT, recordId: v1.record.recordId, to: "ACTIVE", store });
    assert.equal(revive.ok, false, "DELETED is terminal");
    assert.equal(revive.code, "TRANSITION_BLOCKED");
    const afterDelete = await store.searchByTokenOverlap("retractable knowledge", TENANT, 10);
    assert.equal(afterDelete.length, 0, "deleted version chunks are out of retrieval");
  });

  it("transitionVersion rejects a non-machine ARCHIVED target fail-closed", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-arch";
    const v1 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "archive path body", version: "1", store });
    const r = await transitionVersion({ tenantId: TENANT, recordId: v1.record.recordId, to: "ARCHIVED", store });
    assert.equal(r.ok, false);
    assert.equal(r.code, "TRANSITION_BLOCKED", "ARCHIVED is outside the version machine");
  });

  it("describeProvenance yields a valid chain for a versioned record", async () => {
    const store = createInMemoryKnowledgeStore();
    const sourceId = "f68-src-prov";
    const v1 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "1"), text: "provenance alpha", version: "1", store });
    const v2 = await ingestKnowledgeVersion({ tenantId: TENANT, source: src(sourceId, "2"), text: "provenance beta", version: "2", store });
    const chain = await describeProvenance(TENANT, v2.record.recordId, store);
    assert.ok(chain, "chain built");
    assert.equal(validateKnowledgeProvenanceChain(chain).ok, true);
    assert.equal(chain.versionNumber, 2);
    assert.equal(chain.supersedes, v1.record.recordId);
    assert.equal(chain.sourceId, sourceId);
    assert.equal(chain.objectRefId, null, "no object-backed source in this unit path");
  });

  it("a store without lifecycle methods yields LIFECYCLE_UNSUPPORTED (never a fake)", async () => {
    const bare = {
      putSource: async () => {}, putRecord: async () => {}, putChunks: async () => {},
      findRecord: async () => null, findChunksByDocument: async () => [], findChunksByTenant: async () => [],
      searchByTokenOverlap: async () => [], counts: async () => ({ sources: 0, records: 0, chunks: 0 }),
    };
    const r = await ingestKnowledgeVersion({ tenantId: TENANT, source: src("f68-src-bare", "1"), text: "x y z", version: "1", store: bare });
    assert.equal(r.ok, false);
    assert.equal(r.code, "LIFECYCLE_UNSUPPORTED");
  });
});

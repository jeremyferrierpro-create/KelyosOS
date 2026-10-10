// tests/database/foundation-68-durable-lifecycle.test.mjs
// FOUNDATION-68 — DURABLE KNOWLEDGE VERSION LIFECYCLE over REAL POSTGRESQL.
//
// THE CENTRAL DURABILITY PROOF for versioning: a source is versioned through
// the lifecycle wrapper over a LIVE PgKnowledgeStore (migration 0009 applied
// automatically by connectDataPlane), a second version SUPERSEDES the first,
// then the WHOLE backend connection is torn down and a FRESH pool is re-opened.
// The version ordinals, the supersedes link, the lifecycle statuses, the
// retrieval exclusion of the superseded version, the tenant isolation and the
// provenance chain are ALL read back from physically durable PostgreSQL rows.
//
// HONESTY GATE (identical discipline to the F63 durable-knowledge sibling):
// probe DATABASE_URL; if no reachable AUTHORIZED server is configured, record
// BLOCKED and SKIP every check — never pg-mem, never a simulated restart, never
// an in-memory Map presented as durable, never a BLOCKED reported as PASS.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "../../packages/data/dist/index.js";
import { PgKnowledgeStore } from "../../services/api/dist/knowledge-postgres-store.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import {
  ingestKnowledgeVersion,
  listVersions,
  getActiveVersion,
  describeProvenance,
} from "../../services/api/dist/knowledge-lifecycle.js";
import {
  resolveEmbeddingProvider,
  toIngestEmbedFn,
} from "../../services/api/dist/knowledge-embedding.js";
import { validateKnowledgeProvenanceChain } from "../../packages/contracts/dist/index.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f68dur-A-${SUFFIX}`;
const TEN_B = `f68dur-B-${SUFFIX}`;
const SRC = `src-f68-dur-${SUFFIX}`;
const EMBED_ENDPOINT = process.env.KELYOS_EMBEDDING_ENDPOINT || "http://localhost:11434";

// Content-salted text keeps the content-addressed IDs unique against a shared,
// persistent Neon database (identical bytes -> identical IDs -> PK conflict).
const TEXT_V1 =
  `KelyOS durable lifecycle probe ${SUFFIX}. Billing reconciliation for Q3 was ` +
  `completed on the original schedule. The Atlas migration status is ON TRACK.`;
const TEXT_V2 =
  `KelyOS durable lifecycle probe ${SUFFIX}. Billing reconciliation for Q3 was ` +
  `restated after an audit. The Atlas migration status is now DELAYED to Q4.`;

const sourceFor = (version) => Object.freeze({
  sourceId: SRC, tenantId: TEN_A, kind: "DOCUMENT", version, status: "ACTIVE",
});

// -- honest probe -------------------------------------------------------------
let planeA = null;
let embedProvider = null;
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
  planeA = await postgres.connectDataPlane({ env: process.env });
  // Durable knowledge rows FK to tenants(tenant_id); provision through the
  // EXISTING DataStorePort authority (ensureTenant), never a raw bypass.
  await planeA.store.ensureTenant(TEN_A);
  await planeA.store.ensureTenant(TEN_B);
  embedProvider = await resolveEmbeddingProvider({ endpoint: EMBED_ENDPOINT });
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). The durable-lifecycle proof requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ F68-DURABLE-LIFECYCLE: ${BLOCKED}\n`);
}

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

let v1 = null;
let v2 = null;
let planeB = null;
after(async () => {
  if (planeB) await planeB.shutdown().catch(() => {});
});

describe("F68 Durable Knowledge Lifecycle (real PostgreSQL + pgvector)", () => {
  live("D0: version 1 persists durably (source + record + ordinal 1 ACTIVE)", async () => {
    const storeA = new PgKnowledgeStore(planeA.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f68-durable") : undefined;
    v1 = await ingestKnowledgeVersion({ tenantId: TEN_A, source: sourceFor("1"), text: TEXT_V1, version: "1", store: storeA, ...(embed ? { embed } : {}) });
    assert.equal(v1.ok, true, "v1 lifecycle ingest must succeed over the durable store");
    assert.equal(v1.record.versionNumber, 1);
    const persisted = await storeA.findRecord(TEN_A, v1.record.recordId);
    assert.ok(persisted, "v1 record row physically present");
    assert.equal(persisted.versionNumber, 1, "version_number durable column read back");
    assert.equal(persisted.status, "ACTIVE");
  });

  live("D1: version 2 supersedes v1; statuses + supersedes link persist", async () => {
    const storeA = new PgKnowledgeStore(planeA.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f68-durable") : undefined;
    v2 = await ingestKnowledgeVersion({ tenantId: TEN_A, source: sourceFor("2"), text: TEXT_V2, version: "2", store: storeA, ...(embed ? { embed } : {}) });
    assert.equal(v2.record.versionNumber, 2);
    assert.equal(v2.record.supersedes, v1.record.recordId, "v2 supersedes v1");
    assert.equal(v2.supersededRecordId, v1.record.recordId);

    const versions = await listVersions(TEN_A, SRC, storeA);
    assert.deepEqual(versions.map((v) => v.status), ["SUPERSEDED", "ACTIVE"], "one ACTIVE, prior SUPERSEDED (durable)");
    const supPersisted = await storeA.findRecord(TEN_A, v1.record.recordId);
    assert.equal(supPersisted.status, "SUPERSEDED", "v1 durable row flipped to SUPERSEDED");
    const activePersisted = await storeA.findRecord(TEN_A, v2.record.recordId);
    assert.equal(String(activePersisted.supersedes), v1.record.recordId, "supersedes_record_id durable column");
  });

  live("D2: superseded version is excluded from durable retrieval", async () => {
    const storeA = new PgKnowledgeStore(planeA.pool);
    const hits = await storeA.searchByTokenOverlap("billing reconciliation restated audit", TEN_A, 10);
    assert.ok(hits.length > 0, "the ACTIVE version is retrievable");
    for (const h of hits) {
      assert.equal(h.chunk.documentId, v2.record.recordId, "only the ACTIVE version's chunks surface");
    }
  });

  live("D3: teardown + FRESH connection re-reads identical durable lifecycle", async () => {
    await planeA.shutdown();
    planeA = null;
    planeB = await postgres.connectDataPlane({ env: process.env });
    const storeB = new PgKnowledgeStore(planeB.pool);

    const versions = await listVersions(TEN_A, SRC, storeB);
    assert.equal(versions.length, 2, "both versions durable across restart");
    assert.deepEqual(versions.map((v) => v.status), ["SUPERSEDED", "ACTIVE"], "lifecycle statuses durable");
    assert.deepEqual(versions.map((v) => v.versionNumber), [1, 2], "ordinals durable");

    const active = await getActiveVersion(TEN_A, SRC, storeB);
    assert.equal(active.recordId, v2.record.recordId, "exactly one ACTIVE after restart");
    assert.equal(String(active.supersedes), v1.record.recordId, "supersedes link durable");
  });

  live("D4: retrieval exclusion holds after restart (superseded never leaks)", async () => {
    const storeB = new PgKnowledgeStore(planeB.pool);
    const engine = createRetrievalEngine({ store: storeB });
    const results = await engine.retrieve({ tenantId: TEN_A, query: "atlas migration status delayed track", topK: 10, strategy: "METADATA" });
    assert.ok(results.length > 0, "durable lexical retrieval returns the active version");
    for (const r of results) {
      assert.equal(r.chunk.documentId, v2.record.recordId, "no superseded chunk surfaces after restart");
      assert.ok(/DELAYED/.test(r.chunk.content), "the current text is the restated one");
    }
  });

  live("D5: idempotent re-ingest of v2 returns DUPLICATE and does not add a version", async () => {
    const storeB = new PgKnowledgeStore(planeB.pool);
    const embed = embedProvider ? toIngestEmbedFn(embedProvider, "f68-durable") : undefined;
    const again = await ingestKnowledgeVersion({ tenantId: TEN_A, source: sourceFor("2"), text: TEXT_V2, version: "2", store: storeB, ...(embed ? { embed } : {}) });
    assert.equal(again.code, "DUPLICATE", "identical content across restart is idempotent");
    assert.equal(again.supersededRecordId, undefined, "no redundant supersession");
    const versions = await listVersions(TEN_A, SRC, storeB);
    assert.equal(versions.length, 2, "still exactly two versions");
  });

  live("D6: provenance chain survives restart and validates", async () => {
    const storeB = new PgKnowledgeStore(planeB.pool);
    const chain = await describeProvenance(TEN_A, v2.record.recordId, storeB);
    assert.ok(chain, "provenance chain built from durable rows");
    assert.equal(validateKnowledgeProvenanceChain(chain).ok, true, "chain is valid");
    assert.equal(chain.versionNumber, 2);
    assert.equal(chain.supersedes, v1.record.recordId);
    assert.equal(chain.lifecycleStatus, "ACTIVE");
  });

  live("D7: cross-tenant reads return nothing durable (tenant isolation)", async () => {
    const storeB = new PgKnowledgeStore(planeB.pool);
    assert.equal(await storeB.findRecord(TEN_B, v2.record.recordId), null, "foreign tenant cannot read the row");
    const foreignVersions = await listVersions(TEN_B, SRC, storeB);
    assert.equal(foreignVersions.length, 0, "foreign tenant sees no version chain");
    assert.equal(await getActiveVersion(TEN_B, SRC, storeB), null, "no active version for a foreign tenant");
  });

  it("D8: durable store is a distinct implementation from the in-memory store", (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    assert.equal(typeof PgKnowledgeStore, "function");
    assert.ok(PgKnowledgeStore.prototype.findVersionsBySource, "Pg store implements the lifecycle port");
    assert.ok(PgKnowledgeStore.prototype.setVersionStatus);
  });
});

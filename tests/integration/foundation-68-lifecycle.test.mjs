// tests/integration/foundation-68-lifecycle.test.mjs
// FOUNDATION-68 — KNOWLEDGE VERSION LIFECYCLE / PROVENANCE integration.
//
// PROVES (RUNTIME-PROVEN, in-memory substrate — durable proof is the live DB
// suite): the version lifecycle wrapper composes correctly with the ONE F62
// ingestion pipeline and the F62 retrieval engine:
//   - source/version creation, deterministic versionNumber + supersedes chain
//   - repeated ingestion is idempotent (DUPLICATE, no redundant version)
//   - a changed document becomes a new version and SUPERSEDES the prior one
//   - default retrieval (the REAL RetrievalEngine) never surfaces a superseded
//     version because its chunks cascade out of the ACTIVE pool
//   - provenance chain projection is valid for a versioned record
//   - the F56 CognitiveContext seam's transient knowledgeEvidence + retrieved-
//     sources reference ONLY the active version (superseded text cannot leak)
//
// Classification: everything here is RUNTIME-PROVEN over the in-memory store.
// No provider, no PostgreSQL. Synthetic data only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import {
  validateKnowledgeProvenanceChain,
} from "../../packages/contracts/dist/index.js";
import { createInMemoryKnowledgeStore } from "../../services/api/dist/knowledge-store.js";
import {
  ingestKnowledgeVersion,
  transitionVersion,
  listVersions,
  getActiveVersion,
  describeProvenance,
} from "../../services/api/dist/knowledge-lifecycle.js";
import { createRetrievalEngine } from "../../services/api/dist/knowledge-retrieval.js";
import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { assembleCognitiveContext } from "../../services/api/dist/cognitive-context.js";

const TEN = "t-f68-int";
const src = (sourceId, version) => ({
  sourceId, tenantId: TEN, kind: "DOCUMENT", version, status: "ACTIVE",
});

describe("F68 §1 versioning + supersession + retrieval exclusion (in-memory)", () => {
  let store, engine;
  before(() => {
    store = createInMemoryKnowledgeStore();
    engine = createRetrievalEngine({ store });
  });

  it("1.1 creates v1 (ordinal 1, ACTIVE, no supersedes)", async () => {
    const v1 = await ingestKnowledgeVersion({ tenantId: TEN, source: src("s-ret", "1"), text: "quarterly revenue rose fifteen percent", version: "1", store });
    assert.equal(v1.ok, true);
    assert.ok(["INGESTED", "EMBEDDING_BLOCKED"].includes(v1.code), `created: ${v1.code}`);
    assert.equal(v1.record.versionNumber, 1);
    assert.equal(v1.record.supersedes, undefined);
    assert.equal(v1.record.status, "ACTIVE");
  });

  it("1.2 a changed document -> v2 supersedes v1; only v1 flips to SUPERSEDED", async () => {
    const v1 = await store.getActiveVersion(TEN, "s-ret");
    const v2 = await ingestKnowledgeVersion({ tenantId: TEN, source: src("s-ret", "2"), text: "quarterly revenue fell eight percent (restated)", version: "2", store });
    assert.equal(v2.record.versionNumber, 2);
    assert.equal(v2.record.supersedes, v1.recordId);
    assert.equal(v2.supersededRecordId, v1.recordId);
    const versions = await listVersions(TEN, "s-ret", store);
    assert.deepEqual(versions.map((v) => v.status), ["SUPERSEDED", "ACTIVE"], "oldest superseded, newest active");
  });

  it("1.3 the REAL retrieval engine returns only the active version's chunks", async () => {
    const active = await getActiveVersion(TEN, "s-ret", store);
    const hits = await engine.retrieve({ tenantId: TEN, query: "quarterly revenue percent", topK: 10, strategy: "METADATA" });
    assert.ok(hits.length > 0, "some evidence retrieved");
    const docIds = new Set(hits.map((h) => h.chunk.documentId));
    assert.equal(docIds.size, 1, "only one version's chunks are selectable");
    assert.ok(docIds.has(active.recordId), "and it is the ACTIVE version");
  });

  it("1.4 repeated identical content is idempotent (DUPLICATE, no new version)", async () => {
    const before = (await listVersions(TEN, "s-ret", store)).length;
    const again = await ingestKnowledgeVersion({ tenantId: TEN, source: src("s-ret", "2"), text: "quarterly revenue fell eight percent (restated)", version: "2", store });
    assert.equal(again.code, "DUPLICATE");
    assert.equal(again.supersededRecordId, undefined);
    const afterVersions = await listVersions(TEN, "s-ret", store);
    assert.equal(afterVersions.length, before, "no redundant version");
  });

  it("1.5 invalidating an active version cascades it out of retrieval and leaves no ACTIVE", async () => {
    const s2 = "s-inval";
    const v = await ingestKnowledgeVersion({ tenantId: TEN, source: src(s2, "1"), text: "expedited shipping policy draft", version: "1", store });
    const preHits = await engine.retrieve({ tenantId: TEN, query: "expedited shipping policy", topK: 10, strategy: "METADATA", filters: { sourceId: s2 } });
    assert.ok(preHits.length > 0, "active version is retrievable");
    const t = await transitionVersion({ tenantId: TEN, recordId: v.record.recordId, to: "INVALID", store });
    assert.equal(t.ok, true);
    assert.equal(t.record.status, "INVALID");
    const postHits = await engine.retrieve({ tenantId: TEN, query: "expedited shipping policy", topK: 10, strategy: "METADATA", filters: { sourceId: s2 } });
    assert.equal(postHits.length, 0, "invalidated version is excluded from retrieval");
    assert.equal(await getActiveVersion(TEN, s2, store), null, "no ACTIVE version remains");
  });

  it("1.6 provenance chain projection is valid and links the supersedes edge", async () => {
    const active = await getActiveVersion(TEN, "s-ret", store);
    const chain = await describeProvenance(TEN, active.recordId, store);
    assert.ok(chain, "chain built");
    assert.equal(validateKnowledgeProvenanceChain(chain).ok, true);
    assert.equal(chain.versionNumber, 2);
    assert.ok(chain.supersedes && chain.supersedes.startsWith("kr_"), "supersedes a prior record");
    assert.equal(chain.lifecycleStatus, "ACTIVE");
    assert.equal(chain.contentHash, active.contentHash);
  });

  it("1.7 cross-source versionNumber sequences are independent", async () => {
    await ingestKnowledgeVersion({ tenantId: TEN, source: src("s-a", "1"), text: "alpha body text here", version: "1", store });
    const b2 = await ingestKnowledgeVersion({ tenantId: TEN, source: src("s-b", "1"), text: "beta body text here", version: "1", store });
    assert.equal(b2.record.versionNumber, 1, "s-b first version is ordinal 1 regardless of s-a");
  });
});

// ===========================================================================
// §2 COGNITIVE CONTEXT — the transient evidence references ONLY the active version
// ===========================================================================
describe("F68 §2 CognitiveContext evidence excludes superseded versions", () => {
  let svc, cogDeps;
  const SECRET = "f68-int-secret";
  const USERS = [{ tenantId: TEN, actorId: "ops", passwordHash: hashCredential("pw"), scopes: ["knowledge:ingest"] }];

  before(async () => {
    const store = createInMemoryKnowledgeStore();
    // v1 and v2 share the query tokens; only the ACTIVE one may surface.
    await ingestKnowledgeVersion({ tenantId: TEN, source: src("ctx-src", "1"), text: "Atlas platform migration scheduled for March", version: "1", store });
    const v2 = await ingestKnowledgeVersion({ tenantId: TEN, source: src("ctx-src", "2"), text: "Atlas platform migration postponed to September", version: "2", store });
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {}, knowledgeStore: store });
    const d = svc.data;
    const slice = { store: d.store, runs: d.runs, events: d.events, approvals: d.approvals, operator: d.operator };
    cogDeps = {
      crm: slice, projects: slice, documents: slice, operator: d.operator,
      memory: { store: d.store, runs: d.runs }, memoryDurable: false,
      knowledgeEngine: createRetrievalEngine({ store }),
    };
    // expose the active id for assertions
    cogDeps.__activeId = v2.record.recordId;
  });
  after(() => svc?.server?.close?.());

  it("2.1 assembled context marks knowledge AVAILABLE", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal: { tenantId: TEN, actorId: "ops", role: "operator", scopes: ["knowledge:ingest"] },
      traceId: "f68-ctx-trace", requestText: "what is the Atlas migration status",
      knowledgeQuery: { query: "Atlas platform migration", topK: 5, strategy: "HYBRID" },
    });
    assert.equal(r.ok, true, "context assembled");
    assert.equal(r.context.knowledge.status, "AVAILABLE", "knowledge seam AVAILABLE");
    assert.ok(r.knowledgeEvidence.length > 0, "evidence present");
  });

  it("2.2 no superseded chunk leaks into evidence or retrievedSources", async () => {
    const r = await assembleCognitiveContext(cogDeps, {
      principal: { tenantId: TEN, actorId: "ops", role: "operator", scopes: ["knowledge:ingest"] },
      traceId: "f68-ctx-trace-2", requestText: "Atlas migration",
      knowledgeQuery: { query: "Atlas platform migration scheduled postponed September March", topK: 10, strategy: "METADATA" },
    });
    assert.equal(r.ok, true);
    const activeId = cogDeps.__activeId;
    const evDocIds = new Set(r.knowledgeEvidence.map((e) => e.chunk.documentId));
    for (const id of evDocIds) assert.equal(id, activeId, "every evidence chunk belongs to the ACTIVE version");
    const srcDocIds = new Set((r.context.knowledge.retrievedSources ?? []).map((s) => s.documentId));
    for (const id of srcDocIds) assert.equal(id, activeId, "retrievedSources reference only the ACTIVE version");
  });
});

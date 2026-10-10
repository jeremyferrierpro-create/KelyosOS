// tests/integration/foundation-66-object-storage.test.mjs
// FOUNDATION-66 — REAL NEON OBJECT STORAGE ADAPTER: contract, isolation guards,
// and transport-agnostic route enforcement.
//
// WHAT F66 CHANGES: F65 could only inject a transport double because no networked
// Object Storage was reachable. F66 adds a REAL Neon S3-compatible adapter
// (neon-object-storage.ts). The *real* object-storage proofs (actual PUT/GET/HEAD
// against the live bucket) live in tests/database/foundation-66-object-storage.test.mjs
// — NEVER here, because §20 forbids counting any mock as Object Storage proof.
//
// This suite therefore proves, WITHOUT claiming any cloud proof:
//  - the env resolver honestly yields NEON_S3_CONFIGURED vs GATED-BLOCKED and never
//    leaks a credential value;
//  - the SDK dependency is ISOLATED to the single adapter (guard 10: the knowledge
//    plane and the server depend only on ObjectStoragePort);
//  - NO runtime path imports Neon MCP or the Neon Management API for file access
//    (§19: MCP is developer/discovery, never the runtime transport);
//  - the HTTP route is transport-agnostic and enforces tenant namespace + path
//    traversal (§9/§11) — exercised over an injected memory double so the ROUTE
//    logic is tested while the *storage* is not asserted as real.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const ROOTFS = ROOT.replace(/\\/g, "/");
function listTs(dirRel) {
  const out = [];
  const abs = join(ROOT, dirRel);
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith(".ts")) out.push(p.replace(/\\/g, "/").slice(ROOTFS.length + 1));
    }
  };
  walk(abs);
  return out;
}

import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { createInMemoryKnowledgeStore } from "../../services/api/dist/knowledge-store.js";
import { createInMemoryObjectStorage } from "../../services/api/dist/object-storage-port.js";
import {
  createNeonS3ObjectStorage,
  createObjectStorageFromEnv,
} from "../../services/api/dist/neon-object-storage.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN_A = `f66-A-${SUFFIX}`;
const TEN_B = `f66-B-${SUFFIX}`;
const SECRET_VALUE = `ak_${SUFFIX}_SECRET_DO_NOT_LEAK`;
const DOC_A = `Kelyos F66 route doc (${SUFFIX}): billing reconciliation runs on PostgreSQL with an OPEN schema migration task.`;

// ===========================================================================
// §A — ENV RESOLVER HONESTY (no network; construction only)
// ===========================================================================
describe("F66 Env resolver honesty", () => {
  it("A1: complete env -> NEON_S3_CONFIGURED with a neon-s3 port and PRESENT detail", () => {
    const r = createObjectStorageFromEnv({
      AWS_ENDPOINT_URL_S3: "https://example.storage.neon.tech",
      AWS_REGION: "eu-central-1",
      AWS_ACCESS_KEY_ID: "AKIATESTTEST",
      AWS_SECRET_ACCESS_KEY: SECRET_VALUE,
    });
    assert.equal(r.status, "NEON_S3_CONFIGURED");
    assert.ok(r.port, "a port is returned");
    assert.equal(r.port.id, "neon-s3");
    assert.deepEqual(r.detail, { endpoint: "PRESENT", region: "PRESENT", accessKeyId: "PRESENT", secretAccessKey: "PRESENT" });
  });

  it("A2: missing a credential -> GATED-BLOCKED and null port (fail-closed, no fabricated adapter)", () => {
    const r = createObjectStorageFromEnv({ AWS_ENDPOINT_URL_S3: "https://x", AWS_REGION: "eu-central-1", AWS_ACCESS_KEY_ID: "AK" });
    assert.equal(r.status, "GATED-BLOCKED");
    assert.equal(r.port, null);
    assert.equal(r.detail.secretAccessKey, "ABSENT");
  });

  it("A3: empty env -> GATED-BLOCKED (nothing assumed)", () => {
    const r = createObjectStorageFromEnv({});
    assert.equal(r.status, "GATED-BLOCKED");
    assert.equal(r.port, null);
  });

  it("A4: resolver output never contains a credential VALUE (secret safety)", () => {
    const r = createObjectStorageFromEnv({
      AWS_ENDPOINT_URL_S3: "https://example.storage.neon.tech",
      AWS_REGION: "eu-central-1",
      AWS_ACCESS_KEY_ID: "AKIATESTTEST",
      AWS_SECRET_ACCESS_KEY: SECRET_VALUE,
    });
    const blob = JSON.stringify(r);
    assert.ok(!blob.includes(SECRET_VALUE), "secret value must not appear in the resolution");
    assert.ok(!blob.includes("AKIATESTTEST"), "access key id must not appear in the resolution");
  });

  it("A5: createNeonS3ObjectStorage exposes exactly the needed read + private-bucket ops", () => {
    const os = createNeonS3ObjectStorage({ endpoint: "https://example.storage.neon.tech", region: "eu-central-1", accessKeyId: "AK", secretAccessKey: "SK" });
    assert.equal(os.id, "neon-s3");
    for (const m of ["get", "head", "put", "remove", "listBuckets"]) {
      assert.equal(typeof os[m], "function", `${m} is a function`);
    }
  });
});

// ===========================================================================
// §B — ARCHITECTURE / DEPENDENCY-ISOLATION GUARDS (static source)
// ===========================================================================
describe("F66 Dependency-isolation & MCP guards (static source)", () => {
  const ADAPTER = "services/api/src/neon-object-storage.ts";

  it("B1: neon-object-storage.ts is the ONLY runtime source that imports the S3 SDK", () => {
    const importers = listTs("services/api/src")
      .filter((f) => /@aws-sdk|S3Client|GetObjectCommand/.test(read(f)));
    assert.deepEqual(importers, ["services/api/src/neon-object-storage.ts"], "only the isolated adapter may import the SDK");
  });

  it("B2: the knowledge plane never touches the SDK or the adapter (guard 10)", () => {
    for (const rel of [
      "services/api/src/object-knowledge-ingestion.ts",
      "services/api/src/document-extraction.ts",
      "services/api/src/object-storage-port.ts",
      "services/api/src/knowledge-ingestion.ts",
      "services/api/src/knowledge-retrieval.ts",
      "services/api/src/knowledge-postgres-store.ts",
    ]) {
      const src = strip(read(rel));
      assert.ok(!/@aws-sdk|S3Client|neon-object-storage/.test(src), `${rel} must not import the SDK or the adapter`);
    }
  });

  it("B2b: the server (composition root) imports ONLY the adapter factory, never the SDK", () => {
    const src = strip(read("services/api/src/server.ts"));
    assert.ok(!/@aws-sdk|S3Client/.test(src), "server.ts must not import the SDK directly");
    assert.ok(/createObjectStorageFromEnv/.test(src), "server.ts wires Object Storage via the isolated factory");
  });

  it("B3: NO runtime source imports Neon MCP or uses the Neon Management API for files (§19)", () => {
    for (const f of listTs("services/api/src")) {
      const src = strip(read(f));
      assert.ok(!/from\s+"[^"]*mcp[^"]*"|NeonMCP|MCPClient|modelcontextprotocol|console\.neon\.tech|neon\.tech\/api|\/api\/v1\/projects/i.test(src), `${f}: runtime must never depend on Neon MCP / Management API`);
    }
  });

  it("B4: the adapter speaks S3 path-style directly and never through MCP", () => {
    const src = strip(read(ADAPTER));
    assert.ok(/forcePathStyle:\s*true/.test(src), "Neon S3 requires path-style addressing");
    assert.ok(/new S3Client\(/.test(src), "constructs a real S3 client");
    assert.ok(!/MCP/i.test(src), "the adapter has no MCP coupling");
  });

  it("B5: the adapter reads env by NAME and never logs/returns a credential value", () => {
    const src = read(ADAPTER);
    assert.ok(/process\.env|NodeJS\.ProcessEnv/.test(src), "the env factory reads env");
    // No console.* anywhere in the adapter (nothing to leak).
    assert.ok(!/console\./.test(src), "adapter never logs");
  });

  it("B6: the F65 honest GATED resolver still exists (port not silently trusted)", () => {
    const src = strip(read("services/api/src/object-storage-port.ts"));
    assert.ok(/GATED-BLOCKED/.test(src), "the port keeps its fail-closed gated resolver");
  });
});

// ===========================================================================
// §C — HTTP ROUTE ENFORCEMENT over an INJECTED transport double (memory).
// This tests ROUTE logic (tenant namespace + traversal), NOT real storage.
// ===========================================================================
const USERS = [
  { tenantId: TEN_A, actorId: "opsA", passwordHash: hashCredential("pwA"), scopes: ["agent:run", "knowledge:ingest"] },
  { tenantId: TEN_B, actorId: "opsB", passwordHash: hashCredential("pwB"), scopes: ["agent:run", "knowledge:ingest"] },
];
const mem = createInMemoryObjectStorage();
mem.put("documents", `${TEN_A}/ok.txt`, DOC_A, "text/plain");
let svc = null;

before(async () => {
  svc = await startService(0, {
    auth: { secret: "f66-integration-secret", users: USERS },
    env: {},
    knowledgeStore: createInMemoryKnowledgeStore(),
    objectStorage: mem,
  });
});
after(() => { if (svc) svc.server.close(); });

async function tok(tenantId, actorId, password) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/auth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId, actorId, password }) });
  return (await res.json()).token;
}
async function ingest(t, body) {
  const res = await fetch(`http://127.0.0.1:${svc.port}/api/knowledge/ingest-object`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

describe("F66 Route namespace + traversal enforcement (injected double)", () => {
  it("C1: an object under the caller's own namespace is accepted", async () => {
    const t = await tok(TEN_A, "opsA", "pwA");
    const r = await ingest(t, { bucket: "documents", objectKey: `${TEN_A}/ok.txt`, sourceId: `s-${TEN_A}`, mimeType: "text/plain" });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200));
    assert.ok(["INGESTED", "EMBEDDING_BLOCKED"].includes(r.body.status), `got ${r.body.status}`);
  });

  it("C2: ingesting another tenant's object key is DENIED (prefix namespace)", async () => {
    const t = await tok(TEN_A, "opsA", "pwA");
    const r = await ingest(t, { bucket: "documents", objectKey: `${TEN_B}/ok.txt`, mimeType: "text/plain" });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, "OBJECT_KEY_TENANT_MISMATCH");
  });

  it("C3: a path-traversal key under a nominal prefix is DENIED (§11)", async () => {
    const t = await tok(TEN_A, "opsA", "pwA");
    const r = await ingest(t, { bucket: "documents", objectKey: `${TEN_A}/../${TEN_B}/secret.txt`, mimeType: "text/plain" });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, "OBJECT_KEY_TRAVERSAL");
  });

  it("C4: a declared foreign tenantId in the body is rejected by edge auth", async () => {
    const t = await tok(TEN_A, "opsA", "pwA");
    const r = await ingest(t, { tenantId: TEN_B, bucket: "documents", objectKey: `${TEN_B}/ok.txt`, mimeType: "text/plain" });
    assert.ok(r.status === 401 || r.status === 403, `edge rejects body tenant != token, got ${r.status}`);
  });

  it("C5: a missing object in the caller namespace -> 404", async () => {
    const t = await tok(TEN_A, "opsA", "pwA");
    const r = await ingest(t, { bucket: "documents", objectKey: `${TEN_A}/ghost.txt`, mimeType: "text/plain" });
    assert.equal(r.status, 404);
  });

  it("C6: no auth -> 401", async () => {
    const res = await fetch(`http://127.0.0.1:${svc.port}/api/knowledge/ingest-object`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bucket: "documents", objectKey: `${TEN_A}/ok.txt` }) });
    assert.equal(res.status, 401);
  });

  it("C7: no injected Object Storage -> 503 GATED-BLOCKED (fail-closed, never faked)", async () => {
    const svc2 = await startService(0, { auth: { secret: "x", users: USERS }, env: {}, knowledgeStore: createInMemoryKnowledgeStore() });
    try {
      const t = await (async () => { const rr = await fetch(`http://127.0.0.1:${svc2.port}/api/auth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId: TEN_A, actorId: "opsA", password: "pwA" }) }); return (await rr.json()).token; })();
      const r = await fetch(`http://127.0.0.1:${svc2.port}/api/knowledge/ingest-object`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify({ bucket: "documents", objectKey: `${TEN_A}/ok.txt`, mimeType: "text/plain" }) });
      const body = await r.json();
      assert.equal(r.status, 503);
      assert.equal(body.status, "GATED-BLOCKED");
    } finally {
      svc2.server.close();
    }
  });
});

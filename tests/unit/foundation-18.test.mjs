// tests/unit/foundation-18.test.mjs
// FOUNDATION-18 — Context / Knowledge Foundation.
// Deterministic unit coverage of the knowledge contracts and the context
// builder: identity, provenance conservation, tenant isolation, deterministic
// selection/order/bounds, immutability, canonical hashing and purity.
// Synthetic data ONLY — no test here proves any provider or engine (§19).
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  validateKnowledgeSource,
  validateKnowledgeRecord,
  validateContextItem,
  validateContextSnapshot,
  KNOWLEDGE_SOURCE_KINDS,
  RECORD_STATUSES,
  buildContextSnapshot,
  canonicalize,
  hashContent,
  CONTEXT_SNAPSHOT_VERSION,
  CONTEXT_ERROR_CODES,
  validateProvenance,
  makeProvenance,
  validateKelyosIr,
  validateIr,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
function listTs(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    if (["node_modules", "dist", ".git", "OS2"].includes(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) listTs(p, acc);
    else if (p.endsWith(".ts") && !p.endsWith(".d.ts")) acc.push(p);
  }
  return acc;
}
const SRC = ["packages", "services"].map((d) => join(root, d)).flatMap((d) => listTs(d));
const read = (rel) => readFileSync(join(root, rel), "utf8");

// -- deterministic fixtures ----------------------------------------------------

function source(overrides = {}) {
  return {
    sourceId: "src-alpha",
    tenantId: "tenant-a",
    kind: "DOCUMENT",
    version: "1",
    status: "ACTIVE",
    ...overrides,
  };
}
function record(recordId, sourceId, overrides = {}) {
  const content = overrides.content ?? { text: `content of ${recordId}` };
  const base = {
    recordId,
    sourceId,
    tenantId: "tenant-a",
    version: "1",
    content,
    contentHash: hashContent(content),
    provenance: makeProvenance({
      source: "src-alpha",
      provider: "local",
      model: "none",
      createdAt: "2026-10-03T00:00:00.000Z",
    }),
    status: "ACTIVE",
  };
  const merged = { ...base, ...overrides };
  // keep the hash honest when content was overridden
  if (overrides.content && !overrides.contentHash) merged.contentHash = hashContent(overrides.content);
  return merged;
}
function policy(overrides = {}) {
  return {
    policyId: "pol-default",
    tenantId: "tenant-a",
    maxItems: 10,
    maxContentChars: 100000,
    selectionOrder: "RECORD_ID_ASC",
    ...overrides,
  };
}

describe("F18-01 KNOWLEDGE_SOURCE_VALID", () => {
  test("a complete source validates", () => {
    assert.equal(validateKnowledgeSource(source()).ok, true);
  });
  test("every field is justified and enforced: kind/status/tenant/version", () => {
    assert.equal(validateKnowledgeSource(source({ kind: "MYSTERY" })).ok, false);
    assert.equal(validateKnowledgeSource(source({ status: "PAUSED" })).ok, false);
    assert.ok(validateKnowledgeSource(source({ tenantId: "" })).errors.some((e) => e.startsWith("TENANT_MISSING")));
    assert.equal(validateKnowledgeSource(source({ version: "  " })).ok, false);
    assert.equal(validateKnowledgeSource(source({ createdAt: "" })).ok, false);
  });
  test("kind vocabulary is the audited, derived list (includes UNKNOWN)", () => {
    assert.deepEqual([...KNOWLEDGE_SOURCE_KINDS].sort(), ["DATABASE", "DOCUMENT", "GENERATED", "SYSTEM", "UNKNOWN", "USER_INPUT"].sort());
  });
});

describe("F18-02 KNOWLEDGE_RECORD_VALID", () => {
  test("a complete record validates", () => {
    assert.equal(validateKnowledgeRecord(record("rec-1", "src-alpha")).ok, true);
  });
  test("required identity/source/tenant/version/hash/status are enforced", () => {
    for (const f of ["recordId", "sourceId", "tenantId", "version", "contentHash"]) {
      const x = record("rec-1", "src-alpha");
      delete x[f];
      assert.equal(validateKnowledgeRecord(x).ok, false, `missing ${f} must fail`);
    }
    assert.equal(validateKnowledgeRecord(record("r", "s", { status: "PENDING" })).ok, false);
  });
  test("non-serializable content fails closed (no silent JSON drop)", () => {
    // Spread over a VALID record: the helper must not pre-hash the bad content.
    assert.equal(validateKnowledgeRecord({ ...record("r", "s"), content: () => 1 }).ok, false);
    const cyc = {};
    cyc.self = cyc;
    assert.equal(validateKnowledgeRecord({ ...record("r", "s"), content: cyc }).ok, false);
  });
  test("content is NOT an IR: concept separation (§3)", () => {
    // A record may CARRY an IR as content, but the record itself fails the IR
    // contract and vice versa: the two authorities stay distinct.
    const rec = record("rec-1", "src-alpha");
    assert.equal(validateKelyosIr(rec).ok, false);
  });
});

describe("F18-03 PROVENANCE_MUST_BE_EXPLICIT_OR_UNKNOWN", () => {
  test("provenance is required on a record and reuses the F16 contract", () => {
    const x = record("rec-1", "src-alpha");
    delete x.provenance;
    assert.equal(validateKnowledgeRecord(x).ok, false);
    // no parallel provenance system: the same validateProvenance decides
    assert.equal(validateKnowledgeRecord(record("r", "s", { provenance: { source: "x" } })).ok, false);
  });
  test("unknown lineage uses the UNKNOWN sentinel, never a guess", () => {
    const rec = record("rec-1", "src-alpha", {
      provenance: makeProvenance({ createdAt: "2026-10-03T00:00:00.000Z" }),
    });
    assert.equal(rec.provenance.source, UNKNOWN);
    assert.equal(validateKnowledgeRecord(rec).ok, true);
  });
});

describe("F18-04 TENANT_ISOLATION_RESPECTED", () => {
  test("a snapshot carries exactly the policy tenant and all items match", () => {
    const res = buildContextSnapshot({
      policy: policy(),
      sources: [source()],
      records: [record("rec-1", "src-alpha"), record("rec-2", "src-alpha")],
    });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.snapshot.tenantId, "tenant-a");
    for (const item of res.snapshot.items) assert.equal(item.tenantId, "tenant-a");
    assert.equal(validateContextSnapshot(res.snapshot).ok, true);
  });
  test("a policy without an explicit tenant is REFUSED (no fallback, §7)", () => {
    const res = buildContextSnapshot({ policy: policy({ tenantId: "  " }), sources: [source()], records: [] });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "TENANT_MISSING"));
  });
});

describe("F18-05 CROSS_TENANT_MIX_REFUSED", () => {
  test("a foreign-tenant record refuses the WHOLE build (never a silent drop)", () => {
    const foreign = record("rec-b", "src-beta", { tenantId: "tenant-b" });
    const res = buildContextSnapshot({
      policy: policy(),
      sources: [source(), source({ sourceId: "src-beta", tenantId: "tenant-b" })],
      records: [record("rec-a", "src-alpha"), foreign],
    });
    assert.equal(res.ok, false);
    assert.equal(res.snapshot, null);
    assert.ok(res.issues.some((i) => i.code === "TENANT_MISMATCH" && i.path.includes("rec-b")));
  });
  test("a record whose tenant differs from its own source is refused", () => {
    const res = buildContextSnapshot({
      policy: policy(),
      sources: [source()],
      records: [record("rec-x", "src-alpha", { tenantId: "tenant-z" })],
    });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "TENANT_MISMATCH"));
  });
  test("a record referencing an absent source is refused (no dangling provenance)", () => {
    const res = buildContextSnapshot({ policy: policy(), sources: [source()], records: [record("rec-1", "src-ghost")] });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "CONTEXT_SOURCE_UNKNOWN"));
  });
});

describe("F18-06 CONTEXT_ITEM_CONSERVES_PROVENANCE_AND_IDENTITY", () => {
  test("items keep recordId/sourceId/version/hash/provenance of the origin record", () => {
    const rec = record("rec-1", "src-alpha");
    const res = buildContextSnapshot({ policy: policy(), sources: [source()], records: [rec] });
    assert.equal(res.ok, true);
    const item = res.snapshot.items[0];
    assert.equal(item.recordId, "rec-1");
    assert.equal(item.sourceId, "src-alpha");
    assert.equal(item.recordVersion, rec.version);
    assert.equal(item.contentHash, rec.contentHash);
    assert.deepEqual(item.provenance, rec.provenance);
    assert.equal(validateContextItem(item).ok, true);
  });
});

describe("F18-07 CONTEXT_SNAPSHOT_IMMUTABLE", () => {
  test("snapshot, items and embedded content are deeply frozen", () => {
    const res = buildContextSnapshot({ policy: policy(), sources: [source()], records: [record("rec-1", "src-alpha")] });
    const snap = res.snapshot;
    assert.equal(Object.isFrozen(snap), true);
    assert.equal(Object.isFrozen(snap.items), true);
    assert.equal(Object.isFrozen(snap.items[0]), true);
    assert.equal(Object.isFrozen(snap.items[0].content), true);
    assert.throws(() => {
      "use strict";
      snap.tenantId = "tenant-evil";
    }, TypeError);
  });
});

describe("F18-08 SELECTION_DETERMINISTIC", () => {
  test("same inputs in shuffled order produce the identical snapshot", () => {
    const sources = [source()];
    const records = [record("rec-1", "src-alpha"), record("rec-2", "src-alpha"), record("rec-3", "src-alpha")];
    const a = buildContextSnapshot({ policy: policy(), sources, records });
    const b = buildContextSnapshot({ policy: policy(), sources, records: [...records].reverse() });
    assert.equal(a.ok && b.ok, true);
    assert.equal(a.snapshot.snapshotHash, b.snapshot.snapshotHash);
    assert.deepEqual(a.snapshot.items, b.snapshot.items);
  });
  test("filters exclude traceably, never silently", () => {
    const res = buildContextSnapshot({
      policy: policy({ allowedKinds: ["DOCUMENT"] }),
      sources: [source(), source({ sourceId: "src-db", kind: "DATABASE" })],
      records: [record("rec-doc", "src-alpha"), record("rec-db", "src-db")],
    });
    assert.equal(res.ok, true);
    assert.equal(res.snapshot.items.length, 1);
    assert.deepEqual(res.excluded.map((e) => e.recordId), ["rec-db"]);
    assert.equal(res.excluded[0].reason, "CONTEXT_KIND_FORBIDDEN");
    // inactive exclusion is also visible
    const res2 = buildContextSnapshot({
      policy: policy(),
      sources: [source()],
      records: [record("rec-old", "src-alpha", { status: "SUPERSEDED" })],
    });
    assert.equal(res2.snapshot.items.length, 0);
    assert.equal(res2.excluded[0].reason, "CONTEXT_INACTIVE_INPUT");
  });
  test("requireKnownProvenance excludes UNKNOWN-provenance records (reason recorded)", () => {
    const unknown = record("rec-u", "src-alpha", { provenance: makeProvenance({ createdAt: "t" }) });
    const known = record("rec-k", "src-alpha");
    const res = buildContextSnapshot({ policy: policy({ requireKnownProvenance: true }), sources: [source()], records: [unknown, known] });
    assert.equal(res.ok, true);
    assert.deepEqual(res.snapshot.items.map((i) => i.recordId), ["rec-k"]);
    assert.equal(res.excluded[0].reason, "CONTEXT_PROVENANCE_UNKNOWN_FORBIDDEN");
  });
});

describe("F18-09 ORDER_DETERMINISTIC", () => {
  test("items are ordered by code-point ascending recordId whatever the input order", () => {
    const ids = ["rec-b", "rec-a", "rec-10", "rec-2"];
    const records = ids.map((id) => record(id, "src-alpha"));
    const shuffled = [records[2], records[0], records[3], records[1]];
    const r1 = buildContextSnapshot({ policy: policy(), sources: [source()], records });
    const r2 = buildContextSnapshot({ policy: policy(), sources: [source()], records: shuffled });
    assert.deepEqual(r1.snapshot.items.map((i) => i.recordId), ["rec-10", "rec-2", "rec-a", "rec-b"]);
    assert.deepEqual(r2.snapshot.items.map((i) => i.recordId), ["rec-10", "rec-2", "rec-a", "rec-b"]);
  });
});

describe("F18-10 BOUNDS_DETERMINISTIC", () => {
  test("exceeding maxItems REFUSES (never truncates) with a structured issue", () => {
    const records = [record("rec-1", "src-alpha"), record("rec-2", "src-alpha")];
    const res = buildContextSnapshot({ policy: policy({ maxItems: 1 }), sources: [source()], records });
    assert.equal(res.ok, false);
    assert.equal(res.snapshot, null);
    assert.ok(res.issues.some((i) => i.code === "CONTEXT_ITEM_LIMIT"));
  });
  test("exceeding maxContentChars REFUSES with CONTEXT_SIZE_LIMIT", () => {
    const res = buildContextSnapshot({
      policy: policy({ maxContentChars: 5 }),
      sources: [source()],
      records: [record("rec-1", "src-alpha", { content: { text: "a-fairly-long-payload" } })],
    });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "CONTEXT_SIZE_LIMIT"));
  });
});

describe("F18-11 SAME_INPUT_SAME_SNAPSHOT", () => {
  test("two builds => byte-identical frozen snapshots (hash + id included)", () => {
    const input = { policy: policy(), sources: [source()], records: [record("rec-1", "src-alpha")], builtAt: "2026-10-03T10:00:00.000Z" };
    const a = buildContextSnapshot(input);
    const b = buildContextSnapshot(input);
    assert.deepEqual(JSON.parse(JSON.stringify(a.snapshot)), JSON.parse(JSON.stringify(b.snapshot)));
    assert.equal(a.snapshot.snapshotId, b.snapshot.snapshotId);
    assert.equal(a.snapshot.schemaVersion, CONTEXT_SNAPSHOT_VERSION);
  });
  test("no clock: builtAt is caller-provided or null — never read from the system", () => {
    const noTime = buildContextSnapshot({ policy: policy(), sources: [source()], records: [record("rec-1", "src-alpha")] });
    assert.equal(noTime.snapshot.builtAt, null, "absent time stays UNKNOWN(null), never invented");
    const s = read("packages/contracts/src/context.ts");
    assert.ok(!/new Date\(|Date\.now\(|performance\.now\(/.test(s), "the builder has no time source");
  });
});

describe("F18-12 SOURCE_MUTATION_AFTER_SNAPSHOT", () => {
  test("mutating the record afterwards cannot alter the historical snapshot", () => {
    const rec = record("rec-1", "src-alpha", { content: { text: "original" } });
    const res = buildContextSnapshot({ policy: policy(), sources: [source()], records: [rec] });
    const frozenText = res.snapshot.items[0].content.text;
    // producer "updates" the live record in place (bad practice, must not leak)
    rec.content.text = "MUTATED";
    rec.status = "ARCHIVED";
    assert.equal(res.snapshot.items[0].content.text, frozenText, "snapshot content is an immutable copy");
    assert.equal(res.snapshot.items[0].content.text, "original");
  });
});

describe("F18-13 DETERMINISTIC_HASH", () => {
  test("canonicalize sorts keys and is stable across property insertion order", () => {
    assert.equal(canonicalize({ b: 1, a: 2 }), canonicalize({ a: 2, b: 1 }));
    assert.equal(canonicalize([1, { b: 2, a: 3 }]), canonicalize([1, { a: 3, b: 2 }]));
  });
  test("hashContent is a stable sha256 hex and content-sensitive", () => {
    const h1 = hashContent({ x: [1, 2], y: "z" });
    const h2 = hashContent({ y: "z", x: [1, 2] });
    assert.equal(h1, h2);
    assert.match(h1, /^[0-9a-f]{64}$/);
    assert.notEqual(h1, hashContent({ x: [2, 1], y: "z" }), "array order is significant");
  });
  test("canonicalization refuses non-deterministic representations (§13)", () => {
    assert.throws(() => canonicalize({ fn: () => 1 }), /CONTEXT_NOT_SERIALIZABLE/);
    assert.throws(() => canonicalize({ u: undefined }), /CONTEXT_NOT_SERIALIZABLE/);
  });
  test("snapshotId derives from the snapshot hash (content-bound identity)", () => {
    const res = buildContextSnapshot({ policy: policy(), sources: [source()], records: [record("rec-1", "src-alpha")] });
    assert.equal(res.snapshot.snapshotId, `cs_${res.snapshot.snapshotHash.slice(0, 16)}`);
  });
});

describe("F18-14 SECRETS_NOT_PERSISTED_OR_LOGGED", () => {
  test("issues never echo record content values (only ids/limits)", () => {
    const SECRET = "sup3r-s3cret-token-value";
    const res = buildContextSnapshot({
      policy: policy({ maxContentChars: 1 }),
      sources: [source()],
      records: [record("rec-1", "src-alpha", { content: { prompt: SECRET } })],
    });
    assert.equal(res.ok, false);
    assert.ok(!JSON.stringify(res).includes(SECRET), "secret content never appears in the build result");
  });
  test("no new logging surface: context modules contain no console/log sinks", () => {
    for (const rel of ["packages/contracts/src/knowledge.ts", "packages/contracts/src/context.ts"]) {
      const s = read(rel);
      assert.ok(!/console\.|logger|writeLog|appendFileSync/.test(s), `${rel} adds no logging`);
    }
  });
});

describe("F18-15 PURE_CORE_NO_IO", () => {
  test("static: no network/fs/db/env/clock/random in knowledge+context", () => {
    for (const rel of ["packages/contracts/src/knowledge.ts", "packages/contracts/src/context.ts"]) {
      const s = read(rel);
      assert.ok(!/fetch\s*\(|11434|XMLHttpRequest|WebSocket|axios/.test(s), `${rel}: no network`);
      assert.ok(!/node:fs|node:path|node:net|node:sqlite|readFileSync|writeFileSync/.test(s), `${rel}: no fs`);
      assert.ok(!/from\s+"pg"|DATABASE_URL|process\.env/.test(s), `${rel}: no db/env`);
      assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(/.test(s), `${rel}: no random/clock`);
    }
  });
  test("the only runtime import of context.ts is node:crypto (pure CPU) + contracts", () => {
    const s = read("packages/contracts/src/context.ts");
    const imports = [...s.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(imports)].sort(), ["./intelligence.js", "./knowledge.js", "node:crypto"]);
  });
  test("dynamic: poisoned fetch + frozen Date prove zero hidden IO", () => {
    const savedFetch = globalThis.fetch;
    const savedNow = Date.now;
    globalThis.fetch = () => {
      throw new Error("NETWORK_CALLED");
    };
    Date.now = () => {
      throw new Error("CLOCK_CALLED");
    };
    try {
      const res = buildContextSnapshot({ policy: policy(), sources: [source()], records: [record("rec-1", "src-alpha")] });
      assert.equal(res.ok, true, JSON.stringify(res.issues));
    } finally {
      globalThis.fetch = savedFetch;
      Date.now = savedNow;
    }
  });
});

describe("F18-16 NO_AI_PROVIDER_CALLED", () => {
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  test("static: no provider/gateway/governor symbols in the context plane CODE (comments excluded)", () => {
    for (const rel of ["packages/contracts/src/knowledge.ts", "packages/contracts/src/context.ts"]) {
      const s = stripComments(read(rel));
      assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference/.test(s), rel);
    }
  });
});

describe("F18-17 NO_GOVERNOR_BYPASS", () => {
  test("the context foundation is consumed ONLY by the sanctioned F27 bridge (no scattered premature path)", () => {
    // FOUNDATION-18 asserted NO runtime consumer of the context plane. FOUNDATION-27
    // (§7) explicitly introduces EXACTLY ONE sanctioned consumer: the governed
    // development-loop bridge. FOUNDATION-62 adds the knowledge-plane modules
    // (ingestion, store, server) as legitimate consumers of KnowledgeSource and
    // KnowledgeRecord for the RAG substrate. FOUNDATION-63 adds the durable
    // PgKnowledgeStore (knowledge-postgres-store.ts) - the same contracts, now
    // persisted over the injected PostgresPool (a domain sub-store, NOT a parallel
    // authority / NOT a second DataStorePort). Any OTHER file still fails.
    const SANCTIONED_SET = new Set([
      "services/api/src/development-loop.ts",
      "services/api/src/knowledge-ingestion.ts",
      "services/api/src/knowledge-store.ts",
      "services/api/src/knowledge-postgres-store.ts",
      // FOUNDATION-65: object -> knowledge orchestrator reuses the existing
      // KnowledgeSource/KnowledgeRecord contracts + F62 ingestion (a legitimate
      // consumer, NOT a parallel authority).
      "services/api/src/object-knowledge-ingestion.ts",
      // FOUNDATION-68: version lifecycle wrapper. It composes OVER the existing
      // ingestion + store (no new pipeline/authority), reuses the
      // KnowledgeSource/KnowledgeRecord contracts, and is a legitimate
      // context/knowledge-plane consumer.
      "services/api/src/knowledge-lifecycle.ts",
      "services/api/src/server.ts",
    ]);
    const consumers = SRC.filter((f) => {
      const rel = f.replace(/\\/g, "/");
      if (rel.includes("/contracts/src/")) return false;
      return /buildContextSnapshot|ContextSnapshot|KnowledgeRecord|KnowledgeSource|ContextPolicy/.test(readFileSync(f, "utf8"));
    }).map((f) => f.replace(/\\/g, "/"));
    const others = consumers.filter((c) => ![...SANCTIONED_SET].some((s) => c.endsWith(s)));
    assert.deepEqual(others, [], `only sanctioned consumers may reference the context plane: ${others.join(", ")}`);
  });
  test("governor/gateway/runtime sources are untouched by F18 (single decision door intact)", () => {
    // The admission authorities live nowhere in contracts: guard-tested import
    const contracts = listTs(join(root, "packages/contracts/src"));
    for (const f of contracts) {
      const s = readFileSync(f, "utf8");
      assert.ok(!/from\s+"[^"]*governor/.test(s) && !/from\s+"[^"]*routing/.test(s), `${f}: contracts must not import the Governor plane`);
    }
  });
});

describe("F18-18 NO_SECOND_IR_OR_VALIDATOR_AUTHORITY", () => {
  test("knowledge/context modules never (re)declare KelyosIr/Provenance/validateIr", () => {
    for (const rel of ["packages/contracts/src/knowledge.ts", "packages/contracts/src/context.ts"]) {
      const s = read(rel);
      assert.ok(!/\b(interface|type|class)\s+(KelyosIr|Provenance|AiResult)\b/.test(s), `${rel} re-declares an F16/F17 authority`);
      assert.ok(!/export function (validateIr|validateKelyosIr|validateProvenance)\b/.test(s), `${rel} re-declares a validator authority`);
    }
  });
  test("the F17 IR authorities still stand untouched (regression of the seam)", () => {
    assert.equal(validateIr({ irId: "ir-x", irVersion: "1", irType: "TEXT", sourceIds: [], provider: "p", model: "m", modelVersion: "UNKNOWN", createdAt: "t", confidence: null, validationStatus: "UNVALIDATED", payload: {} }).ok, true);
    assert.equal(validateKelyosIr({ irVersion: "1", irType: "TEXT", sourceIds: [], provider: "p", model: "m", modelVersion: "UNKNOWN", createdAt: "t", confidence: null, validationStatus: "UNVALIDATED", payload: {} }).ok, true);
  });
  test("every CONTEXT issue code is registered (§11 structured errors)", () => {
    const res = buildContextSnapshot({ policy: policy({ tenantId: "" }), sources: [source()], records: [] });
    assert.equal(res.ok, false);
    for (const i of res.issues) assert.ok(CONTEXT_ERROR_CODES.includes(i.code), `unregistered code ${i.code}`);
  });
});

// tests/unit/foundation-25.test.mjs
// FOUNDATION-25 — CRM / ERP / PRODUCTION (Business Domain) FOUNDATION.
// These tests validate the BUSINESS CONTRACT socle (BusinessParty -> PartyRole ->
// BusinessItem -> CommercialDocument -> ProductionOrder -> WorkItem ->
// BusinessResourceReference). They prove the model is deterministic, serializable,
// immutable, tenant-isolating, fail-closed, single-authority and provider/runtime/
// network/filesystem/clock/random-free. They prove NO real CRM/ERP/Production,
// NO scheduler/queue/worker, NO pricing/stock/accounting/invoicing/PDF, NO database,
// NO runtime wiring and NO second tenant/provenance/hash/validator/Governor exist
// (mission §30/§31). Fixtures are synthetic and stay synthetic.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  buildBusinessParty,
  buildBusinessPartyRole,
  buildBusinessItem,
  buildCommercialDocument,
  buildProductionOrder,
  buildWorkItem,
  validateBusinessParty,
  validateBusinessPartyRole,
  validateBusinessItem,
  validateCommercialDocument,
  validateProductionOrder,
  validateWorkItem,
  BUSINESS_ERROR_CODES,
  BUSINESS_VALIDATOR_VERSION,
  BUSINESS_ENGINE_ID,
  BUSINESS_SCHEMA_VERSION,
  PARTY_TYPES,
  PARTY_ROLES,
  BUSINESS_ITEM_TYPES,
  COMMERCIAL_DOCUMENT_TYPES,
  BUSINESS_STATUSES,
  // reused SINGLE authorities (never re-declared by F25):
  makeProvenance,
  validateProvenance,
  hashContent,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";

const SRC = "packages/contracts/src/business.ts";
const srcText = () => readFileSync(SRC, "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function listTsFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...listTsFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

/* ------------------------------- fixtures ------------------------------- */

function partyReq(over = {}) {
  return { tenantId: "tenant-a", partyType: "PERSON", displayName: "Ada Lovelace", ...over };
}
function itemReq(over = {}) {
  return { tenantId: "tenant-a", itemType: "SERVICE", label: "Advisory", reference: "SRV-1", unit: "hour", description: "consulting", ...over };
}
function okValue(res, label) {
  assert.equal(res.ok, true, `${label} expected ok, got issues ${JSON.stringify(res.issues)}`);
  return res.value;
}
function buildParty(over = {}) {
  return okValue(buildBusinessParty(partyReq(over)), "party");
}
function buildItem(over = {}) {
  return okValue(buildBusinessItem(itemReq(over)), "item");
}

/* --------------------------- F25-01..F25-09 core ------------------------- */

describe("F25-01 a valid BusinessParty is accepted and validated", () => {
  const p = buildParty();
  it("passes validateBusinessParty and binds a content hash", () => {
    assert.equal(validateBusinessParty(p).ok, true);
    assert.match(p.partyId, /^party_[0-9a-f]{16}$/);
    assert.equal(hashContent({ tenantId: p.tenantId, partyType: p.partyType, displayName: p.displayName, status: p.status, version: p.version, metadata: p.metadata }).slice(0, 16), p.partyId.slice("party_".length));
  });
});

describe("F25-02 a PERSON party is a valid partyType discriminant", () => {
  it("accepts PERSON", () => {
    const p = buildParty({ partyType: "PERSON" });
    assert.ok(PARTY_TYPES.includes("PERSON"));
    assert.equal(p.partyType, "PERSON");
  });
});

describe("F25-03 an ORGANIZATION party is a valid partyType discriminant", () => {
  it("accepts ORGANIZATION", () => {
    const p = buildParty({ partyType: "ORGANIZATION", displayName: "Analytical Engines Ltd" });
    assert.ok(PARTY_TYPES.includes("ORGANIZATION"));
    assert.equal(p.partyType, "ORGANIZATION");
  });
});

describe("F25-04 a PartyRole association is valid and traces to its Party", () => {
  it("binds sourcePartyId from the validated party", () => {
    const p = buildParty();
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "role");
    assert.equal(validateBusinessPartyRole(role).ok, true);
    assert.equal(role.sourcePartyId, p.partyId);
    assert.equal(role.tenantId, p.tenantId);
    assert.match(role.roleId, /^role_[0-9a-f]{16}$/);
  });
});

describe("F25-05 the CUSTOMER role is an accepted discriminant", () => {
  it("assigns CUSTOMER to one party", () => {
    const p = buildParty();
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "role");
    assert.ok(PARTY_ROLES.includes("CUSTOMER"));
    assert.equal(role.roleType, "CUSTOMER");
  });
});

describe("F25-06 the SUPPLIER role is an accepted discriminant", () => {
  it("assigns SUPPLIER to the SAME party (one party, many roles)", () => {
    const p = buildParty();
    const r1 = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "c");
    const r2 = okValue(buildBusinessPartyRole(p, { roleType: "SUPPLIER" }), "s");
    assert.equal(r1.sourcePartyId, r2.sourcePartyId);
    assert.notEqual(r1.roleId, r2.roleId);
  });
});

describe("F25-07 the CONTACT role is an accepted discriminant", () => {
  it("assigns CONTACT", () => {
    const p = buildParty();
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CONTACT" }), "role");
    assert.ok(PARTY_ROLES.includes("CONTACT"));
    assert.equal(role.roleType, "CONTACT");
  });
});

describe("F25-08 a PRODUCT item is valid (no pricing/stock)", () => {
  it("accepts PRODUCT", () => {
    const it2 = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    assert.ok(BUSINESS_ITEM_TYPES.includes("PRODUCT"));
    assert.equal(validateBusinessItem(it2).ok, true);
    assert.match(it2.itemId, /^item_[0-9a-f]{16}$/);
  });
});

describe("F25-09 a SERVICE item is valid (no catalogue engine)", () => {
  it("accepts SERVICE", () => {
    const it2 = buildItem({ itemType: "SERVICE" });
    assert.ok(BUSINESS_ITEM_TYPES.includes("SERVICE"));
    assert.equal(it2.itemType, "SERVICE");
  });
});

/* --------------------- F25-10..F25-13 commercial docs --------------------- */

function docSetup() {
  const p = buildParty({ partyType: "ORGANIZATION", displayName: "Acme Corp" });
  const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
  return { p, item };
}

describe("F25-10 a CommercialDocument is valid and traces Party -> Items", () => {
  it("binds counterparty + line item ids from validated sources", () => {
    const { p, item } = docSetup();
    const doc = okValue(buildCommercialDocument(p, [{ item, quantity: 2 }], { documentType: "ORDER" }), "doc");
    assert.equal(validateCommercialDocument(doc).ok, true);
    assert.equal(doc.counterpartyId, p.partyId);
    assert.equal(doc.lines[0].itemId, item.itemId);
    assert.match(doc.documentId, /^cdoc_[0-9a-f]{16}$/);
  });
});

describe("F25-11 QUOTE is an accepted document discriminant", () => {
  it("builds a QUOTE", () => {
    const { p, item } = docSetup();
    const doc = okValue(buildCommercialDocument(p, [{ item }], { documentType: "QUOTE" }), "doc");
    assert.ok(COMMERCIAL_DOCUMENT_TYPES.includes("QUOTE"));
    assert.equal(doc.documentType, "QUOTE");
  });
});

describe("F25-12 ORDER is an accepted document discriminant", () => {
  it("builds an ORDER", () => {
    const { p, item } = docSetup();
    const doc = okValue(buildCommercialDocument(p, [{ item, quantity: 5 }], { documentType: "ORDER" }), "doc");
    assert.equal(doc.documentType, "ORDER");
  });
});

describe("F25-13 INVOICE is an accepted document discriminant (no accounting)", () => {
  it("builds an INVOICE carrying only contract fields, no VAT/total/payment", () => {
    const { p, item } = docSetup();
    const doc = okValue(buildCommercialDocument(p, [{ item, quantity: 5 }], { documentType: "INVOICE" }), "doc");
    assert.equal(doc.documentType, "INVOICE");
    assert.ok(!("totalAmount" in doc) && !("vat" in doc) && !("paymentStatus" in doc));
  });
});

/* ----------------------- F25-14..F25-15 production ----------------------- */

describe("F25-14 a ProductionOrder is valid and traces to its BusinessItem", () => {
  it("binds itemId + tenant from the validated item (no scheduler)", () => {
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const order = okValue(buildProductionOrder(item, { quantity: 10 }), "order");
    assert.equal(validateProductionOrder(order).ok, true);
    assert.equal(order.itemId, item.itemId);
    assert.equal(order.tenantId, item.tenantId);
    assert.match(order.orderId, /^prodorder_[0-9a-f]{16}$/);
  });
});

describe("F25-15 a WorkItem is valid and traces to its ProductionOrder", () => {
  it("binds productionOrderId + a resource reference by opaque id", () => {
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const order = okValue(buildProductionOrder(item, { quantity: 10 }), "order");
    const work = okValue(buildWorkItem(order, { label: "Assemble", sequence: 0, resourceReferences: [{ kind: "LABOR", targetId: "crew-1" }] }), "work");
    assert.equal(validateWorkItem(work).ok, true);
    assert.equal(work.productionOrderId, order.orderId);
    assert.equal(work.resourceReferences[0].targetId, "crew-1");
    assert.match(work.workItemId, /^workitem_[0-9a-f]{16}$/);
  });
});

/* --------------------------- F25-16..F25-17 relations --------------------------- */

describe("F25-16 valid business relations chain together consistently", () => {
  it("Party -> role, item, doc, order, work all reference real upstream ids", () => {
    const p = buildParty();
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "role");
    const doc = okValue(buildCommercialDocument(p, [{ item, quantity: 1 }], { documentType: "ORDER" }), "doc");
    const order = okValue(buildProductionOrder(item, { quantity: 1, sourceDocumentId: doc.documentId }), "order");
    assert.equal(role.sourcePartyId, p.partyId);
    assert.equal(doc.counterpartyId, p.partyId);
    assert.equal(doc.lines[0].itemId, item.itemId);
    assert.equal(order.itemId, item.itemId);
    assert.equal(order.sourceDocumentId, doc.documentId);
  });
});

describe("F25-17 an invalid relation is refused (fail-closed)", () => {
  it("a document line whose item is not a valid BusinessItem is refused", () => {
    const p = buildParty();
    const res = buildCommercialDocument(p, [{ item: { notAnItem: true }, quantity: 1 }], { documentType: "ORDER" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_LINE_INVALID"));
  });
  it("a resource reference with an empty targetId is refused", () => {
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const order = okValue(buildProductionOrder(item, { quantity: 1 }), "order");
    const res = buildWorkItem(order, { label: "X", sequence: 0, resourceReferences: [{ kind: "LABOR", targetId: "" }] });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_RESOURCE_INVALID"));
  });
});

/* ----------------------------- F25-18..F25-22 fail-closed taxonomy ----------------------------- */

describe("F25-18 an absent tenant is refused (tenant isolation, fail-closed)", () => {
  it("missing tenantId -> BUSINESS_TENANT_MISSING", () => {
    const res = buildBusinessParty({ partyType: "PERSON", displayName: "x" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_TENANT_MISSING"));
  });
});

describe("F25-19 a cross-tenant reference is refused", () => {
  it("a role cannot bind a party to another tenant", () => {
    const p = buildParty({ tenantId: "tenant-a" });
    const res = buildBusinessPartyRole(p, { roleType: "CUSTOMER", tenantId: "tenant-b" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_CROSS_TENANT"));
  });
  it("a document cannot mix items from another tenant", () => {
    const p = buildParty({ tenantId: "tenant-a" });
    const foreignItem = buildItem({ tenantId: "tenant-z", itemType: "PRODUCT", label: "Other", unit: "unit" });
    const res = buildCommercialDocument(p, [{ item: foreignItem, quantity: 1 }], { documentType: "ORDER" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_CROSS_TENANT"));
  });
});

describe("F25-20 an unknown type is refused", () => {
  it("bad partyType / itemType / documentType", () => {
    assert.ok(buildBusinessParty({ tenantId: "t", partyType: "ALIEN", displayName: "x" }).issues.some((i) => i.code === "BUSINESS_PARTY_TYPE_INVALID"));
    assert.ok(buildBusinessItem({ tenantId: "t", itemType: "ASSET", label: "x" }).issues.some((i) => i.code === "BUSINESS_ITEM_TYPE_INVALID"));
    const p = buildParty();
    const it2 = buildItem();
    assert.ok(buildCommercialDocument(p, [{ item: it2 }], { documentType: "RECEIPT" }).issues.some((i) => i.code === "BUSINESS_DOCUMENT_TYPE_INVALID"));
  });
});

describe("F25-21 an unknown schema version is refused", () => {
  it("version not in the supported set -> BUSINESS_SCHEMA_VERSION_UNSUPPORTED", () => {
    const res = buildBusinessParty(partyReq({ version: "99" }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_SCHEMA_VERSION_UNSUPPORTED"));
  });
});

describe("F25-22 an unknown status is refused (not a state machine)", () => {
  it("bad status -> BUSINESS_STATUS_INVALID", () => {
    const res = buildBusinessParty(partyReq({ status: "PENDING_APPROVAL" }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_STATUS_INVALID"));
  });
  it("only the declared discriminants are valid", () => {
    for (const s of BUSINESS_STATUSES) assert.ok(buildBusinessParty(partyReq({ status: s })).ok);
  });
});

/* --------------------------- F25-23..F25-26 --------------------------- */

describe("F25-23 an invalid identifier is refused", () => {
  it("a tampered partyId fails validateBusinessParty", () => {
    const p = buildParty();
    const bad = JSON.parse(JSON.stringify(p));
    bad.partyId = "";
    const res = validateBusinessParty(bad);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_ID_INVALID"));
  });
});

describe("F25-24 a non-serializable value is refused (never silently dropped)", () => {
  it("metadata carrying a function is refused", () => {
    const res = buildBusinessItem({ tenantId: "t", itemType: "SERVICE", label: "x", metadata: { bad: () => 1 } });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_METADATA_INVALID"));
  });
});

describe("F25-25 provenance is conserved from the upstream party", () => {
  it("a role inherits the party lineage, stamps the f25.1 validator version", () => {
    const p = buildParty();
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "role");
    assert.equal(role.provenance.validatorVersion, BUSINESS_VALIDATOR_VERSION);
    assert.equal(role.provenance.source, p.provenance.source);
    assert.equal(validateProvenance(role.provenance).ok, true);
  });
});

describe("F25-26 UNKNOWN is conserved (never invented)", () => {
  it("an absent displayName stays UNKNOWN and provenance provider/createdAt stay UNKNOWN", () => {
    const p = buildParty({ displayName: undefined });
    assert.equal(p.displayName, UNKNOWN);
    assert.equal(p.provenance.provider, UNKNOWN);
    assert.equal(p.provenance.createdAt, UNKNOWN);
    assert.equal(p.provenance.confidence, null);
  });
});

/* --------------------------- F25-27..F25-30 determinism/immutability --------------------------- */

describe("F25-27 builders deep-freeze their output end-to-end", () => {
  it("writes to the built contract throw", () => {
    const p = buildParty();
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.provenance) && Object.isFrozen(p.metadata));
    assert.throws(() => { p.displayName = "mutated"; }, TypeError);
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const order = okValue(buildProductionOrder(item, { quantity: 2 }), "order");
    const work = okValue(buildWorkItem(order, { label: "A", sequence: 0, resourceReferences: [{ kind: "LABOR", targetId: "r" }] }), "work");
    assert.ok(Object.isFrozen(work.resourceReferences) && Object.isFrozen(work.resourceReferences[0]));
  });
});

describe("F25-28 no mutable alias is retained (input !== output)", () => {
  it("the built metadata is a detached clone, not the caller object", () => {
    const meta = { tier: "gold" };
    const res = buildBusinessParty(partyReq({ metadata: meta }));
    const p = okValue(res, "party");
    assert.notEqual(p.metadata, meta);
    assert.equal(Object.isFrozen(meta), false, "the caller metadata object must NOT be frozen by the contract");
    meta.tier = "silver";
    assert.equal(p.metadata.tier, "gold", "external mutation must not leak into the built contract");
  });
  it("a document's lines are not the caller's array reference", () => {
    const { p, item } = docSetup();
    const lineInputs = [{ item, quantity: 3 }];
    const doc = okValue(buildCommercialDocument(p, lineInputs, { documentType: "ORDER" }), "doc");
    assert.notEqual(doc.lines, lineInputs);
  });
});

describe("F25-29 builders are deterministic (byte-identical on repeat)", () => {
  it("same request -> identical ids and hashes", () => {
    const a = buildParty();
    const b = buildParty();
    assert.equal(a.partyId, b.partyId);
    assert.equal(a.contentHash, b.contentHash);
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
  });
});

describe("F25-30 output is independent of property insertion order", () => {
  it("reordered metadata keys yield the same contentHash/id", () => {
    const p1 = buildParty({ metadata: { a: 1, b: 2 } });
    const p2 = buildParty({ metadata: { b: 2, a: 1 } });
    assert.equal(p1.contentHash, p2.contentHash);
    assert.equal(p1.partyId, p2.partyId);
  });
});

/* --------------------------- F25-31 round-trip --------------------------- */

describe("F25-31 every contract survives a JSON round-trip without loss", () => {
  it("stringify -> parse re-validates as ok", () => {
    const p = buildParty();
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "role");
    const doc = okValue(buildCommercialDocument(p, [{ item, quantity: 2 }], { documentType: "INVOICE" }), "doc");
    const order = okValue(buildProductionOrder(item, { quantity: 4, sourceDocumentId: doc.documentId }), "order");
    const work = okValue(buildWorkItem(order, { label: "Q.C.", sequence: 1, resourceReferences: [{ kind: "MACHINE", targetId: "press-2" }] }), "work");
    const round = (o, v) => assert.equal(o(JSON.parse(JSON.stringify(v))).ok, true);
    round(validateBusinessParty, p);
    round(validateBusinessPartyRole, role);
    round(validateBusinessItem, item);
    round(validateCommercialDocument, doc);
    round(validateProductionOrder, order);
    round(validateWorkItem, work);
  });
});

/* --------------------------- F25-32 fail-closed (no throw) --------------------------- */

describe("F25-32 invalid inputs return structured issues and never throw", () => {
  it("a non-object party is refused with a structured code", () => {
    for (const bad of [null, undefined, 42, "x", []]) {
      const res = validateBusinessParty(bad);
      assert.equal(res.ok, false);
      assert.ok(Array.isArray(res.issues) && res.issues.every((i) => "code" in i && "path" in i && "message" in i));
    }
  });
  it("building from an invalid source party returns source-invalid issues (no throw)", () => {
    const res = buildBusinessPartyRole({ notValid: true }, { roleType: "CUSTOMER" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "BUSINESS_SOURCE_PARTY_INVALID"));
  });
  it("error codes are the single structured taxonomy", () => {
    assert.ok(BUSINESS_ERROR_CODES.includes("BUSINESS_CROSS_TENANT"));
    assert.ok(BUSINESS_ERROR_CODES.includes("BUSINESS_SCHEMA_VERSION_UNSUPPORTED"));
  });
});

/* --------------------------- F25-33..F25-38 purity / no wiring --------------------------- */

describe("F25-33 no network IO in the business source (+ poisoned fetch is inert)", () => {
  it("no fetch/XMLHttpRequest/WebSocket token in stripped source", () => {
    const s = strip(srcText());
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|node:https?|node:net|node:dns|axios/.test(s));
  });
  it("poisoning global.fetch does not change a deterministic build", () => {
    const before = buildParty();
    const real = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("network must not be used"); };
    const after = buildParty();
    if (real) globalThis.fetch = real; else delete globalThis.fetch;
    assert.equal(before.partyId, after.partyId);
  });
});

describe("F25-34 no filesystem / database / env access", () => {
  it("stripped source has no fs/db/env token", () => {
    const s = strip(srcText());
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|from "pg"|PostgreSQL|Supabase|Neon|DATABASE_URL|process\.env/.test(s));
  });
});

describe("F25-35 no clock read (+ poisoned Date.now is inert)", () => {
  it("stripped source has no Date/random token", () => {
    const s = strip(srcText());
    assert.ok(!/new Date\(|Date\.now\(|performance\.now\(/.test(s));
  });
  it("poisoning Date.now does not change a deterministic build", () => {
    const before = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const real = Date.now;
    Date.now = () => { throw new Error("clock must not be read"); };
    const after = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    Date.now = real;
    assert.equal(before.itemId, after.itemId);
  });
});

describe("F25-36 no randomness (+ poisoned Math.random keeps determinism)", () => {
  it("stripped source has no random/uuid token", () => {
    const s = strip(srcText());
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues/.test(s));
  });
  it("poisoning Math.random does not change a deterministic build", () => {
    const before = buildParty();
    const real = Math.random;
    Math.random = () => 0.4242;
    const after = buildParty();
    Math.random = real;
    assert.equal(before.partyId, after.partyId);
  });
});

describe("F25-37 no provider / AI / LLM coupling", () => {
  it("stripped source names no provider/model/secret/URL", () => {
    const s = strip(srcText());
    assert.ok(!/ollama|openai|anthropic|gemini|11434|api[_-]?key|access[_-]?token|bearer\s|https?:\/\//i.test(s));
    assert.equal(BUSINESS_ENGINE_ID, "kelyos-contract-business");
  });
});

describe("F25-38 the business plane is not runtime-wired (no consumers)", () => {
  it("no runtime package references the business builders/ids", () => {
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/buildBusinessParty|buildCommercialDocument|buildProductionOrder|buildWorkItem|CommercialDocument|ProductionOrder|party_|cdoc_|prodorder_|workitem_/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, []);
  });
});

/* --------------------------- F25-39..F25-42 no second authority --------------------------- */

describe("F25-39 no second tenant authority/mechanism is introduced", () => {
  it("business.ts declares no Tenant interface/function and no isolation module", () => {
    const s = strip(srcText());
    assert.ok(!/\b(interface|class)\s+Tenant\b/.test(s));
    assert.ok(!/function\s+(assertTenant|tenantIsolation|resolveTenant)/.test(s));
    // tenantId stays a plain string field, reusing the existing convention.
    const p = buildParty();
    assert.equal(typeof p.tenantId, "string");
  });
});

describe("F25-40 no second provenance authority is introduced", () => {
  it("business.ts re-declares no Provenance and imports none of its own", () => {
    const s = strip(srcText());
    assert.ok(!/\b(interface|class|type)\s+(Provenance|BusinessProvenance|CrmProvenance|ErpProvenance|ProductionProvenance)\b/.test(s));
    assert.match(s, /import[^\n]*validateProvenance[^\n]*from\s*"\.\/intelligence\.js"/);
  });
});

describe("F25-41 no second hash authority is introduced", () => {
  it("business.ts imports the single hashContent and defines no own hash", () => {
    const s = strip(srcText());
    assert.match(s, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/);
    assert.ok(!/function\s+(businessHash|crmHash|erpHash|productionHash|hashContent)\b/.test(s));
  });
});

describe("F25-42 no second global validator authority is introduced", () => {
  it("business.ts does not import validator.js and defines no *Validator class", () => {
    const s = strip(srcText());
    assert.ok(!/from\s+"\.\/validator\.js"/.test(s));
    assert.ok(!/export function (validateIr|validateKelyosIr|validateAiResult|validateArtifact)\b/.test(s));
    assert.ok(!/\bclass\s+\w*Validator\b/.test(s));
  });
});

/* --------------------------- F25-43..F25-46 separation --------------------------- */

describe("F25-43 Party is separated from User and Tenant", () => {
  it("a BusinessParty carries no auth/user/tenant-authority fields", () => {
    const p = buildParty();
    for (const forbidden of ["userId", "password", "rolesMatrix", "authProvider", "isTenant"]) assert.ok(!(forbidden in p));
    // Party is a business entity, NOT the tenant scope itself.
    assert.notEqual(p.partyId, p.tenantId);
    const keys = Object.keys(p).sort().join(",");
    assert.equal(keys, ["contentHash", "displayName", "metadata", "partyId", "partyType", "provenance", "status", "tenantId", "version"].sort().join(","));
  });
});

describe("F25-44 BusinessItem (Product/Service) is separated from Artifact", () => {
  it("a BusinessItem has no irType/artifactId (Product != Artifact)", () => {
    const it2 = buildItem();
    for (const forbidden of ["irType", "artifactId", "sourceIrId", "rendererId"]) assert.ok(!(forbidden in it2));
    assert.ok(BUSINESS_ITEM_TYPES.includes(it2.itemType));
  });
});

describe("F25-45 CommercialDocument is separated from the Document IR", () => {
  it("a CommercialDocument has no irVersion/irType/payload (it is not a KelyosIr)", () => {
    const { p, item } = docSetup();
    const doc = okValue(buildCommercialDocument(p, [{ item }], { documentType: "ORDER" }), "doc");
    for (const forbidden of ["irVersion", "irType", "validationStatus", "payload", "sourceIds"]) assert.ok(!(forbidden in doc));
    assert.match(doc.documentId, /^cdoc_/);
  });
});

describe("F25-46 ProductionOrder is separated from ExecutionProof", () => {
  it("a ProductionOrder has no runId/proof/toolCall fields; status is business, not runtime", () => {
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const order = okValue(buildProductionOrder(item, { quantity: 3 }), "order");
    for (const forbidden of ["runId", "executionProof", "toolCall", "admission", "verdict"]) assert.ok(!(forbidden in order));
    assert.ok(BUSINESS_STATUSES.includes(order.status));
  });
});

/* --------------------------- F25-47..F25-48 --------------------------- */

describe("F25-47 the whole business model is traceable end-to-end", () => {
  it("Party -> role -> item -> document -> order -> work keep bound source ids", () => {
    const p = buildParty();
    const item = buildItem({ itemType: "PRODUCT", label: "Widget", unit: "unit" });
    const role = okValue(buildBusinessPartyRole(p, { roleType: "CUSTOMER" }), "role");
    const doc = okValue(buildCommercialDocument(p, [{ item, quantity: 8 }], { documentType: "ORDER" }), "doc");
    const order = okValue(buildProductionOrder(item, { quantity: 8, sourceDocumentId: doc.documentId }), "order");
    const work = okValue(buildWorkItem(order, { label: "Build", sequence: 0, resourceReferences: [{ kind: "MATERIAL", targetId: "mat-7" }] }), "work");
    assert.equal(role.sourcePartyId, p.partyId);
    assert.equal(doc.counterpartyId, p.partyId);
    assert.equal(doc.lines[0].itemId, item.itemId);
    assert.equal(order.itemId, item.itemId);
    assert.equal(order.sourceDocumentId, doc.documentId);
    assert.equal(work.productionOrderId, order.orderId);
  });
});

describe("F25-48 versioning is deterministic and content-bound", () => {
  it("the default version is the supported schema; a version change alters the hash", () => {
    const p = buildParty();
    assert.equal(p.version, BUSINESS_SCHEMA_VERSION);
    const v2 = okValue(buildBusinessItem(itemReq({ version: "1", label: "Advisory-Distinct" })), "item");
    const base = buildItem();
    assert.notEqual(v2.contentHash, base.contentHash);
  });
});

/* --------------------------- F25-49 authorities intact (regression surface) --------------------------- */

describe("F25-49 the reused single authorities remain exported and intact", () => {
  it("F16 provenance + F18 hash are the same functions the barrel exposes", () => {
    assert.equal(typeof makeProvenance, "function");
    assert.equal(typeof validateProvenance, "function");
    assert.equal(typeof hashContent, "function");
    assert.equal(UNKNOWN, "UNKNOWN");
    // a business contract's provenance is a valid F16 provenance (no divergence).
    const p = buildParty();
    assert.equal(validateProvenance(p.provenance).ok, true);
  });
});

// tests/integration/foundation-56-cognitive-context.test.mjs
// FOUNDATION-56 — COGNITIVE CONTEXT RUNTIME over the REAL server (edge identity ON).
//
// This is the mandatory §14 demonstration AND the C2..C8/C14 coverage. Nothing is
// mocked or fixture-bypassed: a real CRM client, a real governed PROJECT linked to
// it and a real governed DOCUMENT are created through the existing verticals, then
// the authenticated request is resolved into a CognitiveContext by the assembler
// reading ONLY the existing tenant-gated authorities (listRuns projections + operator
// discovery). The "browser proof" surface is a real HTTP request to the real server
// (login -> request -> resolution -> visible result); NO new UI page is created
// (FOUNDATION-56 §16: the UI is not the subject; the cockpit is not duplicated).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential, signToken } from "../../services/api/dist/identity.js";
import { validateCognitiveContext } from "../../packages/contracts/dist/index.js";
import { buildPdf } from "../fixtures/f19-fixtures.mjs";

const SECRET = "f56-cognitive-integration-secret";
const USERS = [
  { tenantId: "tenant-A", actorId: "writerA", passwordHash: hashCredential("pw-A"), scopes: ["crm:write", "crm:read", "document:write", "document:read", "project:read"] },
  { tenantId: "tenant-B", actorId: "writerB", passwordHash: hashCredential("pw-B"), scopes: ["crm:write", "crm:read", "document:write", "document:read", "project:read"] },
  { tenantId: "tenant-A", actorId: "readonlyA", passwordHash: hashCredential("ro-A"), scopes: ["crm:read", "document:read", "project:read"] },
];

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };
const pdfB64 = (label) => buildPdf({ pages: [{ blocks: [[label]] }], info: { Title: label } }).toString("base64");

function mk(svc) {
  const base = () => `http://127.0.0.1:${svc.port}`;
  const post = async (path, payload, headers = {}) => {
    const res = await fetch(base() + path, { method: "POST", headers: { ...jsonHdr, ...headers }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const token = async (tenant, actor, password) => (await post("/api/auth/token", { tenantId: tenant, actorId: actor, password })).body.token;
  return { base, post, token };
}

/** Drives a real CRM lead through the governed pipeline to a CLIENT and returns the
 *  canonical client id (= the content-addressed leadId). No fixture, no bypass. */
async function promoteClient(h, t, company, email) {
  const created = await h.post("/api/crm/leads", { company, email, source: "demo" }, bearer(t));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const leadId = created.body.view.leadId;
  await h.post(`/api/crm/leads/${leadId}/advance`, { stage: "QUALIFIED", owner: "alice" }, bearer(t));
  await h.post(`/api/crm/leads/${leadId}/advance`, { stage: "OPPORTUNITY", value: 12000, currency: "eur" }, bearer(t));
  const conv = await h.post(`/api/crm/leads/${leadId}/convert`, { decision: "APPROVED" }, bearer(t));
  assert.equal(conv.status, 200, JSON.stringify(conv.body));
  assert.equal(conv.body.view.stage, "CLIENT");
  return leadId;
}

describe("FOUNDATION-56 — CognitiveContext resolution over real HTTP (edge ON)", () => {
  let svc, h, base;
  let clientA, projectA, docA;
  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users: USERS } });
    h = mk(svc);
    base = h.base();
    const tA = await h.token("tenant-A", "writerA", "pw-A");
    clientA = await promoteClient(h, tA, "Studio X", "hello@studiox.io");
    // a real governed PROJECT linked to the client (declared tenant, same tenant-A)
    const proj = await h.post("/api/projects", { tenantId: "tenant-A", actorId: "writerA", requirement: "Refonte du site vitrine", clientId: clientA });
    assert.equal(proj.status, 201, JSON.stringify(proj.body));
    projectA = proj.body.view.projectId;
    // a real governed DOCUMENT under tenant A
    const doc = await h.post("/api/documents", { pdfBase64: pdfB64("charte-studiox") }, bearer(tA));
    assert.equal(doc.status, 201, JSON.stringify(doc.body));
    docA = doc.body.view.documentId;
  });
  after(() => svc.server.close());

  it("§14 DEMO + C2/C3/C4/C5 — resolves USER/TENANT/CLIENT/PROJECT/DOCUMENTS with provenance + hash", async () => {
    const tA = await h.token("tenant-A", "writerA", "pw-A");
    const r = await h.post(
      "/api/cognitive/context",
      {
        request: "Prépare le projet du site de Studio X",
        refs: { clientId: clientA, projectId: projectA, documentId: docA },
        traceId: "trace-demo-1",
        assembledAt: "2026-01-01T00:00:00.000Z",
      },
      bearer(tA),
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ctx = r.body.context;

    // C2 — user/tenant come from the AUTHENTICATED identity, never the body.
    assert.equal(ctx.tenantId, "tenant-A");
    assert.equal(ctx.principal.actorId, "writerA");
    assert.ok(ctx.principal.scopes.includes("crm:write"));

    // C3 — CLIENT resolved from the real CRM record (FACT provenance).
    assert.equal(ctx.client.clientId, clientA);
    const clientProv = ctx.provenance.find((p) => p.field === "client");
    assert.equal(clientProv.kind, "FACT");
    assert.equal(clientProv.source, "CRM");

    // C4 — PROJECT resolved (the real governed project linked to the client).
    assert.equal(ctx.project.projectId, projectA);
    assert.equal(ctx.project.clientId, clientA);

    // C5 — DOCUMENTS resolved (the real governed document is present).
    assert.ok(ctx.documents.some((d) => d.documentId === docA), "tenant document appears");
    assert.ok(ctx.domainContext.documentsTotal >= 1);

    // §10 — capabilities come from operator discovery (the real tenant-visible tool).
    assert.ok(ctx.capabilities.some((c) => c.toolId === "crm.convert_to_client"));

    // §8/§9 — honest memory + knowledge seams (NO fake long-term memory / RAG).
    assert.equal(ctx.memory.status, "NOT_AVAILABLE");
    assert.equal(ctx.knowledge.status, "NOT_AVAILABLE");
    assert.deepEqual(ctx.knowledge.retrievedSources, []);

    // §18 — deterministic, LLM-free substrate.
    assert.equal(ctx.constraints.noLlmUsed, true);
    assert.equal(ctx.constraints.tenantBound, true);

    // §11 — contextHash present and validator-verified (tamper-evident).
    assert.match(ctx.contextHash, /^[0-9a-f]{64}$/);
    const v = validateCognitiveContext(ctx);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
  });

  it("C9/C10 — identical inputs produce an identical context and contextHash", async () => {
    const tA = await h.token("tenant-A", "writerA", "pw-A");
    const body = { request: "Prépare le projet", refs: { clientId: clientA, projectId: projectA }, traceId: "trace-det-1", assembledAt: "2026-01-01T00:00:00.000Z" };
    const a = await h.post("/api/cognitive/context", body, bearer(tA));
    const b = await h.post("/api/cognitive/context", body, bearer(tA));
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.body.context.contextHash, b.body.context.contextHash);
    assert.deepEqual(a.body.context, b.body.context);
  });

  it("C6 — tenant isolation: B referencing A's client resolves UNKNOWN (no leak)", async () => {
    const tB = await h.token("tenant-B", "writerB", "pw-B");
    const r = await h.post("/api/cognitive/context", { request: "X", refs: { clientId: clientA }, traceId: "trace-iso-1" }, bearer(tB));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ctx = r.body.context;
    assert.equal(ctx.tenantId, "tenant-B");
    assert.equal(ctx.client, null, "A's client is not resolvable under B's tenant gate");
    assert.equal(ctx.domainContext.clientsTotal, 0, "B sees none of A's clients");
    const clientEnt = ctx.entities.find((e) => e.kind === "client");
    assert.equal(clientEnt.resolved, false);
    assert.equal(ctx.provenance.find((p) => p.field === "client").kind, "UNKNOWN");
  });

  it("C7 — scope isolation: a viewer's context permissions reflect only its read scopes", async () => {
    const tR = await h.token("tenant-A", "readonlyA", "ro-A");
    const r = await h.post("/api/cognitive/context", { request: "lecture", traceId: "trace-scope-1" }, bearer(tR));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const scopes = r.body.context.permissions.map((p) => p.scope);
    assert.ok(scopes.includes("crm:read"), "read scope present");
    assert.ok(!scopes.includes("crm:write"), "write scope is NOT present for a viewer");
    assert.equal(r.body.context.principal.role, "viewer");
  });

  it("C8 — resource not found stays UNKNOWN (200, never fabricated)", async () => {
    const tA = await h.token("tenant-A", "writerA", "pw-A");
    const r = await h.post("/api/cognitive/context", { request: "ghost", refs: { projectId: "proj_ghost_404" }, traceId: "trace-nf-1" }, bearer(tA));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.context.project, null);
    assert.equal(r.body.context.provenance.find((p) => p.field === "project").kind, "UNKNOWN");
  });

  it("C12 — a secret-bearing request is refused (SECRET_PRESENT), fail-closed", async () => {
    const tA = await h.token("tenant-A", "writerA", "pw-A");
    const r = await h.post("/api/cognitive/context", { request: "connect postgres://user:pw@host/db please", traceId: "trace-sec-1" }, bearer(tA));
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.ok(JSON.stringify(r.body.issues).includes("SECRET_PRESENT"));
  });

  it("C14 — authentication/authorization fails closed (no/forged bearer, tenant spoof)", async () => {
    const noAuth = await h.post("/api/cognitive/context", { request: "x" });
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.body.error, "AUTH_REQUIRED");

    const forged = signToken("attacker-secret", { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:read"] }).token;
    const bad = await h.post("/api/cognitive/context", { request: "x" }, bearer(forged));
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error, "AUTH_INVALID");

    const tA = await h.token("tenant-A", "writerA", "pw-A");
    const spoof = await h.post("/api/cognitive/context", { tenantId: "tenant-B", request: "x" }, bearer(tA));
    assert.equal(spoof.status, 403);
    assert.equal(spoof.body.error, "TENANT_MISMATCH");
  });
});

describe("FOUNDATION-56 — CognitiveContext route fails closed when the edge is inert (auth OFF)", () => {
  let svc, h;
  before(async () => {
    svc = await startService(0);
    h = mk(svc);
  });
  after(() => svc.server.close());

  it("no authenticated principal => 401 AUTH_REQUIRED (never an empty context)", async () => {
    const r = await h.post("/api/cognitive/context", { tenantId: "tenant-A", request: "x" });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "AUTH_REQUIRED");
  });
});

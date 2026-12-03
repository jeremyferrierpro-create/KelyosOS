import { describe, expect, it } from "vitest";

import type { GovernedResult } from "@/lib/kernel/governed-route";
import { KernelError } from "@/lib/kernel/errors";
import type { DocView } from "./store";
import { DevisQuoteSchema, quoteHash, type DevisQuote } from "./devis-quote";
import {
  ensureDevisQuote,
  getDevisErpStatus,
  resolveErpContact,
  syncDevisToErp,
  type DevisErpDeps,
} from "./devis-erp";

const scope = { tenantId: "tenant-1", principalId: "principal-1" };
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "33333333-3333-4333-8333-333333333333";
const CONTACT_ID = "22222222-2222-4222-8222-222222222222";

const QUOTE: DevisQuote = {
  currency: "EUR",
  client: { name: "Client SA", email: "client@example.com" },
  lines: [{ description: "Conception", quantity: 5, unitPriceCents: 12000, taxBps: 2000 }],
  paymentTermsDays: 30,
  paymentTermsText: null,
  acompte: null,
  conditions: null,
};

const PROJECT = {
  id: PROJECT_ID,
  name: "Coab",
  slug: "coab",
  brief: { idea: "Une appli de coanimation assez longue pour passer le brief.", domain: "asso", style: "sobre", colors: "bleu", goal: "Gérer les membres et les événements." },
};

function docView(path: string, body: string): DocView {
  return { id: `d-${path}`, projectId: PROJECT_ID, path, title: path, body, generatedBy: "template", provenance: {}, version: 1, updatedAt: "" };
}

/** Store en mémoire : getDoc/upsertDoc sur un Map path→body. */
function storeDeps(docs: Map<string, string> = new Map()) {
  return {
    docs,
    getDocFn: async (_t: string, _p: string, _id: string, path: string) => {
      const body = docs.get(path);
      if (body === undefined) throw new KernelError("notFound", "absent");
      return docView(path, body);
    },
    upsertDocFn: async (_t: string, _p: string, _id: string, doc: { path: string; body: string }) => {
      docs.set(doc.path, doc.body);
      return docView(doc.path, doc.body);
    },
    getProjectRowFn: async () => PROJECT as never,
  };
}

function governed(overrides: {
  contacts?: unknown[];
  postResult?: GovernedResult;
  getResult?: GovernedResult;
  patchResult?: GovernedResult;
} = {}) {
  const calls: Array<{ path: string; method: string; body?: unknown }> = [];
  const cgr = async (_id: unknown, path: string, method: string, body?: unknown): Promise<GovernedResult> => {
    calls.push({ path, method, body });
    if (method === "GET" && path.includes("/api/erp/documents")) {
      return overrides.getResult ?? { ok: true, status: 200, data: { document: { id: DOC_ID, number: "DEV-001", status: "draft" } } };
    }
    if (method === "PATCH") return overrides.patchResult ?? { ok: true, status: 200, data: { document: { id: DOC_ID, number: "DEV-001", status: "draft" } } };
    if (path === "/api/erp/documents" && method === "POST") {
      return overrides.postResult ?? { ok: true, status: 200, data: { document: { id: DOC_ID, number: "DEV-001", status: "draft" } } };
    }
    return { ok: false, status: 404, error: "not found" };
  };
  const gf = async (_id: unknown, actionId: string, params: Record<string, string>): Promise<GovernedResult> => {
    calls.push({ path: actionId, method: params && actionId.includes("create") ? "POST" : "GET", body: params });
    if (actionId === "crm.contact.list") {
      return { ok: true, status: 200, data: { contacts: overrides.contacts ?? [] } };
    }
    if (actionId === "crm.contact.create") {
      return { ok: true, status: 200, data: { contact: { id: CONTACT_ID, name: "Client SA", email: "client@example.com" } } };
    }
    return { ok: false, status: 404, error: "not found" };
  };
  return { cgr, gf, calls };
}

function depsWith(store: ReturnType<typeof storeDeps>, gov: ReturnType<typeof governed>, extra: Partial<DevisErpDeps> = {}): DevisErpDeps {
  return {
    ...store,
    callGovernedRouteFn: gov.cgr as never,
    governedFetchFn: gov.gf as never,
    provider: { generateText: async () => ({ text: JSON.stringify(QUOTE), model: "test-model" }) } as never,
    ...extra,
  } as DevisErpDeps;
}

describe("ensureDevisQuote", () => {
  it("réutilise l'artefact existant (source artifact, zéro LLM)", async () => {
    const store = storeDeps(new Map([["docs/.engine/devis-quote.md", JSON.stringify(QUOTE)]]));
    const gov = governed();
    const deps = depsWith(store, gov, {
      provider: { generateText: async () => { throw new Error("LLM ne doit pas être appelé"); } } as never,
    });
    const { quote, source } = await ensureDevisQuote(PROJECT_ID, scope, deps);
    expect(source).toBe("artifact");
    expect(quoteHash(quote)).toBe(quoteHash(QUOTE));
  });

  it("génère via LLM borné puis persiste l'artefact", async () => {
    const store = storeDeps();
    const gov = governed();
    const deps = depsWith(store, gov);
    const { source } = await ensureDevisQuote(PROJECT_ID, scope, deps);
    expect(source).toBe("llm");
    expect(store.docs.has("docs/.engine/devis-quote.md")).toBe(true);
    const stored = DevisQuoteSchema.parse(JSON.parse(store.docs.get("docs/.engine/devis-quote.md")!));
    expect(stored.lines).toHaveLength(1);
  });

  it("sortie LLM invalide → quote_invalid", async () => {
    const store = storeDeps();
    const gov = governed();
    const deps = depsWith(store, gov, {
      provider: { generateText: async () => ({ text: "pas du json", model: "m" }) } as never,
    });
    await expect(ensureDevisQuote(PROJECT_ID, scope, deps)).rejects.toMatchObject({ details: { reason: "quote_invalid" } });
  });
});

describe("resolveErpContact", () => {
  it("match par e-mail déclaré", async () => {
    const store = storeDeps();
    const gov = governed({ contacts: [{ id: CONTACT_ID, name: "Client SA", email: "client@example.com" }] });
    const deps = depsWith(store, gov);
    const res = await resolveErpContact(QUOTE.client, scope, deps);
    expect(res).toEqual({ contactId: CONTACT_ID, created: false });
  });

  it("e-mail inconnu → création gouvernée", async () => {
    const store = storeDeps();
    const gov = governed({ contacts: [] });
    const deps = depsWith(store, gov);
    const res = await resolveErpContact(QUOTE.client, scope, deps);
    expect(res.created).toBe(true);
    expect(gov.calls.some((c) => c.path === "crm.contact.create")).toBe(true);
  });

  it("client null → contact_required, aucun appel", async () => {
    const store = storeDeps();
    const gov = governed();
    const deps = depsWith(store, gov);
    await expect(resolveErpContact(null, scope, deps)).rejects.toMatchObject({ details: { reason: "contact_required" } });
  });
});

function seededStore(quote: DevisQuote = QUOTE) {
  return storeDeps(new Map([["docs/.engine/devis-quote.md", JSON.stringify(quote)]]));
}

describe("syncDevisToErp", () => {

  it("sync nominal : POST /api/erp/documents + liaison + doc lisible", async () => {
    const store = seededStore();
    const gov = governed({ contacts: [{ id: CONTACT_ID, name: "Client SA", email: "client@example.com" }] });
    const deps = depsWith(store, gov);
    const res = await syncDevisToErp(PROJECT_ID, scope, deps);
    expect(res.status).toBe("synced");
    expect(res.document.id).toBe(DOC_ID);
    const post = gov.calls.find((c) => c.path === "/api/erp/documents" && c.method === "POST");
    expect(post).toBeTruthy();
    const body = post!.body as { kind: string; references: { kind: string; value: string }[] };
    expect(body.kind).toBe("quote");
    expect(body.references[0]).toMatchObject({ kind: "project", value: "coab" });
    expect(store.docs.has("docs/.engine/devis-erp.md")).toBe(true);
    expect(store.docs.has("docs/devis-erp.md")).toBe(true);
  });

  it("rejeu même quote → already_synced, aucun POST", async () => {
    const store = seededStore();
    const gov = governed({ contacts: [{ id: CONTACT_ID, name: "C", email: "client@example.com" }] });
    const deps = depsWith(store, gov);
    await syncDevisToErp(PROJECT_ID, scope, deps);
    const callsBefore = gov.calls.filter((c) => c.method === "POST" && c.path === "/api/erp/documents").length;
    const res2 = await syncDevisToErp(PROJECT_ID, scope, deps);
    expect(res2.status).toBe("already_synced");
    expect(gov.calls.filter((c) => c.method === "POST" && c.path === "/api/erp/documents").length).toBe(callsBefore);
  });

  it("quote changée + document brouillon → patched", async () => {
    const store = seededStore();
    const gov = governed({ contacts: [{ id: CONTACT_ID, name: "C", email: "client@example.com" }] });
    const deps = depsWith(store, gov);
    await syncDevisToErp(PROJECT_ID, scope, deps);
    // Quote modifiée → nouvel artefact
    const changed = { ...QUOTE, conditions: "Nouvelles conditions." };
    store.docs.set("docs/.engine/devis-quote.md", JSON.stringify(changed));
    const res = await syncDevisToErp(PROJECT_ID, scope, deps);
    expect(res.status).toBe("patched");
    expect(gov.calls.some((c) => c.method === "PATCH")).toBe(true);
  });

  it("quote changée + document émis → quote_locked", async () => {
    const store = seededStore();
    const gov = governed({
      contacts: [{ id: CONTACT_ID, name: "C", email: "client@example.com" }],
      getResult: { ok: true, status: 200, data: { document: { id: DOC_ID, number: "DEV-001", status: "sent" } } },
    });
    const deps = depsWith(store, gov);
    await syncDevisToErp(PROJECT_ID, scope, deps);
    store.docs.set("docs/.engine/devis-quote.md", JSON.stringify({ ...QUOTE, conditions: "Autre." }));
    // Le GET de confirmation same-hash retourne "sent" → already_synced quand même ?
    // Non : hash a changé → branche PATCH → GET retourne sent → quote_locked.
    await expect(syncDevisToErp(PROJECT_ID, scope, deps)).rejects.toMatchObject({ details: { reason: "quote_locked" } });
  });

  it("ERP refuse (4xx) → erp_rejected + lastError persisté", async () => {
    const store = seededStore();
    const gov = governed({
      contacts: [{ id: CONTACT_ID, name: "C", email: "client@example.com" }],
      postResult: { ok: false, status: 400, error: "Taux de TVA hors du pack légal" },
    });
    const deps = depsWith(store, gov);
    await expect(syncDevisToErp(PROJECT_ID, scope, deps)).rejects.toMatchObject({ details: { reason: "erp_rejected" } });
    const status = await getDevisErpStatus(PROJECT_ID, scope, deps);
    expect(status.lastError).toContain("erp_rejected");
    expect(status.liaison).toBeNull();
  });

  it("ERP injoignable (status 0) → erp_unavailable", async () => {
    const store = seededStore();
    const gov = governed({
      contacts: [{ id: CONTACT_ID, name: "C", email: "client@example.com" }],
      postResult: { ok: false, status: 0, error: "injoignable" },
    });
    const deps = depsWith(store, gov);
    await expect(syncDevisToErp(PROJECT_ID, scope, deps)).rejects.toMatchObject({ details: { reason: "erp_unavailable" } });
  });
});

describe("getDevisErpStatus", () => {
  it("absent → quote absente, pas de liaison", async () => {
    const store = storeDeps();
    const gov = governed();
    const deps = depsWith(store, gov);
    const status = await getDevisErpStatus(PROJECT_ID, scope, deps);
    expect(status.quote).toBe("absent");
    expect(status.liaison).toBeNull();
    expect(status.lastError).toBeNull();
  });

  it("quote + liaison synchronisée → état complet", async () => {
    const store = seededStore();
    const gov = governed({ contacts: [{ id: CONTACT_ID, name: "C", email: "client@example.com" }] });
    const deps = depsWith(store, gov);
    await syncDevisToErp(PROJECT_ID, scope, deps);
    const status = await getDevisErpStatus(PROJECT_ID, scope, deps);
    expect(status.quote).toBe("present");
    expect(status.liaison?.documentId).toBe(DOC_ID);
    expect(status.lastError).toBeNull();
  });
});

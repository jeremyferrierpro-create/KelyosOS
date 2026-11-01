/**
 * Feature 025 — T008 : tests du service (`service.ts`).
 *
 * Promesses figées : **0 `fetch`** quand `blocked` (contrat § 4.3) et sur tout refus de
 * politique ; `kind` → portée (A3 : `connector:read` est exigée pour un opérateur, jamais
 * implicite) ; id forgé refusé (contrat § 4.4) ; `url`/`host`/`method`/`headers`/`body`
 * fournis = refus observable (contrat § 4.5) ; l'état de liste est calculé serveur, avec
 * des NOMS de clés — jamais des valeurs ; produit `reserved` : l'éprouver est refusé.
 */
import { describe, it, expect, vi } from "vitest";
import { listConnectors, runConnector } from "./service";
import { SCOPE } from "@/lib/kernel/types";

const OPERATOR_SCOPES = [SCOPE.connectorRead];

function readerWith(values: Record<string, string>) {
  return async (keyName: string) =>
    values[keyName] !== undefined
      ? ({ ok: true, value: values[keyName] } as const)
      : ({ ok: false, missing: keyName } as const);
}

const OK_FETCH = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));

describe("runConnector — refus de politique, avant le moindre fetch", () => {
  it("id forgé → `connector_unknown`, 0 fetch (contrat § 4.4)", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("llm.mon-fournisseur", "complete", {}, {
      fetchImpl: fetchMock,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({}),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("connector_unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("op inexistant pour un id connu → `op_unknown`, 0 fetch", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("llm.gemini", "translate", {}, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ GEMINI_API_KEY: "g" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("op_unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("op d'écriture tenté → refus avant fetch (aucun mutant en v1, contrat § 4.6)", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("search.serpapi", "write_result", { q: "x" }, {
      fetchImpl: fetchMock,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("op_unknown"); // table fermée : l'op n'existe pas
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("connecteur opérateur SANS `connector:read` → refus de portée, 0 fetch (contrat § 4.2)", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("llm.gemini", "models", {}, {
      fetchImpl: fetchMock,
      scopes: ["mission:read"],
      readCredentialImpl: readerWith({ GEMINI_API_KEY: "g" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("forbidden_operator_scope");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("connecteur produit : l'éprouver depuis la passe passante Réglages est un refus écrit", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("llm.openai", "complete", { prompt: "x" }, {
      fetchImpl: fetchMock,
      scopes: [],
      readCredentialImpl: readerWith({ OPENAI_API_KEY: "sk-x" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("product_reserved");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("runConnector — requête invalide, avant le moindre fetch", () => {
  it("`url` fourni dans params → refus observable des clés interdites (contrat § 4.5)", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("search.serpapi", "search", { q: "ok", url: "https://evil.example" }, {
      fetchImpl: fetchMock,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "forbidden_keys") expect(res.keys).toEqual(["url"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("`host`/`headers`/`method`/`body` sont refusés de la même façon", async () => {
    for (const key of ["host", "method", "headers", "body"]) {
      const res = await runConnector("search.serpapi", "search", { [key]: "x" }, {
        fetchImpl: vi.fn(),
        scopes: OPERATOR_SCOPES,
        readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("forbidden_keys");
    }
  });

  it("params non objet → refus, pas de devinette", async () => {
    const res = await runConnector("search.serpapi", "search", "juste-un-texte", {
      fetchImpl: vi.fn(),
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("params_not_object");
  });

  it("un paramètre hors borne est un refus, jamais une troncature silencieuse", async () => {
    const res = await runConnector("search.serpapi", "search", { q: "x".repeat(401) }, {
      fetchImpl: vi.fn(),
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("param_invalid");
  });

  it("un paramètre requis manquant est un refus", async () => {
    const res = await runConnector("search.serpapi", "search", {}, {
      fetchImpl: vi.fn(),
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("param_missing");
  });

  it("une clé de `params` hors liste déclarée est IGNORÉE, jamais transmise", async () => {
    let sentUrl = "";
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      sentUrl = String(url);
      return new Response(JSON.stringify({ ok: 1 }), { status: 200 });
    });
    const res = await runConnector("search.serpapi", "search", { q: "kelyos", injection: "x" }, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ SERPAPI_API_KEY: "s" }),
    });
    expect(res.ok).toBe(true);
    expect(sentUrl).not.toContain("injection");
  });
});

describe("runConnector — blocked AVANT tout fetch (contrat § 4.3)", () => {
  it("clé absente → `blocked` + NOM de la clé, 0 fetch", async () => {
    const fetchMock = vi.fn();
    const res = await runConnector("llm.gemini", "models", {}, {
      fetchImpl: fetchMock,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({}),
    });
    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "blocked") {
      expect(res.missing).toEqual(["GEMINI_API_KEY"]);
      expect(res.retryable).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clé présente → appel réel par la passerelle", async () => {
    const fetchMock = vi.fn(OK_FETCH);
    const res = await runConnector("llm.gemini", "models", {}, {
      fetchImpl: fetchMock,
      scopes: OPERATOR_SCOPES,
      readCredentialImpl: readerWith({ GEMINI_API_KEY: "g-solid" }),
    });
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("listConnectors — état serveur, contrats d'affichage", () => {
  it("les produits sont `reserved`, les opérateurs sans clé sont `blocked` avec le NOM", async () => {
    const { connectors, generatedAt } = await listConnectors(readerWith({}));
    expect(connectors).toHaveLength(11);
    expect(generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const gemini = connectors.find((c) => c.id === "llm.gemini");
    expect(gemini?.state).toBe("blocked");
    expect(gemini?.missing).toEqual(["GEMINI_API_KEY"]);
    const openai = connectors.find((c) => c.id === "llm.openai");
    expect(openai?.state).toBe("reserved");
    expect(openai?.missing).toBeUndefined();
    const ddg = connectors.find((c) => c.id === "search.duckduckgo");
    expect(ddg?.state).toBe("reserved"); // tout produit est réservé : éprouvable ni l'un ni l'autre
  });

  it("une clé présente rend `configured` — et AUCUN rendu ne porte une valeur de clé", async () => {
    const SECRET_VALUE = "sk-live-ne-jamais-rendue";
    const { connectors } = await listConnectors(readerWith({ GEMINI_API_KEY: SECRET_VALUE }));
    const gemini = connectors.find((c) => c.id === "llm.gemini");
    expect(gemini?.state).toBe("configured");
    const rendered = JSON.stringify(connectors);
    expect(rendered).not.toContain(SECRET_VALUE);
  });

  it("toute entrée porte id, kind, label, ops — l'état n'est jamais à calculer par le client", async () => {
    const { connectors } = await listConnectors(readerWith({}));
    for (const c of connectors) {
      expect(c.id).toBeTruthy();
      expect(["operator", "product"]).toContain(c.kind);
      expect(c.label).toBeTruthy();
      expect(Array.isArray(c.ops)).toBe(true);
      expect(["configured", "blocked", "reserved"]).toContain(c.state);
    }
  });
});

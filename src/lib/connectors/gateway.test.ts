/**
 * Feature 025 — T008 : tests de la passerelle (`gateway.ts`), fetch injecté.
 *
 * Promesses figées : délai RÉEL (`AbortSignal.timeout`) → `upstream_timeout` ; borne
 * appliquée à la réponse → `upstream_too_large` SANS corps partiel ; erreurs typées ;
 * `trace` (durée, taille réellement reçue, corrélation) ; la clé ne survit à aucun chemin.
 */
import { describe, it, expect, vi } from "vitest";
import { callUpstream } from "./gateway";
import { CONNECTORS } from "./declarations";
import type { ConnectorDeclaration } from "./declarations";

const SECRET = "sk-test-secret-0123456789";

/** Connecteur de test hors table réelle : délai court, borne courte, mêmes formes. */
const FAST: ConnectorDeclaration = {
  ...CONNECTORS["search.serpapi"],
  id: "search.serpapi",
  timeoutMs: 40,
  maxBytes: 1024,
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

describe("callUpstream — formes de requête construites serveur", () => {
  it("construit l'URL depuis la déclaration : hôte, chemin, renois fixes, clé en query — jamais du client", async () => {
    let sentUrl = "";
    let sentInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      sentUrl = String(url);
      sentInit = init;
      return jsonResponse({ search_parameters: {} });
    });
    const res = await callUpstream(
      CONNECTORS["search.serpapi"],
      "search",
      { q: "kelyos", num: 3 },
      SECRET,
      { fetchImpl: fetchMock as unknown as typeof fetch, now: () => 0, correlationId: "corr-1" },
    );
    expect(res.ok).toBe(true);
    const u = new URL(sentUrl);
    expect(u.host).toBe("serpapi.com");
    expect(u.pathname).toBe("/search.json");
    expect(u.searchParams.get("q")).toBe("kelyos");
    expect(u.searchParams.get("num")).toBe("3");
    expect(u.searchParams.get("engine")).toBe("google"); // renoi figé, pas fourni
    expect(u.searchParams.get("api_key")).toBe(SECRET); // auth déclarée — dans l'URL SERPAPI, connue
    expect(sentInit?.method).toBe("GET");
    expect((sentInit?.headers as Record<string, string>)["authorization"]).toBeUndefined();
  });

  it("un corps n'est construit que pour un op `jsonPost` — le client ne fournit jamais `body`", async () => {
    let sentInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentInit = init;
      return jsonResponse({ data: [] });
    });
    await callUpstream(
      CONNECTORS["llm.gemini"],
      "complete",
      { prompt: "Bonjour", model: "gemini-2.5-flash-lite" },
      SECRET,
      { fetchImpl: fetchMock as unknown as typeof fetch, now: () => 0 },
    );
    expect(sentInit?.method).toBe("POST");
    const bodySent = JSON.parse(sentInit?.body as string);
    expect(bodySent.contents[0].parts[0].text).toBe("Bonjour");
    const headers = sentInit?.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe(SECRET); // style d'en-tête DÉCLARÉ, jamais fourni
  });

  it("anthropic : x-api-key + version, model figé si absent, system porté au contrat du fournisseur", async () => {
    let sentInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentInit = init;
      return jsonResponse({ content: [] });
    });
    await callUpstream(
      CONNECTORS["llm.anthropic"],
      "complete",
      { prompt: "salut", system: "tu es Kelyos" },
      SECRET,
      { fetchImpl: fetchMock as unknown as typeof fetch, now: () => 0 },
    );
    const headers = sentInit?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(SECRET);
    const bodySent = JSON.parse(sentInit?.body as string);
    expect(bodySent.system).toBe("tu es Kelyos");
    expect(bodySent.messages).toEqual([{ role: "user", content: "salut" }]);
  });
});

describe("callUpstream — délai réel (contrat § 2.5 / § 4.8)", () => {
  it("un upstream qui ne répond pas rend `upstream_timeout` avec le timeoutMs déclaré", async () => {
    const fetchMock = vi.fn(
      (_url: unknown, init?: { signal?: AbortSignal | null }) =>
        new Promise<Response>((_, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          if (signal.aborted) {
            reject(signal.reason ?? new Error("aborted"));
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")));
        }),
    );
    const res = await callUpstream(FAST, "search", { q: "lent" }, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("upstream_timeout");
      if (res.reason === "upstream_timeout") expect(res.timeoutMs).toBe(40);
    }
  });
});

describe("callUpstream — borne de taille sur la RÉPONSE (contrat § 4.7)", () => {
  it("une réponse au-delà de la borne rend `upstream_too_large`, AUCUN corps partiel", async () => {
    const big = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          const chunk = new Uint8Array(512);
          controller.enqueue(chunk);
          controller.enqueue(chunk);
          controller.enqueue(chunk); // 1536 > 1024
          controller.close();
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    const fetchMock = vi.fn(async () => big);
    const res = await callUpstream(FAST, "search", { q: "gros" }, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 0,
    });
    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "upstream_too_large") {
      expect(res.maxBytes).toBe(1024);
    }
    // Aucune donnée partielle n'est attachée au résultat : la forme est fermée.
    expect(Object.keys(res)).not.toContain("data");
  });

  it(`trace.bytes est la taille réellement reçue (${SECRET} caviardée si elle surgit dans data)`, async () => {
    const payload = { echo: `la cle est ${SECRET}`, models: ["a", "b"] };
    const fetchMock = vi.fn(async () => jsonResponse(payload));
    const res = await callUpstream(CONNECTORS["llm.openrouter"], "models", {}, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 0,
      correlationId: "corr-2",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.trace.bytes).toBe(new TextEncoder().encode(JSON.stringify(payload)).length);
      expect(res.trace.correlationId).toBe("corr-2");
      const rendered = JSON.stringify(res.data);
      expect(rendered).not.toContain(SECRET);
      expect(rendered).toContain("[REDACTED]");
    }
  });
});

describe("callUpstream — erreurs typées, jamais muettes", () => {
  it("un statut non-2xx du fournisseur → `upstream_error` avec son statut, message assaini", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(`quota dépassé pour la clé ${SECRET} sur https://api.serpapi.com/v1`, {
          status: 429,
        }),
    );
    const res = await callUpstream(CONNECTORS["search.serpapi"], "search", { q: "x" }, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 0,
    });
    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "upstream_error") {
      expect(res.upstreamStatus).toBe(429);
      expect(res.message).not.toContain(SECRET);
      expect(res.message).not.toContain("https://");
    }
  });

  it("une panne réseau (rejet fetch) → `upstream_unreachable`, motif normalisé sans URL", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed: getaddrinfo https://serpapi.com");
    });
    const res = await callUpstream(CONNECTORS["search.serpapi"], "search", { q: "x" }, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 0,
    });
    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "upstream_unreachable") {
      expect(res.message).not.toContain("https://");
      expect(res.message).not.toContain(SECRET);
    }
  });

  it("un op non déclaré est refusé par la passerelle elle aussi (défense en profondeur), 0 fetch", async () => {
    const fetchMock = vi.fn();
    const res = await callUpstream(CONNECTORS["llm.gemini"], "write", {}, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 0,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("op_undeclared");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("une réponse non-JSON propre devient un résumé borné, jamais un plantage", async () => {
    const fetchMock = vi.fn(async () => new Response("html inattendu", { status: 200 }));
    const res = await callUpstream(FAST, "search", { q: "x" }, SECRET, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 0,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toEqual({ contentLength: 14 }); // « html inattendu » = 14 octets UTF‑8
  });
});

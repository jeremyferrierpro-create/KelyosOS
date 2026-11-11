import { describe, it, expect } from "vitest";
import { retrieve, type RetrieveStoreLike } from "./retrieve";
import * as store from "./store";
import { RagError } from "./types";
import type { RagConfig } from "./config";
import type { OllamaProvider } from "@/lib/planner/providers/ollama";

const CFG: RagConfig = {
  embedModel: "nomic-embed-text",
  embedDim: 4,
  maxDocBytes: 10_000,
  chunkTokens: 600,
  chunkOverlapPct: 10,
  topK: 5,
  contextBudgetTokens: 1000,
};

const embedOk = (over?: Partial<OllamaProvider>): OllamaProvider => ({
  generateJson: async () => ({}),
  generateText: async () => ({ text: "ok", model: "qwen3:1.7b" }),
  embed: async () => [[0.1, 0.2, 0.3, 0.4]],
  ...over,
});

function mkStore(opts: {
  sig?: { embeddingModel: string; embeddingDimension: number } | null;
  rows?: store.RetrievalHitRow[];
  throwSig?: boolean;
  throwSearch?: boolean;
}) {
  const seen: { tenantId: string }[] = [];
  const st: RetrieveStoreLike = {
    tenantEmbeddingSignature: async () => {
      if (opts.throwSig) throw new Error("down");
      return opts.sig ?? null;
    },
    searchSimilar: async (args) => {
      seen.push(args);
      if (opts.throwSearch) throw new Error("down");
      return opts.rows ?? [];
    },
  };
  return { st, seen };
}

describe("rag/retrieve — US2 retrieval isolé & borné", () => {
  it("retourne des hits bornés et délègue le tenant à la requête SQL", async () => {
    const { st, seen } = mkStore({
      sig: { embeddingModel: "nomic-embed-text", embeddingDimension: 4 },
      rows: [{ source: "a", documentId: "d1", chunkIndex: 0, text: "bonjour", score: 0.9 }],
    });
    const res = await retrieve({ tenantId: "T1", query: "salut" }, { embedder: embedOk(), store: st, config: CFG });
    expect(res.hits).toHaveLength(1);
    expect(res.empty).toBe(false);
    expect(seen[0].tenantId).toBe("T1"); // filtre tenant passé à la requête (pas de post-filtre)
  });

  it("refus explicite si modèle/dimension incompatibles, sans rechercher", async () => {
    let searched = false;
    const st: RetrieveStoreLike = {
      tenantEmbeddingSignature: async () => ({ embeddingModel: "other-model", embeddingDimension: 4 }),
      searchSimilar: async () => { searched = true; return []; },
    };
    await expect(retrieve({ tenantId: "T1", query: "x" }, { embedder: embedOk(), store: st, config: CFG }))
      .rejects.toMatchObject({ code: "model_incompatible" });
    expect(searched).toBe(false);
  });

  it("requête vide → sans résultat honnête, sans vectoriser", async () => {
    let embedded = false;
    const embedder = embedOk({ embed: async () => { embedded = true; return [[0.1, 0.2, 0.3, 0.4]]; } });
    const { st } = mkStore({});
    const res = await retrieve({ tenantId: "T1", query: "   " }, { embedder, store: st, config: CFG });
    expect(res).toEqual({ hits: [], empty: true });
    expect(embedded).toBe(false);
  });

  it("dimension requête incohérente → dimension_mismatch", async () => {
    const embedder = embedOk({ embed: async () => [[0.1, 0.2, 0.3]] });
    const { st } = mkStore({});
    await expect(retrieve({ tenantId: "T1", query: "x" }, { embedder, store: st, config: CFG }))
      .rejects.toMatchObject({ code: "dimension_mismatch" });
  });

  it("indisponibilité embeddings → erreur typée", async () => {
    const embedder = embedOk({ embed: async () => { throw new Error("down"); } });
    const { st } = mkStore({});
    await expect(retrieve({ tenantId: "T1", query: "x" }, { embedder, store: st, config: CFG }))
      .rejects.toBeInstanceOf(RagError);
  });

  it("borne le volume de contexte au budget (tokens approx.)", async () => {
    const long = "x".repeat(80); // ~20 tokens approx (80/4)
    const { st } = mkStore({
      sig: { embeddingModel: "nomic-embed-text", embeddingDimension: 4 },
      rows: [
        { source: "a", documentId: "d1", chunkIndex: 0, text: long, score: 0.9 },
        { source: "b", documentId: "d2", chunkIndex: 0, text: long, score: 0.8 },
      ],
    });
    const res = await retrieve({ tenantId: "T1", query: "q" }, { embedder: embedOk(), store: st, config: { ...CFG, contextBudgetTokens: 25 } });
    expect(res.hits).toHaveLength(1); // le 2e dépasse le budget → coupé
  });

  it("magasin en échec → store_unavailable", async () => {
    const { st } = mkStore({ sig: { embeddingModel: "nomic-embed-text", embeddingDimension: 4 }, throwSearch: true });
    await expect(retrieve({ tenantId: "T1", query: "x" }, { embedder: embedOk(), store: st, config: CFG }))
      .rejects.toMatchObject({ code: "store_unavailable" });
  });

  it("aucun hit → empty honnête", async () => {
    const { st } = mkStore({ sig: null, rows: [] });
    const res = await retrieve({ tenantId: "T1", query: "x" }, { embedder: embedOk(), store: st, config: CFG });
    expect(res).toEqual({ hits: [], empty: true });
  });
});

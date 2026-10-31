import { describe, it, expect, vi } from "vitest";
import { rememberMemory, recallMemories } from "./memory-service";
import { stableDocumentId, type Embedder, type StoreLike } from "@/lib/rag/ingest";
import type { RetrieveStoreLike } from "@/lib/rag/retrieve";
import type { OllamaProvider } from "@/lib/planner/providers/ollama";
import type { RagConfig } from "@/lib/rag/config";
import {
  encodeMemorySource,
  deriveMemoryRef,
  sanitizeTags,
} from "./memory";
import { KernelError } from "@/lib/kernel/errors";

const cfg: RagConfig = {
  embedModel: "test-embed",
  embedDim: 4,
  maxDocBytes: 200_000,
  chunkTokens: 600,
  chunkOverlapPct: 10,
  topK: 5,
  contextBudgetTokens: 1200,
};

// Embedder factice : 1 vecteur (dim 4) par texte soumis.
const embedder = (): Embedder & OllamaProvider =>
  ({ embed: async (texts: string[]) => texts.map(() => [0.1, 0.2, 0.3, 0.4]) }) as unknown as Embedder & OllamaProvider;

function ingestStore() {
  const upserts: { tenantId: string; documentId: string; source: string }[][] = [];
  const store: StoreLike = {
    upsertChunks: async (rows) => {
      upserts.push(rows.map((r) => ({ tenantId: r.tenantId, documentId: r.documentId, source: r.source })));
    },
    countDocumentChunks: async () => 1,
  };
  return { store, upserts };
}

function retrieveStore(rows: { source: string; documentId: string; chunkIndex: number; text: string; score: number }[]) {
  const searchSimilar = vi.fn(async () => rows);
  const store: RetrieveStoreLike = {
    searchSimilar,
    tenantEmbeddingSignature: async () => ({ embeddingModel: cfg.embedModel, embeddingDimension: cfg.embedDim }),
  };
  return { store, searchSimilar };
}

describe("memory-service — fidélité consommatrice de #22 (SC-003, offline)", () => {
  it("rememberMemory DÉLÈGUE à ingestDocument avec le `source` encodé attendu", async () => {
    const { store, upserts } = ingestStore();
    const content = "Préférence : café sans sucre";
    const res = await rememberMemory(
      { tenantId: "t1", content, kind: "preference", tags: ["cafe", "boisson"] },
      { embedder: embedder(), store, config: cfg },
    );
    const expectedSource = encodeMemorySource({ kind: "preference", ref: deriveMemoryRef(content), tags: sanitizeTags(["cafe", "boisson"]) });
    expect(res.memoryId).toBe(stableDocumentId("t1", expectedSource));
    expect(res.kind).toBe("preference");
    expect(res.tags).toEqual(["boisson", "cafe"]);
    expect(res.chunksPersisted).toBeGreaterThan(0);
    expect(res.embeddingModel).toBe(cfg.embedModel);
    expect(res.embeddingDimension).toBe(cfg.embedDim);
    // Le seul effet d'écriture = upsertChunks #22, avec le `source` mémoire encodé.
    expect(upserts).toHaveLength(1);
    expect(upserts[0][0].source).toBe(expectedSource);
    expect(upserts[0][0].tenantId).toBe("t1");
  });

  it("idempotence : re-remember MÊME contenu → MÊME memoryId (aucune divergence)", async () => {
    const { store, upserts } = ingestStore();
    const a = await rememberMemory({ tenantId: "t1", content:  " le   ciel  est  bleu ", kind: "fact" }, { embedder: embedder(), store, config: cfg });
    const b = await rememberMemory({ tenantId: "t1", content: "le ciel est bleu", kind: "fact" }, { embedder: embedder(), store, config: cfg });
    expect(a.memoryId).toBe(b.memoryId);
    expect(upserts[0][0].documentId).toBe(upserts[1][0].documentId);
    expect(upserts).toHaveLength(2); // deux upsert du MÊME document (#22 merge via contrainte unique)
  });

  it("recallMemories DÉLÈGUE à retrieve et projette les hits (kind/tags restaurés)", async () => {
    const memSrc = encodeMemorySource({ kind: "episode", ref: "abc123def456", tags: ["voyage"] });
    const { store, searchSimilar } = retrieveStore([
      { source: memSrc, documentId: "d-mem", chunkIndex: 0, text: "souvenir de voyage", score: 0.92 },
      { source: "manuel.pdf", documentId: "d-doc", chunkIndex: 3, text: "fragment de doc usuel", score: 0.5 },
    ]);
    const res = await recallMemories({ tenantId: "t1", query: "vacances" }, { embedder: embedder(), store, config: cfg });
    expect(searchSimilar).toHaveBeenCalledTimes(1);
    expect(res.empty).toBe(false);
    expect(res.entries).toHaveLength(2);
    expect(res.entries[0]).toMatchObject({ kind: "episode", ref: "abc123def456", tags: ["voyage"], documentId: "d-mem", score: 0.92 });
    // Fail-soft : un hit NON-mémoire est une note sans métadonnée inventée.
    expect(res.entries[1]).toMatchObject({ kind: "note", ref: "", tags: [], documentId: "d-doc" });
  });

  it("recall sans hit → empty honnête, aucune entrée fabriquée", async () => {
    const { store } = retrieveStore([]);
    const res = await recallMemories({ tenantId: "t1", query: "rien" }, { embedder: embedder(), store, config: cfg });
    expect(res.entries).toEqual([]);
    expect(res.empty).toBe(true);
  });

  it("validations fail-closed : AUCUN appel #22 si entrée invalide", async () => {
    const { store, upserts } = ingestStore();
    const deps = { embedder: embedder(), store, config: cfg };
    await expect(rememberMemory({ tenantId: "", content: "x" }, deps)).rejects.toBeInstanceOf(KernelError);
    await expect(rememberMemory({ tenantId: "t1", content: "   " }, deps)).rejects.toBeInstanceOf(KernelError);
    await expect(rememberMemory({ tenantId: "t1", content: "x", kind: "mystery" }, deps)).rejects.toBeInstanceOf(KernelError);
    await expect(rememberMemory({ tenantId: "t1", content: "a".repeat(9000) }, deps)).rejects.toBeInstanceOf(KernelError);
    expect(upserts).toHaveLength(0);
    await expect(recallMemories({ tenantId: "", query: "q" }, { embedder: embedder(), store: retrieveStore([]).store, config: cfg })).rejects.toBeInstanceOf(KernelError);
  });
});

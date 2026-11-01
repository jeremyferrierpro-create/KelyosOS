import { describe, it, expect } from "vitest";
import { ingestDocument, stableDocumentId, type Embedder, type StoreLike } from "./ingest";
import { RagError } from "./types";
import type { RagConfig } from "./config";

const CFG: RagConfig = {
  embedModel: "nomic-embed-text",
  embedDim: 4,
  maxDocBytes: 10_000,
  chunkTokens: 2,
  chunkOverlapPct: 0,
  topK: 5,
  contextBudgetTokens: 100,
};

function fakeStore() {
  const calls: unknown[][] = [];
  const st: StoreLike = {
    upsertChunks: async (rows) => { calls.push([...rows]); },
    countDocumentChunks: async () => 0,
  };
  return { st, calls };
}

const embedOk: Embedder = { embed: async (texts) => texts.map(() => [0.1, 0.2, 0.3, 0.4]) };
const embedWrongDim: Embedder = { embed: async (texts) => texts.map(() => [0.1, 0.2, 0.3]) }; // dim 3 ≠ 4
const embedThrow: Embedder = { embed: async () => { throw new Error("unreachable"); } };

describe("rag/ingest — US1 ingestion persistée", () => {
  it("ingère et persiste N fragments avec tenant/modèle/dimension", async () => {
    const { st, calls } = fakeStore();
    const res = await ingestDocument({ tenantId: "T1", source: "doc-a", text: "un deux trois quatre cinq" }, { embedder: embedOk, store: st, config: CFG });
    expect(res.ok).toBe(true);
    expect(res.chunksPersisted).toBeGreaterThan(1);
    expect(res.embeddingDimension).toBe(4);
    expect(calls).toHaveLength(1);
    for (const row of calls[0] as Record<string, unknown>[]) {
      expect(row.tenantId).toBe("T1");
      expect(row.embeddingModel).toBe("nomic-embed-text");
      expect(row.embeddingDimension).toBe(4);
      expect(row.embedding).toHaveLength(4);
    }
  });

  it("refuse un contenu vide (issue `empty`) sans écrire", async () => {
    const { st, calls } = fakeStore();
    await expect(ingestDocument({ tenantId: "T1", source: "d", text: "   " }, { embedder: embedOk, store: st, config: CFG }))
      .rejects.toBeInstanceOf(RagError);
    expect(calls).toHaveLength(0);
  });

  it("refuse un document trop gros sans vectoriser", async () => {
    let embedded = false;
    const spy: Embedder = { embed: async (t) => { embedded = true; return embedOk.embed(t); } };
    const { st, calls } = fakeStore();
    await expect(ingestDocument({ tenantId: "T1", source: "d", text: "a".repeat(20_000) }, { embedder: spy, store: st, config: CFG }))
      .rejects.toMatchObject({ code: "too_large" });
    expect(embedded).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("refuse une dimension incohérente sans AUCUNE écriture (FR-004/FR-012)", async () => {
    const { st, calls } = fakeStore();
    await expect(ingestDocument({ tenantId: "T1", source: "d", text: "un deux trois" }, { embedder: embedWrongDim, store: st, config: CFG }))
      .rejects.toMatchObject({ code: "dimension_mismatch" });
    expect(calls).toHaveLength(0); // aucune écriture étiquetée succès
  });

  it("provider injoignable → embedding_unavailable, rien d'ingéré", async () => {
    const { st, calls } = fakeStore();
    await expect(ingestDocument({ tenantId: "T1", source: "d", text: "un deux trois" }, { embedder: embedThrow, store: st, config: CFG }))
      .rejects.toMatchObject({ code: "embedding_unavailable" });
    expect(calls).toHaveLength(0);
  });

  it("réingestion convergente : même (tenant, source) → même documentId (idempotence)", async () => {
    const idA = stableDocumentId("T1", "doc-a");
    const idB = stableDocumentId("T1", "doc-a");
    const idC = stableDocumentId("T1", "doc-b");
    expect(idA).toBe(idB);
    expect(idA).not.toBe(idC);
    const { st } = fakeStore();
    const r1 = await ingestDocument({ tenantId: "T1", source: "doc-a", text: "un deux trois quatre" }, { embedder: embedOk, store: st, config: CFG });
    const r2 = await ingestDocument({ tenantId: "T1", source: "doc-a", text: "un deux trois quatre" }, { embedder: embedOk, store: st, config: CFG });
    expect(r1.documentId).toBe(r2.documentId);
  });

  it("tenant absent → invalid_input", async () => {
    const { st } = fakeStore();
    await expect(ingestDocument({ tenantId: "", source: "d", text: "un deux" }, { embedder: embedOk, store: st, config: CFG }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

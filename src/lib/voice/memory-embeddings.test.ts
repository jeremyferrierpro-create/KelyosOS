import { describe, it, expect } from "vitest";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "@/lib/db/schema";
import { buildSemanticSearchQuery, embedTexts, embedQuery, planEmbeddingSync, MAX_SYNC_PER_CALL } from "./memory-embeddings";
import { ragConfig } from "@/lib/rag/config";

// Connexion factice (neon ne se connecte pas à la construction ; toSQL()
// n'exécute rien) — sert uniquement à vérifier la FORME de la requête.
const db = drizzle(neon("postgres://u:p@host:5432/db"), { schema });
type Db = Parameters<typeof buildSemanticSearchQuery>[0];
const TENANT = "tenant-ABC";
const PRINCIPAL = "principal-DEF";

describe("memory-embeddings — recherche sémantique : isolation en SQL", () => {
  const q = buildSemanticSearchQuery(db as unknown as Db, {
    tenantId: TENANT,
    principalId: PRINCIPAL,
    embeddingModel: "nomic-embed-text",
    embeddingDimension: 768,
    vector: [0.1, 0.2],
    k: 10,
  }).toSQL();

  it("porte tenant_id ET principal_id dans le WHERE (isolation dans la requête)", () => {
    expect(q.sql).toMatch(/tenant_id/);
    expect(q.sql).toMatch(/principal_id/);
    expect(q.params).toContain(TENANT);
    expect(q.params).toContain(PRINCIPAL);
    expect(q.sql).not.toContain(TENANT);
    expect(q.sql).not.toContain(PRINCIPAL);
  });

  it("exclut les faits untrusted, révoqués et expirés dans le WHERE", () => {
    expect(q.sql).toMatch(/"trust"/);
    expect(q.params).toContain("untrusted");
    expect(q.sql).toMatch(/revoked_at/);
    expect(q.sql).toMatch(/expires_at/);
  });

  it("filtre modèle ET dimension (pas de mélange de représentations)", () => {
    expect(q.sql).toMatch(/embedding_model/);
    expect(q.sql).toMatch(/embedding_dimension/);
    expect(q.params).toContain("nomic-embed-text");
    expect(q.params).toContain(768);
  });

  it("ordonne par distance cosinus (<=>), borne par LIMIT, joint la table des faits", () => {
    expect(q.sql).toMatch(/<=>/);
    expect(q.sql.toLowerCase()).toMatch(/limit/);
    expect(q.sql).toMatch(/voice_memory_facts/);
  });
});

describe("memory-embeddings — embedTexts : jamais d'exception", () => {
  const cfg = ragConfig();
  const vec = () => Array.from({ length: cfg.embedDim }, () => 0.1);

  it("embedder null → null (sémantique désactivée)", async () => {
    expect(await embedTexts(["fait"], { embedder: null })).toBeNull();
  });

  it("embedder qui lève → null (provider down = fallback lexical)", async () => {
    const res = await embedTexts(["fait"], {
      embedder: { embed: async () => { throw new Error("ollama down"); } },
    });
    expect(res).toBeNull();
  });

  it("dimension inattendue → null (dimension_mismatch sans crash)", async () => {
    const res = await embedTexts(["fait"], {
      embedder: { embed: async () => [[1, 2, 3]] },
    });
    expect(res).toBeNull();
  });

  it("vecteur valide → vectors + modèle/dimension de config", async () => {
    const res = await embedTexts(["fait"], {
      embedder: { embed: async () => [vec()] },
    });
    expect(res).not.toBeNull();
    expect(res!.vectors[0]).toHaveLength(cfg.embedDim);
    expect(res!.dim).toBe(cfg.embedDim);
  });

  it("embedQuery propage null quand l'embed échoue", async () => {
    expect(await embedQuery("recherche", { embedder: null })).toBeNull();
  });
});

describe("memory-embeddings — planEmbeddingSync (pur)", () => {
  const cfg = { embedModel: "nomic-embed-text", embedDim: 768 };
  const fact = (id: string, text = `fait ${id}`) => ({ id, fact: text });
  const idx = (factId: string, text = `fait ${factId}`, model = cfg.embedModel, dim = cfg.embedDim) =>
    ({ factId, text, embeddingModel: model, embeddingDimension: dim });

  it("index orphelin (fait mort) → staleIds ; fait vivant non indexé → toIndex", () => {
    const plan = planEmbeddingSync(
      [fact("v1"), fact("v2")],
      [idx("v1"), idx("mort")],
      cfg,
    );
    expect(plan.staleIds).toEqual(["mort"]);
    expect(plan.toIndex.map((f) => f.id)).toEqual(["v2"]);
  });

  it("texte changé → ré-index ; modèle/dimension changé → ré-index", () => {
    const plan = planEmbeddingSync(
      [fact("a", "nouveau texte"), fact("b"), fact("c")],
      [idx("a", "ancien texte"), idx("b", "fait b", "autre-modele", 768), idx("c")],
      cfg,
    );
    expect(plan.staleIds).toEqual([]);
    expect(plan.toIndex.map((f) => f.id).sort()).toEqual(["a", "b"]);
  });

  it("index conforme → rien à faire (idempotent)", () => {
    const plan = planEmbeddingSync([fact("a")], [idx("a")], cfg);
    expect(plan.staleIds).toEqual([]);
    expect(plan.toIndex).toEqual([]);
  });

  it("toIndex est COMPLET (le bornage est à la charge de l'appelant)", () => {
    const facts = Array.from({ length: MAX_SYNC_PER_CALL + 5 }, (_, i) => fact(`f${i}`));
    const plan = planEmbeddingSync(facts, [], cfg);
    expect(plan.toIndex).toHaveLength(MAX_SYNC_PER_CALL + 5);
  });
});

/**
 * specs/068 P2 (FR-004, T008) — index vectoriel des faits de mémoire vocale.
 *
 * `rag_chunks` est scopé tenant seul : un tenant peut contenir plusieurs
 * principals. Pour ne JAMAIS mélanger les souvenirs de deux personnes du même
 * tenant, les faits sont indexés dans `voice_memory_embeddings`, clé (tenant_id,
 * principal_id) portée DANS chaque requête SQL — jamais filtrée après coup.
 *
 * L'embedding lui-même réutilise le provider Ollama RAG #22 (même modèle,
 * même dimension 768 mesurée) — aucune seconde infrastructure.
 *
 * Toute panne (provider down, dimension inattendue, store KO) retourne `null`
 * : l'index vectoriel est DÉRIVÉ, sa panne ne doit jamais casser la mémoire
 * ni la conversation — le rappel retombe alors sur le lexical.
 */
import { and, asc, eq, inArray, isNull, ne, or, gt, sql } from "drizzle-orm";
import { getDb, voiceMemoryEmbeddings, voiceMemoryFacts, type VoiceMemoryFactRow, type VoiceMemoryEmbeddingRow } from "@/lib/db";
import { ragConfig, type RagConfig } from "@/lib/rag/config";
import { createOllamaProvider } from "@/lib/planner/providers/ollama";
import type { Embedder } from "@/lib/rag/ingest";

type Db = ReturnType<typeof getDb>;

/** Borne : un sync paresseux n'embarque jamais plus que ça de faits par appel. */
export const MAX_SYNC_PER_CALL = 24;
/** Borne dure du corpus indexé par principal. */
const MAX_INDEXED_FACTS = 200;
/**
 * Timeout dur des appels d'embedding (provider Ollama plafonne à 30 s — trop
 * long pour un hook synchrone de `rememberFact` ou un rappel vocal). Dépassé
 * → `null` → fallback lexical / index reporté au prochain sync. Borné par env.
 */
export const EMBED_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MEMORY_EMBED_TIMEOUT_MS ?? "", 10);
  return Number.isFinite(raw) ? Math.min(30_000, Math.max(1_000, raw)) : 10_000;
})();

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    p,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

export interface EmbedDeps {
  embedder?: Embedder | null;
  config?: RagConfig;
  db?: Db;
}

function vecLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

function validateVector(v: unknown, dim: number): number[] | null {
  if (!Array.isArray(v) || v.length !== dim) return null;
  if (!v.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return v as number[];
}

/**
 * Embed un lot de textes via le provider Ollama RAG #22.
 * Retourne `null` sur TOUTE indisponibilité — jamais d'exception.
 */
export async function embedTexts(texts: string[], deps: EmbedDeps = {}): Promise<{ vectors: number[][]; model: string; dim: number } | null> {
  if (texts.length === 0) return null;
  if (deps.embedder === null) return null;
  const cfg = deps.config ?? ragConfig();
  const embedder = deps.embedder ?? createOllamaProvider();
  try {
    const raw = await withTimeout(embedder.embed(texts), EMBED_TIMEOUT_MS);
    if (!Array.isArray(raw) || raw.length !== texts.length) return null;
    const vectors = raw.map((v) => validateVector(v, cfg.embedDim));
    if (vectors.some((v) => v === null)) return null;
    return { vectors: vectors as number[][], model: cfg.embedModel, dim: cfg.embedDim };
  } catch {
    return null;
  }
}

/** Embed une requête de rappel. `null` = sémantique indisponible → fallback lexical. */
export async function embedQuery(query: string, deps: EmbedDeps = {}): Promise<number[] | null> {
  const res = await embedTexts([query], deps);
  return res?.vectors[0] ?? null;
}

export interface FactRef {
  id: string;
  fact: string;
}

/** Indexe (upsert idempotent) un fait vivant. Retourne `false` si non indexé. */
export async function indexFact(
  tenantId: string,
  principalId: string,
  fact: FactRef,
  deps: EmbedDeps = {},
): Promise<boolean> {
  const db = deps.db ?? getDb();
  const res = await embedTexts([fact.fact], deps);
  if (!res) return false;
  const [vector] = res.vectors;
  try {
    await db
      .insert(voiceMemoryEmbeddings)
      .values({
        factId: fact.id,
        tenantId,
        principalId,
        text: fact.fact.slice(0, 500),
        embedding: sql`${vecLiteral(vector)}::vector`,
        embeddingModel: res.model,
        embeddingDimension: res.dim,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: voiceMemoryEmbeddings.factId,
        set: {
          tenantId,
          principalId,
          text: sql`excluded.text`,
          embedding: sql`excluded.embedding`,
          embeddingModel: sql`excluded.embedding_model`,
          embeddingDimension: sql`excluded.embedding_dimension`,
          updatedAt: sql`now()`,
        },
      });
    return true;
  } catch {
    return false;
  }
}

/** Retire l'index dérivé d'un fait (révocation/oubli). Idempotent. */
export async function dropFactEmbedding(factId: string, db: Db = getDb()): Promise<void> {
  try {
    await db.delete(voiceMemoryEmbeddings).where(eq(voiceMemoryEmbeddings.factId, factId));
  } catch {
    // Index dérivé : même si le DELETE échoue, le JOIN du search exclut
    // les faits révoqués/expirés — pas de fuite.
  }
}

/**
 * Resynchronisation incrémentale d'un principal :
 * - supprime les index orphelins (fait révoqué/expiré/supprimé) ;
 * - (ré)indexe les faits vivants absents de l'index, au texte changé ou
 *   indexés avec un autre modèle/dimension — borné à MAX_SYNC_PER_CALL.
 *
 * Retourne les compteurs ; `null` si la lecture échoue (rien n'est cassé,
 * le prochain appel réessaiera).
 */
export interface SyncPlanFact { id: string; fact: string }
export interface SyncPlanIndexed { factId: string; text: string; embeddingModel: string; embeddingDimension: number }
export interface SyncPlan {
  /** Index dont le fait n'est plus vivant (révoqué/expiré/supprimé) → DELETE. */
  staleIds: string[];
  /** Faits vivants à (ré)indexer : absents, texte changé ou modèle/dim différent. */
  toIndex: SyncPlanFact[];
}

/**
 * Plan de resynchronisation PUR (testable sans base) : compare les faits
 * vivants aux index existants. `toIndex` est complet ; l'appelant borne le
 * lot réellement embarqué (`MAX_SYNC_PER_CALL`) — le reliquat est `pending`.
 */
export function planEmbeddingSync(
  facts: SyncPlanFact[],
  indexed: SyncPlanIndexed[],
  cfg: { embedModel: string; embedDim: number },
): SyncPlan {
  const liveIds = new Set(facts.map((f) => f.id));
  const staleIds = indexed.filter((e) => !liveIds.has(e.factId)).map((e) => e.factId);
  const byFact = new Map(indexed.map((e) => [e.factId, e]));
  const toIndex = facts.filter((f) => {
    const e = byFact.get(f.id);
    return !e || e.text !== f.fact || e.embeddingModel !== cfg.embedModel || e.embeddingDimension !== cfg.embedDim;
  });
  return { staleIds, toIndex };
}

export async function syncPrincipalEmbeddings(
  tenantId: string,
  principalId: string,
  deps: EmbedDeps = {},
): Promise<{ indexed: number; removed: number; pending: number } | null> {
  const db = deps.db ?? getDb();
  try {
    const facts = await db
      .select({ id: voiceMemoryFacts.id, fact: voiceMemoryFacts.fact })
      .from(voiceMemoryFacts)
      .where(
        and(
          eq(voiceMemoryFacts.tenantId, tenantId),
          eq(voiceMemoryFacts.principalId, principalId),
          isNull(voiceMemoryFacts.revokedAt),
          or(isNull(voiceMemoryFacts.expiresAt), gt(voiceMemoryFacts.expiresAt, new Date())),
        ),
      )
      // Ordre déterministe : le même sous-ensemble borné est choisi à chaque
      // appel, le reliquat n'est jamais affamé par un tri instable.
      .orderBy(asc(voiceMemoryFacts.id))
      .limit(MAX_INDEXED_FACTS);
    const indexed = await db
      .select({
        factId: voiceMemoryEmbeddings.factId,
        text: voiceMemoryEmbeddings.text,
        embeddingModel: voiceMemoryEmbeddings.embeddingModel,
        embeddingDimension: voiceMemoryEmbeddings.embeddingDimension,
      })
      .from(voiceMemoryEmbeddings)
      .where(
        and(
          eq(voiceMemoryEmbeddings.tenantId, tenantId),
          eq(voiceMemoryEmbeddings.principalId, principalId),
        ),
      )
      .limit(MAX_INDEXED_FACTS + 50);

    const cfg = deps.config ?? ragConfig();
    const plan = planEmbeddingSync(facts, indexed, cfg);
    if (plan.staleIds.length > 0) {
      await db.delete(voiceMemoryEmbeddings).where(inArray(voiceMemoryEmbeddings.factId, plan.staleIds));
    }

    const batch = plan.toIndex.slice(0, MAX_SYNC_PER_CALL);
    let ok = 0;
    if (batch.length > 0) {
      const res = await embedTexts(batch.map((f) => f.fact), deps);
      if (res) {
        const now = new Date();
        for (let i = 0; i < batch.length; i++) {
          const [vector] = res.vectors.slice(i, i + 1);
          try {
            await db
              .insert(voiceMemoryEmbeddings)
              .values({
                factId: batch[i].id,
                tenantId,
                principalId,
                text: batch[i].fact.slice(0, 500),
                embedding: sql`${vecLiteral(vector)}::vector`,
                embeddingModel: res.model,
                embeddingDimension: res.dim,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: voiceMemoryEmbeddings.factId,
                set: {
                  tenantId,
                  principalId,
                  text: sql`excluded.text`,
                  embedding: sql`excluded.embedding`,
                  embeddingModel: sql`excluded.embedding_model`,
                  embeddingDimension: sql`excluded.embedding_dimension`,
                  updatedAt: sql`now()`,
                },
              });
            ok++;
          } catch {
            // Un fait non indexé n'empêche pas les autres ; le prochain
            // sync le reprendra (texte/modèle comparés à chaque appel).
          }
        }
      }
    }
    return { indexed: ok, removed: plan.staleIds.length, pending: plan.toIndex.length - batch.length };
  } catch {
    return null;
  }
}

export interface SemanticFactHit {
  fact: VoiceMemoryFactRow;
  /** similarité cosinus ∈ [-1, 1], plus grand = plus proche. */
  score: number;
}

/**
 * Recherche sémantique bornée, isolation (tenant, principal) + vivacité +
 * confiance DANS la clause WHERE — un fait untrusted ou d'un autre
 * principal ne peut pas ressortir, même avec une similarité maximale.
 */
export function buildSemanticSearchQuery(
  db: Db,
  args: { tenantId: string; principalId: string; embeddingModel: string; embeddingDimension: number; vector: number[]; k: number },
) {
  const qv = sql`${vecLiteral(args.vector)}::vector`;
  return db
    .select({
      fact: voiceMemoryFacts,
      score: sql<number>`1 - (${voiceMemoryEmbeddings.embedding} <=> ${qv})`,
    })
    .from(voiceMemoryEmbeddings)
    .innerJoin(voiceMemoryFacts, eq(voiceMemoryEmbeddings.factId, voiceMemoryFacts.id))
    .where(
      and(
        eq(voiceMemoryEmbeddings.tenantId, args.tenantId),
        eq(voiceMemoryEmbeddings.principalId, args.principalId),
        eq(voiceMemoryFacts.tenantId, args.tenantId),
        eq(voiceMemoryFacts.principalId, args.principalId),
        isNull(voiceMemoryFacts.revokedAt),
        or(isNull(voiceMemoryFacts.expiresAt), gt(voiceMemoryFacts.expiresAt, new Date())),
        ne(voiceMemoryFacts.trust, "untrusted"),
        eq(voiceMemoryEmbeddings.embeddingModel, args.embeddingModel),
        eq(voiceMemoryEmbeddings.embeddingDimension, args.embeddingDimension),
      ),
    )
    .orderBy(sql`${voiceMemoryEmbeddings.embedding} <=> ${qv}`)
    .limit(args.k);
}

/** Exécute la recherche sémantique. `null` sur indisponibilité → fallback lexical. */
export async function searchSemanticFacts(
  args: { tenantId: string; principalId: string; vector: number[]; k: number; model?: string; dim?: number },
  deps: EmbedDeps = {},
): Promise<SemanticFactHit[] | null> {
  const db = deps.db ?? getDb();
  const cfg = deps.config ?? ragConfig();
  try {
    const rows = await buildSemanticSearchQuery(db, {
      tenantId: args.tenantId,
      principalId: args.principalId,
      embeddingModel: args.model ?? cfg.embedModel,
      embeddingDimension: args.dim ?? cfg.embedDim,
      vector: args.vector,
      k: args.k,
    });
    return rows.map((r) => ({ fact: r.fact as VoiceMemoryFactRow, score: Number(r.score) }));
  } catch {
    return null;
  }
}

/** Type de la ligne d'index, ré-exporté pour les tests. */
export type { VoiceMemoryEmbeddingRow };

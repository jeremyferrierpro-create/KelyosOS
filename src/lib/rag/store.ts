/**
 * Feature 007 (PHASE MOTEUR 22) — accès données du magasin vectoriel `rag_chunks`.
 *
 * **Isolation tenant portée DANS la requête** (ADR-0004 §3, FR-007/FR-008) : le
 * `tenant_id` (plus le modèle/dimension pour refuser le mélange de représentations,
 * FR-009) est une clause `WHERE`, jamais un filtre applicatif après coup. Les
 * opérations vectorielles (`<=>`, cast `::vector`) utilisent des fragments `sql`
 * Drizzle, comme la sonde pgvector du dépôt. `server-only` : jamais d'exécution
 * côté client ; le `tenantId` vient du contexte d'authentification serveur.
 * (La frontière serveur est portée par les handlers `route.ts` qui seuls
 * importent ce module — aucune consommation client possible.)
 */
import { and, eq, sql } from "drizzle-orm";
import { getDb, ragChunks, type RagChunk } from "@/lib/db";

type RagDb = ReturnType<typeof getDb>;

/** Sérialise un vecteur en littéral pgvector `[a,b,c]`. */
function vecLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

/**
 * Construit la requête de similarité cosinus tenant-filtrée (sans l'exécuter).
 * Exposée pour tester la **forme SQL** (clause tenant présente, paramètres liés).
 */
export function buildSearchQuery(
  db: RagDb,
  args: { tenantId: string; embeddingModel: string; embeddingDimension: number; vector: number[]; k: number },
) {
  const qv = sql`${vecLiteral(args.vector)}::vector`;
  return db
    .select({
      source: ragChunks.source,
      documentId: ragChunks.documentId,
      chunkIndex: ragChunks.chunkIndex,
      text: ragChunks.text,
      // score = similarité cosinus (1 - distance), plus grand = plus proche.
      score: sql<number>`1 - (embedding <=> ${qv})`,
    })
    .from(ragChunks)
    .where(
      and(
        eq(ragChunks.tenantId, args.tenantId),
        eq(ragChunks.embeddingModel, args.embeddingModel),
        eq(ragChunks.embeddingDimension, args.embeddingDimension),
      ),
    )
    .orderBy(sql`embedding <=> ${qv}`)
    .limit(args.k);
}

export async function searchSimilar(
  args: { tenantId: string; embeddingModel: string; embeddingDimension: number; vector: number[]; k: number },
  db: RagDb = getDb(),
): Promise<RetrievalHitRow[]> {
  const rows = await buildSearchQuery(db, args);
  return rows.map((r) => ({
    source: r.source,
    documentId: r.documentId,
    chunkIndex: r.chunkIndex,
    text: r.text,
    score: Number(r.score),
  }));
}

export interface RetrievalHitRow {
  source: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  score: number;
}

export interface UpsertRow {
  tenantId: string;
  documentId: string;
  source: string;
  chunkIndex: number;
  text: string;
  embedding: number[];
  embeddingModel: string;
  embeddingDimension: number;
}

/**
 * Upsert idempotent : une même (tenant, document, position) est mise à jour,
 * jamais dupliquée (contrainte `uq_rag_chunks_tenant_doc_index`, FR-006/SC-006).
 */
export async function upsertChunks(rows: UpsertRow[], db: RagDb = getDb()): Promise<void> {
  if (rows.length === 0) return;
  const values = rows.map((r) => ({
    tenantId: r.tenantId,
    documentId: r.documentId,
    source: r.source,
    chunkIndex: r.chunkIndex,
    text: r.text,
    embedding: sql`${vecLiteral(r.embedding)}::vector`,
    embeddingModel: r.embeddingModel,
    embeddingDimension: r.embeddingDimension,
    updatedAt: new Date(),
  }));
  await db
    .insert(ragChunks)
    .values(values)
    .onConflictDoUpdate({
      target: [ragChunks.tenantId, ragChunks.documentId, ragChunks.chunkIndex],
      set: {
        source: sql`excluded.source`,
        text: sql`excluded.text`,
        embedding: sql`excluded.embedding`,
        embeddingModel: sql`excluded.embedding_model`,
        embeddingDimension: sql`excluded.embedding_dimension`,
        updatedAt: sql`now()`,
      },
    });
}

/** Supprime tous les fragments d'un document pour le tenant donné (idempotence). */
export async function deleteDocument(tenantId: string, documentId: string, db: RagDb = getDb()): Promise<void> {
  await db.delete(ragChunks).where(and(eq(ragChunks.tenantId, tenantId), eq(ragChunks.documentId, documentId)));
}

/** Compte les fragments persistés d'un document (vérification de persistance réelle). */
export async function countDocumentChunks(
  tenantId: string,
  documentId: string,
  db: RagDb = getDb(),
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(ragChunks)
    .where(and(eq(ragChunks.tenantId, tenantId), eq(ragChunks.documentId, documentId)));
  return Number(row?.n ?? 0);
}

/** Modèle/dimension présents pour le tenant (détection d'incompatibilité, FR-009). */
export async function tenantEmbeddingSignature(
  tenantId: string,
  db: RagDb = getDb(),
): Promise<{ embeddingModel: string; embeddingDimension: number } | null> {
  const [row] = (await db
    .select({ embeddingModel: ragChunks.embeddingModel, embeddingDimension: ragChunks.embeddingDimension })
    .from(ragChunks)
    .where(eq(ragChunks.tenantId, tenantId))
    .limit(1)) as Pick<RagChunk, "embeddingModel" | "embeddingDimension">[];
  return row ? { embeddingModel: row.embeddingModel, embeddingDimension: row.embeddingDimension } : null;
}

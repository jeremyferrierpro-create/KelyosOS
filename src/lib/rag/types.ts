/**
 * Feature 007 (PHASE MOTEUR 22) — types du RAG gouverné.
 *
 * Erreurs **typées et machine** : elles ne propagent jamais de corps brut, de
 * secret, ni de contenu d'un autre tenant (principe IV). Le `tenant` n'est
 * jamais fourni par le client : il provient du contexte d'authentification
 * serveur (FR-001).
 */

/** Codes d'issue RAG (succès distingué des refus et indisponibilités). */
export type RagIssueCode =
  | "invalid_input" // texte absent/malformé
  | "empty" // contenu non exploitable après normalisation
  | "too_large" // dépassement de la limite d'ingestion
  | "dimension_mismatch" // vecteur de dimension ≠ configurée (FR-004)
  | "model_incompatible" // modèle/dimension incompatible en retrieval (FR-009)
  | "no_result" // recherche légitime sans résultat pertinent (honnête)
  | "store_unavailable" // base non configurée / inaccessible
  | "embedding_unavailable"; // provider Ollama injoignable

/** Erreur machine RAG — code + message court, jamais de fuite (IV). */
export class RagError extends Error {
  constructor(
    public readonly code: Exclude<RagIssueCode, "no_result">,
    message: string,
  ) {
    super(message);
    this.name = "RagError";
  }
}

/** Fragment déterministe d'un document, positionné (chunkIndex), avec provenance. */
export interface Chunk {
  chunkIndex: number;
  text: string;
  approxTokens: number;
}

/** Vecteur validé (dimension contrôlée contre la config avant usage — FR-004). */
export interface ValidatedEmbedding {
  vector: number[];
  dimension: number;
}

/** Ligne persistée dans `rag_chunks` (tenant obligatoire, jamais client). */
export interface RagChunkRow {
  tenantId: string;
  documentId: string;
  source: string;
  chunkIndex: number;
  text: string;
  embedding: number[];
  embeddingModel: string;
  embeddingDimension: number;
}

/** Passage récupéré, traçable et borné (aucun champ d'un autre tenant — FR-008). */
export interface RetrievalHit {
  source: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  /** Similarité cosinus (0..1, plus grand = plus proche). */
  score: number;
}

/** Résultat de retrieval : hits bornés, ou état « sans résultat » honnête. */
export interface RetrievalResult {
  hits: RetrievalHit[];
  /** `true` si la recherche a légitimement trouvé 0 passage pertinent. */
  empty: boolean;
}

/** Issue d'ingestion : succès réel (fragments persistés) ou refus/échec typé. */
export interface IngestResult {
  ok: true;
  documentId: string;
  chunksPersisted: number;
  embeddingModel: string;
  embeddingDimension: number;
}

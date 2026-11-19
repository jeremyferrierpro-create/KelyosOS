/**
 * specs/068 P2 (FR-004, T009) — score hybride du rappel de faits. PUR.
 *
 * Combine la similarité sémantique (cosinus pgvector, ∈ [-1,1]) et le score
 * lexical historique (nombre de termes significatifs concordants). Le poids
 * sémantique domine (0.6) mais un fort accord lexical reste visible ; un fait
 * n'est retenu que s'il franchit AU MOINS une des deux portes :
 *
 * - lexical : règle historique inchangée (≥2 termes si >1, sinon ≥1) ;
 * - sémantique : plancher anti-bruit SEMANTIC_MIN_SCORE.
 *
 * Quand l'index vectoriel est indisponible, tous les scores sémantiques
 * valent 0 → la combinaison est monotone en score lexical et le classement
 * est strictement identique à l'ancien comportement (fallback lexical,
 * SC implicite FR-004).
 */

/** Puits anti-bruit : sous ce cosinus, un hit purement sémantique est écarté. */
export const SEMANTIC_MIN_SCORE = 0.5;
/** Poids du canal sémantique dans le score combiné. */
export const SEMANTIC_WEIGHT = 0.6;

export interface HybridScoreInput {
  /** Nombre de termes significatifs concordants (score lexical historique). */
  lexicalScore: number;
  /** Nombre total de termes significatifs de la requête. */
  termCount: number;
  /** Seuil lexical historique (2 si >1 terme, sinon 1). */
  minLexical: number;
  /** Similarité cosinus du hit sémantique, 0 si absent/indisponible. */
  semanticScore: number;
}

/**
 * Score combiné ∈ [0,1], ou `null` si le candidat ne franchit ni la porte
 * lexicale ni la porte sémantique (hors rappel).
 */
export function hybridRecallScore(input: HybridScoreInput): number | null {
  const lexNorm = input.lexicalScore / Math.max(1, input.termCount);
  const lexOk = input.lexicalScore >= input.minLexical;
  const semOk = input.semanticScore >= SEMANTIC_MIN_SCORE;
  if (!lexOk && !semOk) return null;
  return SEMANTIC_WEIGHT * Math.max(0, input.semanticScore) + (1 - SEMANTIC_WEIGHT) * lexNorm;
}

export interface RecallCandidate<T> {
  fact: T;
  id: string;
  lexicalScore: number;
}

/**
 * Classement PUR du rappel : applique `hybridRecallScore` à chaque candidat,
 * écarte les `null`, trie par score décroissant puis par ordre d'entrée
 * (déterministe — à égalité, l'ordre `listFacts` = plus récent d'abord,
 * identique à l'héritage lexical). `limit` borne le résultat.
 */
export function rankRecallFacts<T>(
  candidates: RecallCandidate<T>[],
  opts: {
    termCount: number;
    minLexical: number;
    semanticScores: ReadonlyMap<string, number>;
    limit: number;
  },
): T[] {
  return candidates
    .map((c, idx) => ({
      fact: c.fact,
      idx,
      score: hybridRecallScore({
        lexicalScore: c.lexicalScore,
        termCount: opts.termCount,
        minLexical: opts.minLexical,
        semanticScore: opts.semanticScores.get(c.id) ?? 0,
      }),
    }))
    .filter((x): x is { fact: T; idx: number; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, opts.limit)
    .map((x) => x.fact);
}

import { describe, it, expect } from "vitest";
import { hybridRecallScore, rankRecallFacts, SEMANTIC_MIN_SCORE, SEMANTIC_WEIGHT } from "./memory-recall";

// specs/068 P2 (FR-004/T009) — le score hybride doit :
// - rester identique au lexical quand le sémantique est indisponible (sem=0) ;
// - ajouter les hits purement sémantiques au-dessus du plancher ;
// - exclure ce qui ne franchit ni l'une ni l'autre porte.
describe("memory-recall — score hybride", () => {
  it("sans signal sémantique, l'inclusion est exactement la règle lexicale historique", () => {
    // 3 termes, seuil 2 : 1 terme concordant → exclu, 2 → inclus.
    expect(
      hybridRecallScore({ lexicalScore: 1, termCount: 3, minLexical: 2, semanticScore: 0 }),
    ).toBeNull();
    expect(
      hybridRecallScore({ lexicalScore: 2, termCount: 3, minLexical: 2, semanticScore: 0 }),
    ).not.toBeNull();
  });

  it("le score sans sémantique est monotone en score lexical (fallback = ancien ordre)", () => {
    const a = hybridRecallScore({ lexicalScore: 1, termCount: 2, minLexical: 1, semanticScore: 0 })!;
    const b = hybridRecallScore({ lexicalScore: 2, termCount: 2, minLexical: 1, semanticScore: 0 })!;
    expect(b).toBeGreaterThan(a);
    expect(a).toBeCloseTo((1 - SEMANTIC_WEIGHT) * 0.5, 10);
  });

  it("un hit purement sémantique (lexique=0) est inclus au-dessus du plancher", () => {
    const s = hybridRecallScore({
      lexicalScore: 0, termCount: 3, minLexical: 2,
      semanticScore: SEMANTIC_MIN_SCORE + 0.01,
    });
    expect(s).not.toBeNull();
    expect(s!).toBeGreaterThan(SEMANTIC_WEIGHT * SEMANTIC_MIN_SCORE);
  });

  it("sous le plancher sémantique et sans lexical suffisant → exclu", () => {
    expect(
      hybridRecallScore({ lexicalScore: 0, termCount: 3, minLexical: 2, semanticScore: SEMANTIC_MIN_SCORE - 0.01 }),
    ).toBeNull();
  });

  it("le canal sémantique domine le canal lexical dans le score combiné", () => {
    // Même lexical, semantic 0.8 vs 0.5 → le 0.8 gagne.
    const low = hybridRecallScore({ lexicalScore: 2, termCount: 3, minLexical: 2, semanticScore: 0.5 })!;
    const high = hybridRecallScore({ lexicalScore: 2, termCount: 3, minLexical: 2, semanticScore: 0.8 })!;
    expect(high).toBeGreaterThan(low);
    const expectedHigh = SEMANTIC_WEIGHT * 0.8 + (1 - SEMANTIC_WEIGHT) * (2 / 3);
    expect(high).toBeCloseTo(expectedHigh, 10);
  });
});

describe("memory-recall — rankRecallFacts (classement pur)", () => {
  const f = (id: string) => ({ id, fact: `fait ${id}` });

  it("écarte les candidats sous les deux portes et borne par limit", () => {
    const out = rankRecallFacts(
      [
        { fact: f("a"), id: "a", lexicalScore: 2 },
        { fact: f("b"), id: "b", lexicalScore: 0 },
        { fact: f("c"), id: "c", lexicalScore: 1 },
      ],
      { termCount: 3, minLexical: 2, semanticScores: new Map(), limit: 10 },
    );
    expect(out.map((x) => x.id)).toEqual(["a"]);
  });

  it("un hit purement sémantique entre dans le classement et peut devancer le lexical", () => {
    const out = rankRecallFacts(
      [
        { fact: f("lex"), id: "lex", lexicalScore: 2 },   // lexNorm 2/3 → 0.4·0.667=0.267
        { fact: f("sem"), id: "sem", lexicalScore: 0 },   // sem 0.9 → 0.54
      ],
      {
        termCount: 3, minLexical: 2,
        semanticScores: new Map([["sem", 0.9]]),
        limit: 10,
      },
    );
    expect(out.map((x) => x.id)).toEqual(["sem", "lex"]);
  });

  it("à score égal, l'ordre d'entrée est conservé (déterministe, plus récent d'abord)", () => {
    const out = rankRecallFacts(
      [
        { fact: f("first"), id: "first", lexicalScore: 2 },
        { fact: f("second"), id: "second", lexicalScore: 2 },
      ],
      { termCount: 2, minLexical: 1, semanticScores: new Map(), limit: 10 },
    );
    expect(out.map((x) => x.id)).toEqual(["first", "second"]);
  });

  it("limit borne le résultat après tri", () => {
    const out = rankRecallFacts(
      [
        { fact: f("a"), id: "a", lexicalScore: 3 },
        { fact: f("b"), id: "b", lexicalScore: 2 },
        { fact: f("c"), id: "c", lexicalScore: 1 },
      ],
      { termCount: 3, minLexical: 1, semanticScores: new Map(), limit: 2 },
    );
    expect(out).toHaveLength(2);
    expect(out.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

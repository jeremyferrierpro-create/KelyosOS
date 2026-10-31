import { describe, it, expect } from "vitest";
import { chunk, normalize } from "./chunking";

const P = { chunkTokens: 10, chunkOverlapPct: 20 }; // target ~40 chars, overlap ~8 chars

const wordsOf = (t: string) => normalize(t).split(" ").filter(Boolean);

describe("rag/chunking", () => {
  it("normalize: NFC + plie les blancs + trim", () => {
    expect(normalize("  a \n\t b   c ")).toBe("a b c");
  });

  it("retourne [] pour vide / que des blancs", () => {
    expect(chunk("", P)).toEqual([]);
    expect(chunk("   \n\t  ", P)).toEqual([]);
  });

  it("un texte court = 1 fragment positionné à 0", () => {
    const out = chunk("bonjour le monde", P);
    expect(out).toHaveLength(1);
    expect(out[0].chunkIndex).toBe(0);
    expect(out[0].text).toBe("bonjour le monde");
  });

  it("est déterministe : même entrée → mêmes fragments", () => {
    const src = Array.from({ length: 200 }, (_, n) => `mot${n}`).join(" ");
    expect(chunk(src, P)).toEqual(chunk(src, P));
  });

  it("découpe un long texte en plusieurs fragments, index croissants", () => {
    const src = Array.from({ length: 200 }, (_, n) => `mot${n}`).join(" ");
    const out = chunk(src, P);
    expect(out.length).toBeGreaterThan(2);
    out.forEach((c, idx) => expect(c.chunkIndex).toBe(idx));
    out.forEach((c) => expect(c.text.length).toBeGreaterThan(0));
  });

  it("couvre tous les mots (la réunion des fragments ⊇ mots source)", () => {
    const src = Array.from({ length: 120 }, (_, n) => `w${n}`).join(" ");
    const covered = new Set(chunk(src, P).flatMap((c) => wordsOf(c.text)));
    for (const w of wordsOf(src)) expect(covered.has(w)).toBe(true);
  });

  it("avec recouvrement > 0, des fragments consécutifs partagent au moins un mot", () => {
    const src = Array.from({ length: 120 }, (_, n) => `w${n}`).join(" ");
    const out = chunk(src, { chunkTokens: 10, chunkOverlapPct: 40 });
    let sawOverlap = false;
    for (let i = 0; i + 1 < out.length; i++) {
      const a = new Set(wordsOf(out[i].text));
      if (wordsOf(out[i + 1].text).some((w) => a.has(w))) sawOverlap = true;
    }
    expect(sawOverlap).toBe(true);
  });

  it("ne boucle pas sur un mot unique surdimensionné", () => {
    const out = chunk("a".repeat(500), P);
    expect(out.length).toBeGreaterThan(0);
    expect(out[0].text.length).toBeGreaterThan(0);
  });
});

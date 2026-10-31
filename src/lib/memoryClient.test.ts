import { describe, it, expect } from "vitest";
import { parseMemoryRecallResponse, MemoryError, type MemoryEntryView } from "./memoryClient";

const env = (entries: unknown, empty?: boolean) => ({ ok: true, data: { entries, empty }, correlationId: "c" });
const validEntry = { ref: "abc", kind: "fact", tags: ["x"], text: "souvenir", score: 0.9, documentId: "d1", chunkIndex: 0 };

describe("memoryClient — parseMemoryRecallResponse (pur, fail-fermé)", () => {
  it("forme inattendue → MemoryError (jamais de rendu muet)", () => {
    expect(() => parseMemoryRecallResponse(null)).toThrow(MemoryError);
    expect(() => parseMemoryRecallResponse({ ok: false })).toThrow(MemoryError);
    expect(() => parseMemoryRecallResponse({ ok: true, data: {} })).toThrow(MemoryError);
  });

  it("projetle les entrées contractuelles", () => {
    const view = parseMemoryRecallResponse(env([validEntry]));
    expect(view.empty).toBe(false);
    expect(view.entries[0]).toMatchObject<Partial<MemoryEntryView>>({ kind: "fact", tags: ["x"], text: "souvenir", score: 0.9 });
  });

  it("kind HORS enum → retombe 'note' (aucune invention de métadonnée)", () => {
    const view = parseMemoryRecallResponse(env([{ ...validEntry, kind: "secret" }]));
    expect(view.entries[0].kind).toBe("note");
  });

  it("entrée malformée (score non numérique / text absent) → ÉCARTÉE", () => {
    const view = parseMemoryRecallResponse(env([
      { ...validEntry, score: "0.5" },
      { ...validEntry, text: undefined, documentId: "d2" },
      validEntry,
    ]));
    expect(view.entries).toHaveLength(1);
  });

  it("empty vrai si data.empty=true OU zéro entrée retenue", () => {
    expect(parseMemoryRecallResponse(env([], true)).empty).toBe(true);
    // entrées toutes malformées → empty malgré empty:false côté serveur (cohérence fail-fermée)
    const v = parseMemoryRecallResponse(env([{ kind: "fact" }], false));
    expect(v.entries).toHaveLength(0);
    expect(v.empty).toBe(true);
  });

  it("tags non-tableau → []; chunkIndex non entier → 0 (aucun crash)", () => {
    const view = parseMemoryRecallResponse(env([{ ...validEntry, tags: "oops", chunkIndex: 1.5 }]));
    expect(view.entries[0].tags).toEqual([]);
    expect(view.entries[0].chunkIndex).toBe(0);
  });
});

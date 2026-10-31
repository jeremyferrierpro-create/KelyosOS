import { describe, it, expect } from "vitest";
import {
  MEMORY_KINDS,
  MEMORY_SOURCE_PREFIX,
  MEMORY_MAX_CONTENT_BYTES,
  normalizeMemoryContent,
  deriveMemoryRef,
  sanitizeTag,
  sanitizeTags,
  isMemoryKind,
  encodeMemorySource,
  decodeMemorySource,
} from "./memory";

describe("memory (PUR) — empreinte de contenu = clé d'idempotence", () => {
  it("normalise : trim + effondrement des blancs", () => {
    expect(normalizeMemoryContent("  a \n\t b  ")).toBe("a b");
    expect(normalizeMemoryContent("   ")).toBe("");
  });

  it("deriveMemoryRef est DÉTERMINISTE (mêmes signaux normalisés → même ref)", () => {
    const r1 = deriveMemoryRef("le ciel est bleu");
    const r2 = deriveMemoryRef("  le   ciel  est  bleu  ");
    expect(r1).toBe(r2);
    expect(r1).toMatch(/^[0-9a-f]{12}$/);
  });

  it("deriveMemoryRef est SENSIBLE (contenu altéré → ref différent)", () => {
    expect(deriveMemoryRef("le ciel est bleu")).not.toBe(deriveMemoryRef("le ciel est vert"));
  });

  it("MEMORY_MAX_CONTENT_BYTES est une borne honnête et courte", () => {
    expect(MEMORY_MAX_CONTENT_BYTES).toBeLessThan(200_000); // #22 documents = 200 Ko
  });
});

describe("memory (PUR) — étiquettes assainies (déterminisme d'empreinte)", () => {
  it("sanitizeTag : minuscule, jeu sûr, borné, vide → ''", () => {
    expect(sanitizeTag("  Héllo Wörld!  ")).toBe("h-llo-w-rld");
    expect(sanitizeTag("")).toBe("");
    expect(sanitizeTag("a".repeat(50))).toHaveLength(24);
  });

  it("sanitizeTags : dédup + tri + cap 8", () => {
    const many = Array.from({ length: 20 }, (_, i) => `t${i}`);
    expect(sanitizeTags(many)).toHaveLength(8);
    expect(sanitizeTags(["b", "a", "b", "", "A"])).toEqual(["a", "b"]);
    expect(sanitizeTags(undefined)).toEqual([]);
  });

  it("isMemoryKind : ensemble fermé", () => {
    for (const k of MEMORY_KINDS) expect(isMemoryKind(k)).toBe(true);
    expect(isMemoryKind("secret")).toBe(false);
    expect(isMemoryKind(undefined)).toBe(false);
  });
});

describe("memory (PUR) — encode ↔ decode (ronde réversible, fail-soft)", () => {
  it("ronde : kind + tags restaurés, ref porté", () => {
    const ref = deriveMemoryRef("préférence : café sans sucre");
    const src = encodeMemorySource({ kind: "preference", ref, tags: ["cafe", "boisson"] });
    expect(src.startsWith(`${MEMORY_SOURCE_PREFIX}|`)).toBe(true);
    const back = decodeMemorySource(src);
    expect(back.kind).toBe("preference");
    expect(back.ref).toBe(ref);
    expect(back.tags).toEqual(["boisson", "cafe"]); // triés comme à l'encodage
  });

  it("source NON-mémoire (document usuel #22) → note / ref vide / tags vides (aucune invention)", () => {
    const back = decodeMemorySource("manuel-utilisateur.pdf");
    expect(back).toEqual({ kind: "note", ref: "", tags: [] });
  });

  it("kind inconnu dans un source mémoire → retombe note (jamais inventé)", () => {
    const back = decodeMemorySource(`${MEMORY_SOURCE_PREFIX}|kind=mystery|ref=abc123|tags=`);
    expect(back.kind).toBe("note");
    expect(back.ref).toBe("abc123");
  });

  it("encode reste borné (< 300) même avec le maximum de tags", () => {
    const src = encodeMemorySource({ kind: "episode", ref: deriveMemoryRef("x"), tags: Array.from({ length: 20 }, (_, i) => `tag${i}`) });
    expect(src.length).toBeLessThan(300);
  });
});

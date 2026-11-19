/**
 * specs/069 T019/T028 — le scan anti-secret : motifs connus détectés,
 * texte propre accepté. Borné et honnête : ce test verrouille les motifs
 * de la liste fermée, pas une promesse de détection exhaustive.
 */
import { describe, expect, it } from "vitest";

import { containsSecret, findSecretLike } from "./secrets";

describe("findSecretLike", () => {
  it("texte propre → null", () => {
    expect(findSecretLike("# CDC\n\nLe projet vise un site vitrine épuré.")).toBeNull();
    expect(containsSecret("Aucune credential ici, seulement du Markdown.")).toBe(false);
  });

  it.each([
    ["clé OpenAI-style", "token = sk-abc123def456ghi789jkl"],
    ["clé AWS", "aws AKIAIOSFODNN7EXAMPLE dans le texte"],
    ["bloc PEM", "-----BEGIN PRIVATE KEY-----\nMIIE…"],
    ["URL DB avec credentials", "DATABASE_URL=postgres://user:pass@host/db"],
    ["secret générique quoté", 'api_key: "supersecretvalue123"'],
  ])("détecte %s", (_label, content) => {
    expect(findSecretLike(content)).not.toBeNull();
    expect(containsSecret(content)).toBe(true);
  });

  it("renvoie motif + position, jamais la valeur", () => {
    const found = findSecretLike("prefix sk-abc123def456ghi789jkl suffix");
    expect(found?.pattern).toBe("openai-style-key");
    expect(found?.at).toBe(7);
    expect(JSON.stringify(found)).not.toContain("abc123def456");
  });
});

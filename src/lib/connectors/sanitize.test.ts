/**
 * Feature 025 — T004 : tests de l'assainissement (`sanitize.ts`, module PUR).
 *
 * Promesse figée : la clé ne survit à AUCUN chemin (data, message, trace) ; une borne
 * dépassée est une ERREUR, jamais une troncature muette ; l'URL sortante n'est jamais rendue.
 */
import { describe, it, expect } from "vitest";
import {
  assertNoSecret,
  boundBody,
  containsSecret,
  redactSecrets,
  sanitizeUpstreamError,
} from "./sanitize";

describe("redactSecrets", () => {
  it("caviarde TOUTES les occurrences de chaque secret", () => {
    const text = "Key1: abc123, Key2: xyz789, encore abc123";
    const redacted = redactSecrets(text, ["abc123", "xyz789"]);
    expect(redacted).not.toContain("abc123");
    expect(redacted).not.toContain("xyz789");
    expect(redacted.match(/\[REDACTED\]/g)).toHaveLength(3);
  });

  it("caviarde sans égard à la casse (la fuite n'est pas case-dépendante)", () => {
    const redacted = redactSecrets("cle = SK-SecRet-42", ["sk-secret-42"]);
    expect(redacted).not.toContain("SK-SecRet-42");
  });

  it("échappe les caractères regex spéciaux d'une clé", () => {
    const key = "a.*b+q(z)";
    const redacted = redactSecrets(`error with key ${key} here`, [key]);
    expect(redacted).not.toContain(key);
  });

  it("ne casse pas si le secret n'est pas présent", () => {
    // Mot-choice honnête : « secret » comme valeur de test serait caviardé DANS le mot
    // « secrets » — le caviardage est sous-chaîne par conception (une clé est toujours
    // traitée comme une sous-chaîne, où qu'elle surgisse). On teste donc avec une valeur
    // absente du texte.
    expect(redactSecrets("No secrets here", ["absent-42"])).toBe("No secrets here");
  });

  it("ignore les secrets vides (pas de [REDACTED] partout)", () => {
    expect(redactSecrets("intact", [""])).toBe("intact");
  });
});

describe("containsSecret / assertNoSecret (contrat § 4.10)", () => {
  it("détecte une valeur qui survit dans une charge utile JSON sérialisée", () => {
    const payload = JSON.stringify({ error: { detail: "key sk-live-999 exposed" } });
    expect(containsSecret(payload, ["sk-live-999"])).toBe(true);
    expect(() => assertNoSecret(payload, ["sk-live-999"])).toThrow(/secret/);
  });

  it("laisse passer un texte propre", () => {
    expect(containsSecret("réponse normale", ["sk-live-999"])).toBe(false);
    expect(() => assertNoSecret("réponse normale", ["sk-live-999"])).not.toThrow();
  });

  it("la détection est insensible à la casse", () => {
    expect(containsSecret("CLE = SK-LIVE-999", ["sk-live-999"])).toBe(true);
  });
});

describe("boundBody — borne de taille", () => {
  it("0 octet passe", () => {
    expect(boundBody(0, 1024).ok).toBe(true);
  });

  it("la borne exacte passe (≤ maxBytes)", () => {
    expect(boundBody(1024, 1024).ok).toBe(true);
  });

  it("un octet de trop = erreur typée, jamais une troncature", () => {
    const result = boundBody(1025, 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("upstream_too_large");
  });
});

describe("sanitizeUpstreamError", () => {
  it("préserve le statut et le motif, caviarde la clé et rature l'URL", () => {
    const result = sanitizeUpstreamError(
      500,
      "Error at https://api.example.com/v1?api_key=sk-live-42: bad",
      ["sk-live-42"],
    );
    expect(result.status).toBe(500);
    expect(result.body).not.toContain("sk-live-42");
    expect(result.body).not.toContain("https://");
    expect(result.body).toContain("[URL]");
  });

  it("un corps d'erreur propre garde son message lisible", () => {
    const result = sanitizeUpstreamError(403, "Forbidden: insufficient quota", []);
    expect(result.status).toBe(403);
    expect(result.body).toContain("Forbidden");
  });
});

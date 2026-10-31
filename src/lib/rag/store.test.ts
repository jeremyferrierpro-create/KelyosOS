import { describe, it, expect } from "vitest";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "@/lib/db/schema";
import { buildSearchQuery } from "./store";

// Connexion factice (neon ne se connecte pas à la construction ; toSQL() ne
// exécute rien). Sert uniquement à vérifier la FORME de la requête.
const db = drizzle(neon("postgres://u:p@host:5432/db"), { schema });
// Le db factice est structurellement équivalent à celui de `getDb()` ; on le
// branche au paramètre attendu pour tester uniquement la forme SQL produite.
type SearchDb = Parameters<typeof buildSearchQuery>[0];

describe("rag/store — isolation tenant EN requête", () => {
  const q = buildSearchQuery(db as unknown as SearchDb, {
    tenantId: "tenant-XYZ",
    embeddingModel: "nomic-embed-text",
    embeddingDimension: 768,
    vector: [0.1, 0.2],
    k: 5,
  }).toSQL();

  it("le SQL de recherche porte la clause tenant_id (filtre dans la requête)", () => {
    expect(q.sql).toMatch(/tenant_id/);
  });

  it("le SQL filtre aussi le modèle ET la dimension (refus de mélange, FR-009)", () => {
    expect(q.sql).toMatch(/embedding_model/);
    expect(q.sql).toMatch(/embedding_dimension/);
  });

  it("le SQL est ordonné par distance cosinus (<=>) et borné par LIMIT", () => {
    expect(q.sql).toMatch(/<=>/);
    expect(q.sql.toLowerCase()).toMatch(/limit/);
  });

  it("le tenant et le vecteur sont passés en PARAMÈTRES LIÉS, pas concaténés dans le SQL", () => {
    // le texte SQL ne doit jamais contenir la valeur du tenant en dur
    expect(q.sql).not.toContain("tenant-XYZ");
    expect(q.params).toContain("tenant-XYZ");
    expect(q.params).toContain("nomic-embed-text");
    expect(q.params).toContain(768);
    expect(q.params.some((p) => typeof p === "string" && p.startsWith("[") && p.endsWith("]"))).toBe(true);
  });
});

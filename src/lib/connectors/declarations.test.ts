/**
 * Feature 025 — T004 : tests de la table fermée (`declarations.ts`).
 *
 * Ce que ces tests figent : la table des 11 connecteurs, l'absence de toute opération
 * mutante, l'impossibilité structurelle d'une URL fournie par le client, le solde des
 * 11 clés orphelines, et les bornes déclarées du contrat § 3.
 */
import { describe, it, expect } from "vitest";
import {
  CONNECTORS,
  allowedHosts,
  connectorById,
  connectorPaidKeys,
  describeConnector,
  type ConnectorId,
} from "./declarations";

describe("declarations — table fermée (T002/T004)", () => {
  it("la table compte exactement les 12 connecteurs déclarés", () => {
    expect(Object.keys(CONNECTORS)).toHaveLength(12);
    const ids = Object.keys(CONNECTORS).sort();
    expect(ids).toEqual(
      [
        "design.figma",
        "image.pollinations",
        "llm.anthropic",
        "llm.gemini",
        "llm.groq",
        "llm.openai",
        "llm.openrouter",
        "llm.xai",
        "search.duckduckgo",
        "search.serpapi",
        "search.wikipedia",
        "weather.openmeteo",
      ].sort(),
    );
  });

  it("refuse un id forgé et un hôte hors liste", () => {
    expect(connectorById("llm.mon-fournisseur")).toBeNull();
    expect(connectorById("search.tavily")).toBeNull(); // écart consigné : absent de la table
    expect(allowedHosts()).not.toContain("evil.example.com");
    expect(allowedHosts()).toContain("api.openai.com");
  });

  it("aucune opération mutante : mode « read » partout, aucune op d'écriture déclarée", () => {
    for (const decl of Object.values(CONNECTORS)) {
      expect(decl.mode).toBe("read");
      for (const op of decl.ops) {
        expect(op.startsWith("write")).toBe(false);
        // Chaque op déclaré possède une forme de requête FIXÉE côté serveur.
        expect(decl.opSpecs[op]).toBeDefined();
        expect(decl.opSpecs[op].path.startsWith("/")).toBe(true);
      }
    }
  });

  it("aucune URL client possible : l'URL se construit depuis host + path déclarés seulement", () => {
    // Les déclarations ne contiennent aucun champ url/headers/body transmissible : la structure
    // d'une declaration n'expose que host, opSpecs (path/query/request figés) et auth (style).
    const decl = CONNECTORS["search.serpapi"];
    expect(Object.keys(decl)).not.toContain("url");
    expect(decl.auth.style).toBe("query"); // la clé part en query SERPAPI, jamais fournie
    expect(decl.host).toBe("serpapi.com");
  });

  it("les 11 clés orphelines sont soldées (6 consommées, 2 URI, 3 OAuth)", () => {
    const paid = connectorPaidKeys();
    expect(paid.consumed).toHaveLength(6);
    expect(paid.uri).toHaveLength(2);
    expect(paid.oauth).toHaveLength(3);
    expect(paid.consumed).toContain("SERPAPI_API_KEY");
    expect(paid.consumed).toContain("FIGMA_TOKEN");
    // Les 6 clés consommées sont exactement celles des connecteurs `operator` à clé (hors LLM produit).
    const consumed = Object.values(CONNECTORS)
      .filter((c) => c.kind === "operator" && c.keyName !== null)
      .map((c) => c.keyName as string)
      .sort();
    expect(consumed).toEqual([...paid.consumed].sort());
  });

  it("kind : 6 opérateurs, 6 produits ; produits sans clé obligatoire", () => {
    const operators = Object.values(CONNECTORS).filter((c) => c.kind === "operator");
    const products = Object.values(CONNECTORS).filter((c) => c.kind === "product");
    expect(operators).toHaveLength(6);
    expect(products).toHaveLength(6);
    for (const p of products) {
      if (p.id === "llm.openai" || p.id === "llm.anthropic") continue; // clés serveur, état « reserved »
      expect(p.keyName).toBeNull();
    }
  });

  it("bornes du contrat § 3 : q 1..400, num 1..10, prompt 1..4000, modèles en liste fermée", () => {
    const serp = CONNECTORS["search.serpapi"].opSpecs.search.params;
    expect(serp?.q).toMatchObject({ type: "text", required: true, min: 1, max: 400 });
    expect(serp?.num).toMatchObject({ type: "number", integer: true, min: 1, max: 10, default: 5 });
    const gemini = CONNECTORS["llm.gemini"].opSpecs.complete.params;
    expect(gemini?.prompt).toMatchObject({ min: 1, max: 4000 });
    // 08/11/2026 — liste figée sur ce que le fournisseur SERT (`/v1beta/models`, 50 modèles) : les deux
    // anciennes valeurs rendaient 404 « no longer available ».
    expect(gemini?.model).toMatchObject({ type: "enum", values: ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-flash-lite-latest"] });
    const groq = CONNECTORS["llm.groq"].opSpecs.complete.params;
    // 08/11/2026 — `llama-3.1-8b-instant` rendait 404 `model_not_found` ; la liste est celle servie.
    expect(groq?.model).toMatchObject({ type: "enum", values: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"] });
    const wiki = CONNECTORS["search.wikipedia"].opSpecs.search.params;
    expect(wiki?.lang).toMatchObject({ type: "enum", values: ["fr", "en"] });
  });

  it("describeConnector nomme label/kind/hôte — jamais une URL complète", () => {
    const s = describeConnector("llm.openai");
    expect(s).toContain("api.openai.com");
    expect(s).not.toContain("https://");
    expect(describeConnector("nope")).toBeNull();
  });

  it("delais et bornes sont déclarés partout (timeoutMs > 0, maxBytes borné)", () => {
    for (const decl of Object.values(CONNECTORS)) {
      expect(decl.timeoutMs).toBeGreaterThan(0);
      expect(decl.maxBytes).toBeGreaterThan(0);
      expect(decl.maxBytes).toBeLessThanOrEqual(8 * 1024 * 1024);
      const id = decl.id as ConnectorId;
      expect(connectorById(id)).toBe(decl);
    }
  });
});

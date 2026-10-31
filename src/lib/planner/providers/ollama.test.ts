import { describe, it, expect } from "vitest";
import { extractJson, createOllamaProvider, OllamaError } from "./ollama";
import type { PlannerConfig } from "../config";

const CFG: PlannerConfig = {
  ollamaUrl: "http://127.0.0.1:11434",
  genModel: "qwen3:1.7b",
  embedModel: "nomic-embed-text",
  maxSteps: 8,
  planTimeoutMs: 60000,
  stepTimeoutMs: 15000,
  missionTimeoutMs: 40000,
};

function res(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

describe("extractJson — tolérance de sortie modèle", () => {
  it("JSON direct", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });
  it("fence ```json```", () => {
    expect(extractJson('```json\n{"steps":[]}\n```')).toEqual({ steps: [] });
  });
  it("JSON noyé dans du texte", () => {
    expect(extractJson('Voici : {"steps":[{"id":"s1"}]} voilà')).toEqual({ steps: [{ id: "s1" }] });
  });
  it("vide / non-JSON → OllamaError(parse)", () => {
    expect(() => extractJson("")).toThrow(OllamaError);
    expect(() => extractJson("aucun json ici")).toThrow(OllamaError);
  });
});

describe("createOllamaProvider — contre fetch injecté (aucun réseau)", () => {
  it("generateJson lit message.content et parse", async () => {
    const p = createOllamaProvider({
      config: CFG,
      fetchImpl: async () => res(200, { message: { content: '{"steps":[{"id":"s1","tool":"system.info"}]}' } }),
    });
    const out = (await p.generateJson([{ role: "user", content: "x" }])) as { steps: unknown[] };
    expect(out.steps).toHaveLength(1);
  });

  it("embed renvoie le tableau de vecteurs attendu", async () => {
    const p = createOllamaProvider({
      config: CFG,
      fetchImpl: async () => res(200, { embeddings: [[0.1, 0.2, 0.3]] }),
    });
    const vecs = await p.embed(["un texte"]);
    expect(vecs).toEqual([[0.1, 0.2, 0.3]]);
  });

  it("embed incohérent (longueur) → bad_response", async () => {
    const p = createOllamaProvider({
      config: CFG,
      fetchImpl: async () => res(200, { embeddings: [] }),
    });
    await expect(p.embed(["a", "b"])).rejects.toBeInstanceOf(OllamaError);
  });

  it("fetch qui lève → unreachable", async () => {
    const p = createOllamaProvider({
      config: CFG,
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    await expect(p.generateJson([{ role: "user", content: "x" }])).rejects.toMatchObject({ code: "unreachable" });
  });

  it("HTTP non-2xx → bad_response", async () => {
    const p = createOllamaProvider({ config: CFG, fetchImpl: async () => res(500, {}) });
    await expect(p.generateJson([{ role: "user", content: "x" }])).rejects.toMatchObject({ code: "bad_response" });
  });
});

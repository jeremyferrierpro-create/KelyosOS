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
  roleModels: { converse: "qwen3:1.7b", tools: "qwen3:4b", code: "qwen2.5-coder:3b", doc: "lfm3:1.7b", design: "lfm3:1.7b" },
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

  it("generateText rend texte + modèle du rôle converse", async () => {
    const seen: string[] = [];
    const p = createOllamaProvider({
      config: CFG,
      fetchImpl: (async (input: string, init?: RequestInit) => {
        seen.push(String(JSON.parse(String(init?.body ?? "{}")).model));
        return res(200, { message: { content: "Bonjour, comment puis-je aider ?" } });
      }) as typeof fetch,
    });
    const out = await p.generateText([{ role: "user", content: "bonjour" }], { role: "converse" });
    expect(out.text).toContain("Bonjour");
    expect(out.model).toBe("qwen3:1.7b");
    expect(seen).toEqual(["qwen3:1.7b"]);
  });

  it("generateText refuse un modèle hors liste et prend le rôle tools", async () => {
    const seen: string[] = [];
    const p = createOllamaProvider({
      config: CFG,
      fetchImpl: (async (input: string, init?: RequestInit) => {
        seen.push(String(JSON.parse(String(init?.body ?? "{}")).model));
        return res(200, { message: { content: "ok" } });
      }) as typeof fetch,
    });
    const out = await p.generateText([{ role: "user", content: "x" }], { role: "tools", model: "evil:model" });
    expect(out.model).toBe("qwen3:4b");
    expect(seen).toEqual(["qwen3:4b"]);
  });

  it("streamText lit aussi la dernière ligne sans saut et s'arrête au done", async () => {
    const provider = createOllamaProvider({ config: CFG, fetchImpl: async () => new Response(
      '{"message":{"content":"Bonjour "}}\n{"message":{"content":"vous"},"done":true}',
    ) });
    const chunks: string[] = [];
    for await (const chunk of provider.streamText!([])) chunks.push(chunk);
    expect(chunks.join("")).toBe("Bonjour vous");
  });

  it("streamText propage l'annulation du tour au transport", async () => {
    const outer = new AbortController();
    let received: AbortSignal | undefined;
    const provider = createOllamaProvider({ config: CFG, fetchImpl: async (_input, init) => {
      received = init?.signal as AbortSignal;
      return new Response('{"message":{"content":"Bonjour"}}\n');
    } });
    const stream = provider.streamText!([], { signal: outer.signal });
    expect((await stream.next()).value).toBe("Bonjour");
    outer.abort();
    expect(received?.aborted).toBe(true);
    await stream.return({ text: "", model: "" });
  });
});

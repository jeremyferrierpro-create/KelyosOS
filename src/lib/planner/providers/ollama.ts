/**
 * Feature 006 (PHASE MOTEUR 19) — fournisseur d'inférence LOCAL (Ollama).
 *
 * Brique de service **hors noyau** (ADR-0001) : le noyau n'appelle jamais un
 * LLM. Ce fournisseur expose génération structurée + embeddings derrière une
 * interface minimale, via `fetch` natif (aucune dépendance npm ajoutée). Le
 * `fetchImpl` est **injectable** pour unit-tester sans réseau (principe V).
 *
 * Résout la référence de preuve historiquement fantôme de `local-llm` (#19)
 * (`.../providers/ollama.ts`) par une implémentation réellement présente.
 */
import { plannerConfig, modelForRole, type OllamaModelRole } from "../config";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface OllamaProvider {
  /** Génère une sortie **JSON** (format=json) ; renvoie l'objet parsé ou lève. */
  generateJson(messages: ChatMessage[], opts?: { timeoutMs?: number; role?: OllamaModelRole; model?: string }): Promise<unknown>;
  /** Génère du **texte libre** (conversation Q/R) ; renvoie le texte brut.
   *  `maxChars`/`numPredict` (specs/069) bornent une génération longue —
   *  défauts historiques : 2000 caractères, 150 tokens. */
  generateText(messages: ChatMessage[], opts?: { timeoutMs?: number; role?: OllamaModelRole; model?: string; maxChars?: number; numPredict?: number }): Promise<{ text: string; model: string }>;
  /** Diffusion token par token (stream Ollama) — chaque fragment de contenu est rendu tel quel. Optionnel : les mocks/tests peuvent l'omettre. */
  streamText?(messages: ChatMessage[], opts?: { timeoutMs?: number; role?: OllamaModelRole; model?: string; signal?: AbortSignal }): AsyncGenerator<string, { text: string; model: string }, void>;
  /** Renvoie les vecteurs d'embedding pour chaque texte (dimension du modèle). */
  embed(texts: string[], opts?: { timeoutMs?: number }): Promise<number[][]>;
}

/** Erreur machine du fournisseur (ne propage ni corps brut ni secret). */
export class OllamaError extends Error {
  constructor(public readonly code: "unreachable" | "timeout" | "bad_response" | "parse", message: string) {
    super(message);
    this.name = "OllamaError";
  }
}

/** Extrait le premier objet/array JSON d'une réponse modèle (tolère fences/texte). */
export function extractJson(raw: string): unknown {
  const text = raw.trim();
  if (!text) throw new OllamaError("parse", "Sortie vide.");
  // 1) tentative directe
  try {
    return JSON.parse(text);
  } catch {
    /* continue */
  }
  // 2) retirer les fences ```json ... ```
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      /* continue */
    }
  }
  // 3) premier bloc { ... } ou [ ... ] équilibré
  const start = text.search(/[{[]/);
  if (start >= 0) {
    const open = text[start];
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      if (text[i] === open) depth++;
      else if (text[i] === close) {
        depth--;
        if (depth === 0) {
          const slice = text.slice(start, i + 1);
          try {
            return JSON.parse(slice);
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new OllamaError("parse", "Sortie du modèle non parseable en JSON.");
}

function timeoutSignal(ms: number, outer?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onOuter = () => controller.abort();
  if (outer?.aborted) controller.abort();
  else if (outer) outer.addEventListener("abort", onOuter, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (outer) outer.removeEventListener("abort", onOuter);
    },
  };
}

/** Fabrique un fournisseur branché sur l'hôte/modèles D6 (surchargeable pour tests). */
export function createOllamaProvider(deps?: { fetchImpl?: FetchLike; config?: ReturnType<typeof plannerConfig> }): OllamaProvider {
  const cfg = deps?.config ?? plannerConfig();
  const doFetch: FetchLike = deps?.fetchImpl ?? ((input, init) => fetch(input, init));

  async function postJson(path: string, body: unknown, timeoutMs: number): Promise<unknown> {
    const { signal, cleanup } = timeoutSignal(timeoutMs);
    let res: Response;
    try {
      res = await doFetch(`${cfg.ollamaUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      throw new OllamaError(signal.aborted ? "timeout" : "unreachable", "Service local injoignable.");
    } finally {
      cleanup();
    }
    if (!res.ok) throw new OllamaError("bad_response", `Réponse HTTP ${res.status}.`);
    return res.json().catch(() => {
      throw new OllamaError("bad_response", "Réponse non-JSON du service local.");
    });
  }

  /** Modèle effectif : surcharge explicite (validée) > rôle > genModel. */
  function effectiveModel(opts?: { role?: OllamaModelRole; model?: string }): string {
    const explicit = opts?.model?.trim();
    if (explicit && (["lfm3:1.7b", "lfm2.5:8b", "lfm2.5:24b", "hf.co/LiquidAI/LFM3-VL-2B-GGUF", "hf.co/LiquidAI/LFM3-Audio-2B-GGUF", "hf.co/LiquidAI/LFM3-Omni-2B-GGUF", "gemma4:e2b", "qwen3:4b", "qwen2.5-coder:3b", "qwen3:1.7b"] as readonly string[]).includes(explicit)) return explicit;
    return modelForRole(opts?.role ?? "tools", cfg);
  }

  return {
    async generateJson(messages, opts) {
      const model = effectiveModel(opts);
      const data = (await postJson(
        "/api/chat",
        { model, stream: false, think: false, format: "json", messages },
        opts?.timeoutMs ?? cfg.planTimeoutMs,
      )) as { message?: { content?: string }; content?: string };
      const content = data?.message?.content ?? data?.content;
      if (typeof content !== "string") throw new OllamaError("bad_response", "Contenu de chat absent.");
      return extractJson(content);
    },

    async generateText(messages, opts) {
      const model = effectiveModel(opts);
      const maxChars = opts?.maxChars ?? 2000;
      const numPredict = opts?.numPredict ?? 150;
      const data = (await postJson(
        "/api/chat",
        { model, stream: false, think: false, messages, options: { num_predict: numPredict } },
        opts?.timeoutMs ?? cfg.planTimeoutMs,
      )) as { message?: { content?: string }; content?: string };
      const content = (data?.message?.content ?? data?.content ?? "").trim();
      if (!content) throw new OllamaError("bad_response", "Contenu de chat absent.");
      return { text: content.slice(0, maxChars), model };
    },

    async *streamText(messages, opts) {
      const model = effectiveModel(opts);
      const { signal, cleanup } = timeoutSignal(opts?.timeoutMs ?? cfg.planTimeoutMs, opts?.signal);
      let res: Response;
      try {
        res = await doFetch(`${cfg.ollamaUrl}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model, stream: true, think: false, messages, options: { num_predict: 150 } }),
          signal,
        });
      } catch {
        cleanup();
        throw new OllamaError(signal.aborted ? "timeout" : "unreachable", "Service local injoignable.");
      }
      if (!res.ok || !res.body) {
        cleanup();
        throw new OllamaError("bad_response", `Réponse HTTP ${res.status}.`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let full = "";
      try {
        reading: for (;;) {
          signal.throwIfAborted();
          const { done, value } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          if (done && buffer.trim()) buffer += "\n";
          if (buffer.length > 64_000) throw new OllamaError("bad_response", "Fragment de réponse trop long.");
          let nl: number;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            let chunk: { message?: { content?: unknown }; done?: boolean; error?: unknown };
            try {
              chunk = JSON.parse(line);
            } catch {
              throw new OllamaError("bad_response", "Flux de réponse illisible.");
            }
            if (!chunk || typeof chunk !== "object" || chunk.error) {
              throw new OllamaError("bad_response", "Le modèle a interrompu la réponse.");
            }
            const delta = typeof chunk.message?.content === "string" ? chunk.message.content.slice(0, 2000 - full.length) : "";
            if (delta) {
              full += delta;
              yield delta;
            }
            if (chunk.done || full.length >= 2000) break reading;
          }
          if (done) break;
        }
      } finally {
        cleanup();
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      if (!full.trim()) throw new OllamaError("bad_response", "Contenu de chat absent.");
      return { text: full.slice(0, 2000), model };
    },

    async embed(texts, opts) {
      const data = (await postJson(
        "/api/embed",
        { model: cfg.embedModel, input: texts },
        opts?.timeoutMs ?? 30_000,
      )) as { embeddings?: number[][] };
      const vecs = data?.embeddings;
      if (!Array.isArray(vecs) || vecs.length !== texts.length) {
        throw new OllamaError("bad_response", "Embeddings absents ou de longueur incohérente.");
      }
      return vecs;
    },
  };
}

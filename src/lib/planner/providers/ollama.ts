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
import { plannerConfig } from "../config";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface OllamaProvider {
  /** Génère une sortie **JSON** (format=json) ; renvoie l'objet parsé ou lève. */
  generateJson(messages: ChatMessage[], opts?: { timeoutMs?: number }): Promise<unknown>;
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
  if (outer) outer.addEventListener("abort", onOuter, { once: true });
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

  return {
    async generateJson(messages, opts) {
      const data = (await postJson(
        "/api/chat",
        { model: cfg.genModel, stream: false, think: false, format: "json", messages },
        opts?.timeoutMs ?? cfg.planTimeoutMs,
      )) as { message?: { content?: string }; content?: string };
      const content = data?.message?.content ?? data?.content;
      if (typeof content !== "string") throw new OllamaError("bad_response", "Contenu de chat absent.");
      return extractJson(content);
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

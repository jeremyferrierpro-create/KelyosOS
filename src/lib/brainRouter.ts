/**
 * Phase 2 - Brain Router
 *
 * Route les demandes de cerveau vers la meilleure source disponible:
 * 1. Ollama (priorité) → /api/brain/ollama
 * 2. OpenRouter (fallback) → /api/chat
 * 3. Simulation (dernier repli) → simEngine
 */

import { AGENTS } from "./agents";
import type { AgentId } from "./types";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface BrainRequest {
  system: string;
  prompt: string;
  history?: ChatMessage[];
  role?: "converse" | "tools" | "code";
  explicitModel?: string;
}

export interface BrainResponse {
  text: string;
  model: string;
  source: "ollama" | "openrouter" | "simulation";
  fallbackUsed: boolean;
}

export class BrainError extends Error {
  constructor(
    public readonly code: "ollama_unavailable" | "openrouter_unavailable" | "all_unavailable",
    message: string
  ) {
    super(message);
    this.name = "BrainError";
  }
}

/**
 * Tente d'appeler le Brain Ollama gouverné.
 */
async function tryOllama(request: BrainRequest): Promise<BrainResponse> {
  try {
    const res = await fetch("/api/brain/ollama", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        system: request.system,
        prompt: request.prompt,
        history: request.history || [],
        model: request.explicitModel,
        role: request.role || "converse",
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new BrainError("ollama_unavailable", data?.error || `Ollama failed: ${res.status}`);
    }

    const data = await res.json();
    return {
      text: data.text,
      model: data.model,
      source: "ollama" as const,
      fallbackUsed: false,
    };
  } catch (e) {
    if (e instanceof BrainError) throw e;
    throw new BrainError("ollama_unavailable", `Ollama unreachable: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Tente d'appeler OpenRouter via le proxy gouverné.
 */
async function tryOpenRouter(request: BrainRequest): Promise<BrainResponse> {
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        provider: "openrouter",
        model: "anthropic/claude-3.5-sonnet",
        system: request.system,
        prompt: request.prompt,
        history: request.history || [],
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new BrainError("openrouter_unavailable", data?.error || `OpenRouter failed: ${res.status}`);
    }

    const data = await res.json();
    return {
      text: data.text || "",
      model: data.model || "claude-3.5-sonnet",
      source: "openrouter" as const,
      fallbackUsed: true,
    };
  } catch (e) {
    if (e instanceof BrainError) throw e;
    throw new BrainError("openrouter_unavailable", `OpenRouter unreachable: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Dernier repli: simulation déterministe.
 */
async function fallbackSimulation(request: BrainRequest): Promise<BrainResponse> {
  // Import dynamique pour éviter la dépendance circulaire brainRouter ↔ simEngine
  const { simulateOutput } = await import("./simEngine");

  // Déterminer l'agent basé sur le prompt (heuristique simple)
  const agentId = Object.keys(AGENTS)[0] as AgentId; // Atlas par défaut
  const simulated = simulateOutput(agentId, request.prompt);

  return {
    text: simulated,
    model: "simulated",
    source: "simulation" as const,
    fallbackUsed: true,
  };
}

/**
 * Route la demande vers la meilleure source disponible.
 */
export async function routeBrain(request: BrainRequest): Promise<BrainResponse> {
  // Priorité 1: Ollama
  try {
    const ollamaResponse = await tryOllama(request);
    console.log(`[Brain] Using Ollama (${ollamaResponse.model})`);
    return ollamaResponse;
  } catch (e) {
    if (!(e instanceof BrainError)) throw e;
    console.log(`[Brain] Ollama unavailable: ${e.message}`);
  }

  // Priorité 2: OpenRouter
  try {
    const openrouterResponse = await tryOpenRouter(request);
    console.log(`[Brain] Using OpenRouter (${openrouterResponse.model})`);
    return openrouterResponse;
  } catch (e) {
    if (!(e instanceof BrainError)) throw e;
    console.log(`[Brain] OpenRouter unavailable: ${e.message}`);
  }

  // Priorité 3: Simulation
  console.log("[Brain] Falling back to simulation");
  return fallbackSimulation(request);
}

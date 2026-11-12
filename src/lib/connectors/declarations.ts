/**
 * Feature 025 — table FERMÉE des connecteurs (module PUR, sans I/O).
 *
 * T002 : les 11 connecteurs du plan § 3, avec hôtes, opérations, formes de requête, clés,
 * délais et bornes. Aucun hôte, chemin, méthode ou en-tête ne vient du client
 * (FR-002, FR-009, D2). Écart consigné : `search.tavily` n'est PAS dans la table — le
 * contrat (source unique) compte 11 connecteurs sans lui ; la clé TAVILY_API_KEY reste
 * non soldée ici et le chemin de recherche est couvert par duckduckgo + wikipedia.
 */

export type ConnectorId =
  | "search.serpapi"
  | "llm.gemini"
  | "llm.groq"
  | "llm.openrouter"
  | "llm.xai"
  | "design.figma"
  | "llm.openai"
  | "llm.anthropic"
  | "search.duckduckgo"
  | "search.wikipedia"
  | "image.pollinations"
  | "weather.openmeteo";

/** Bornes d'un paramètre déclaré — un hors-borne est un refus, jamais une troncature. */
export interface ParamSpec {
  type: "text" | "number" | "enum";
  required?: boolean;
  default?: string | number;
  /** text : longueur UTF‑8 ; number : borne basse. */
  min?: number;
  /** text : longueur UTF‑8 ; number : borne haute. */
  max?: number;
  integer?: boolean;
  /** enum : valeurs autorisées (liste fermée du contrat § 3). */
  values?: readonly string[];
}

/**
 * Forme de requête d'une opération — FIXÉE ici, serveur only. Le client ne fournit
 * JAMAIS url/host/method/headers/body (`400 invalid_request`, contrat § 2).
 */
export type RequestBuilder =
  | { style: "jsonPost"; fields: readonly string[] }
  | { style: "anthropicMessage"; fields: readonly string[] }
  | { style: "geminiGenerate"; fields: readonly string[] }
  | { style: "plainGet" };

export interface OpSpec {
  /** Chemin sous le hôte déclaré ; `{param}` = paramètre déclaré substitué. */
  path: string;
  /** Clés de `params` envoyées en query string (le reste va au corps selon `request`). */
  query: readonly string[];
  request: RequestBuilder;
  /** Paramètres lus et leurs bornes (contrat § 3). Clés inconnues : ignorées. */
  params?: Record<string, ParamSpec>;
  /** En-tête User‑Agent figé (usage public connu : ddg/wikipedia le demandent). */
  userAgent?: string;
  /** Seule sortie BINAIRE tolérée (contrat T015 — image) ; rendue en data URL, bornée. */
  binary?: boolean;
}

export type AuthStyle =
  | { style: "none" }
  | { style: "bearer" }
  | { style: "header"; header: string }
  | { style: "query"; param: string };

export interface ConnectorDeclaration {
  id: ConnectorId;
  kind: "operator" | "product";
  label: string;
  host: string;
  /** Opérations déclarées — lecture seule en v1 (`mode: "read"` partout). */
  ops: readonly string[];
  /** Forme de requête figée par opération ; la table fermée en fournit une pour chaque `op`. */
  opSpecs: Record<string, OpSpec>;
  auth: AuthStyle;
  keyName: string | null;
  timeoutMs: number;
  maxBytes: number;
  mode: "read";
}

/** Bornes communes aux complétions LLM « produit » (contrat § 3). */
const COMPLETE_PARAMS: Record<string, ParamSpec> = {
  system: { type: "text", default: "", max: 4000 },
  prompt: { type: "text", required: true, min: 1, max: 4000 },
};

export const CONNECTORS: Record<ConnectorId, ConnectorDeclaration> = {
  "search.serpapi": {
    id: "search.serpapi",
    kind: "operator",
    label: "Recherche web (SerpAPI)",
    host: "serpapi.com",
    ops: ["search"],
    opSpecs: {
      search: {
        path: "/search.json",
        query: ["q", "num"],
        request: { style: "plainGet" },
        params: {
          q: { type: "text", required: true, min: 1, max: 400 },
          num: { type: "number", integer: true, min: 1, max: 10, default: 5 },
        },
      },
    },
    auth: { style: "query", param: "api_key" },
    keyName: "SERPAPI_API_KEY",
    timeoutMs: 8000,
    maxBytes: 256 * 1024,
    mode: "read",
  },
  "llm.gemini": {
    id: "llm.gemini",
    kind: "operator",
    label: "Complétion (Gemini)",
    host: "generativelanguage.googleapis.com",
    ops: ["models", "complete"],
    opSpecs: {
      models: {
        path: "/v1beta/models",
        query: [],
        request: { style: "plainGet" },
      },
      complete: {
        path: "/v1beta/models/{model}:generateContent",
        query: [],
        request: { style: "geminiGenerate", fields: ["prompt", "system"] },
        params: {
          prompt: { type: "text", required: true, min: 1, max: 4000 },
          // 08/11/2026 — la liste précédente était PÉRIMÉE : `gemini-2.0-flash` et `gemini-1.5-flash` rendent
          // **404 « no longer available »** chez le fournisseur. Les valeurs ci-dessous sont lues de
          // `/v1beta/models` le 08/11 (50 modèles servis) et figées : un modèle hors liste est un refus
          // **avant l'appel**, pas un 404 découvert en production.
          // Mesure du 08/11/2026 (appels réels) : `gemini-flash-latest` est **servi mais ne répond pas**
          // (délai dépassé à 60 s, deux fois) ; `gemini-2.5-flash-lite` répond en **739 ms** et
          // `gemini-2.5-flash` en **2012 ms**. Le défaut est donc le plus rapide qui RÉPOND.
          model: {
            type: "enum",
            default: "gemini-2.5-flash-lite",
            values: ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-flash-lite-latest"],
          },
          system: { type: "text", default: "", max: 4000 },
        },
      },
    },
    auth: { style: "header", header: "x-goog-api-key" },
    keyName: "GEMINI_API_KEY",
    timeoutMs: 20000,
    maxBytes: 512 * 1024,
    mode: "read",
  },
  "llm.groq": {
    id: "llm.groq",
    kind: "operator",
    label: "Groq",
    host: "api.groq.com",
    ops: ["models", "complete"],
    opSpecs: {
      models: {
        path: "/openai/v1/models",
        query: [],
        request: { style: "plainGet" },
      },
      complete: {
        path: "/openai/v1/chat/completions",
        query: [],
        request: { style: "jsonPost", fields: ["model", "system", "prompt"] },
        params: {
          prompt: { type: "text", required: true, min: 1, max: 4000 },
          // 08/11/2026 — `llama-3.1-8b-instant` rend **404 `model_not_found`** chez Groq. Les valeurs
          // ci-dessous sont lues de `/openai/v1/models` le 08/11 (11 modèles servis) et figées.
          model: {
            type: "enum",
            default: "openai/gpt-oss-120b",
            values: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
          },
          system: { type: "text", default: "", max: 4000 },
        },
      },
    },
    auth: { style: "bearer" },
    keyName: "GROQ_API_KEY",
    timeoutMs: 20000,
    maxBytes: 512 * 1024,
    mode: "read",
  },
  "llm.openrouter": {
    id: "llm.openrouter",
    kind: "operator",
    label: "OpenRouter",
    host: "openrouter.ai",
    ops: ["models"],
    opSpecs: {
      models: {
        path: "/api/v1/models",
        query: [],
        request: { style: "plainGet" },
      },
    },
    auth: { style: "bearer" },
    keyName: "OPENROUTER_API_KEY",
    timeoutMs: 12000,
    // Borne mesurée à l'exécution (2026-11-01, preuve live P061) : le catalogue complet dépasse
    // 512 KiB (413 mesuré sur la réponse réelle). 8 MiB = la borne haute déjà admise pour
    // une réponse binaire (`image.pollinations`) ; la borne tient, le corps partiel ne sort jamais.
    maxBytes: 8 * 1024 * 1024,
    mode: "read",
  },
  "llm.xai": {
    id: "llm.xai",
    kind: "operator",
    label: "xAI (Grok)",
    host: "api.x.ai",
    ops: ["models"],
    opSpecs: {
      models: {
        path: "/v1/models",
        query: [],
        request: { style: "plainGet" },
      },
    },
    auth: { style: "bearer" },
    keyName: "XAI_API_KEY",
    timeoutMs: 12000,
    maxBytes: 512 * 1024,
    mode: "read",
  },
  "design.figma": {
    id: "design.figma",
    kind: "operator",
    label: "Figma",
    host: "api.figma.com",
    ops: ["me"],
    opSpecs: {
      me: {
        path: "/v1/me",
        query: [],
        request: { style: "plainGet" },
      },
    },
    auth: { style: "bearer" },
    keyName: "FIGMA_TOKEN",
    timeoutMs: 10000,
    maxBytes: 256 * 1024,
    mode: "read",
  },
  "llm.openai": {
    id: "llm.openai",
    kind: "product",
    label: "Assistant (OpenAI)",
    host: "api.openai.com",
    ops: ["complete"],
    opSpecs: {
      complete: {
        path: "/v1/chat/completions",
        query: [],
        request: { style: "jsonPost", fields: ["model", "system", "prompt", "history"] },
        params: COMPLETE_PARAMS,
      },
    },
    auth: { style: "bearer" },
    keyName: "OPENAI_API_KEY",
    timeoutMs: 30000,
    maxBytes: 512 * 1024,
    mode: "read",
  },
  "llm.anthropic": {
    id: "llm.anthropic",
    kind: "product",
    label: "Assistant (Anthropic)",
    host: "api.anthropic.com",
    ops: ["complete"],
    opSpecs: {
      complete: {
        path: "/v1/messages",
        query: [],
        request: { style: "anthropicMessage", fields: ["model", "system", "prompt", "history"] },
        params: COMPLETE_PARAMS,
      },
    },
    auth: { style: "header", header: "x-api-key" },
    keyName: "ANTHROPIC_API_KEY",
    timeoutMs: 30000,
    maxBytes: 512 * 1024,
    mode: "read",
  },
  "search.duckduckgo": {
    id: "search.duckduckgo",
    kind: "product",
    label: "Recherche instantanée (DuckDuckGo)",
    host: "api.duckduckgo.com",
    ops: ["search"],
    opSpecs: {
      search: {
        path: "/",
        query: ["q"],
        request: { style: "plainGet" },
        params: { q: { type: "text", required: true, min: 1, max: 400 } },
        userAgent: "KelyosOS/1.0 (+https://github.com/skmdroid/aria)",
      },
    },
    auth: { style: "none" },
    keyName: null,
    timeoutMs: 8000,
    maxBytes: 256 * 1024,
    mode: "read",
  },
  "search.wikipedia": {
    id: "search.wikipedia",
    kind: "product",
    label: "Recherche documentaire (Wikipedia)",
    host: "fr.wikipedia.org",
    ops: ["search"],
    opSpecs: {
      search: {
        path: "/w/api.php",
        // `q` est porté sur le fil par `wireNames` du passerelle (srsearch) ; `lang` choisit l'hôte…
        // écart consigné : l'hôte est FIXE (`fr.wikipedia.org`) — le paramètre `lang` déclaré au
        // contrat n'est pas encore câblé en v1, la requête part toujours sur l'hôte déclaré.
        query: ["q"],
        request: { style: "plainGet" },
        params: {
          q: { type: "text", required: true, min: 1, max: 400 },
          lang: { type: "enum", default: "fr", values: ["fr", "en"] },
        },
        userAgent: "KelyosOS/1.0 (+https://github.com/skmdroid/aria)",
      },
    },
    auth: { style: "none" },
    keyName: null,
    timeoutMs: 8000,
    maxBytes: 256 * 1024,
    mode: "read",
  },
  "image.pollinations": {
    id: "image.pollinations",
    kind: "product",
    label: "Génération d'images (Pollinations)",
    host: "image.pollinations.ai",
    ops: ["generate"],
    opSpecs: {
      generate: {
        path: "/prompt/{prompt}",
        query: ["width", "height", "seed"],
        request: { style: "plainGet" },
        binary: true,
        params: {
          prompt: { type: "text", required: true, min: 1, max: 300 },
          width: { type: "number", integer: true, min: 64, max: 1024, default: 512 },
          height: { type: "number", integer: true, min: 64, max: 1024, default: 512 },
          seed: { type: "text", default: "1", max: 32 },
        },
      },
    },
    auth: { style: "none" },
    keyName: null,
    timeoutMs: 30000,
    maxBytes: 8 * 1024 * 1024,
    mode: "read",
  },
  "weather.openmeteo": {
    id: "weather.openmeteo",
    kind: "product",
    label: "Météo (Open-Meteo)",
    host: "api.open-meteo.com",
    ops: ["forecast"],
    opSpecs: {
      forecast: {
        path: "/v1/forecast",
        query: ["latitude", "longitude", "current", "timezone"],
        request: { style: "plainGet" },
        params: {
          latitude: { type: "number", required: true, min: -90, max: 90 },
          longitude: { type: "number", required: true, min: -180, max: 180 },
          // Champs météo demandés — liste fermée côté fournisseur, jamais une valeur client libre.
          current: {
            type: "text",
            default: "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
            max: 200,
          },
          timezone: { type: "text", default: "auto", max: 40 },
        },
      },
    },
    auth: { style: "none" },
    keyName: null,
    timeoutMs: 8000,
    maxBytes: 256 * 1024,
    mode: "read",
  },
};

/** Les 11 hôtes autorisés — toute autre destination est refusée par construction. */
export function allowedHosts(): string[] {
  return Object.values(CONNECTORS).map((c) => c.host);
}

export function connectorById(id: string): ConnectorDeclaration | null {
  return CONNECTORS[id as ConnectorId] ?? null;
}

export function describeConnector(id: string): string | null {
  const decl = connectorById(id);
  if (!decl) return null;
  return `${decl.label} (${decl.kind}) : ${decl.host}`;
}

/**
 * Solde les 11 clés orphelines recensées (plan § 5) : 6 consommées par la passerelle,
 * 2 URI never used, 3 OAuth never used. Consigner le solde, c'est interdire le retour.
 */
export function connectorPaidKeys(): {
  consumed: string[];
  uri: string[];
  oauth: string[];
} {
  return {
    consumed: [
      "SERPAPI_API_KEY",
      "GEMINI_API_KEY",
      "GROQ_API_KEY",
      "OPENROUTER_API_KEY",
      "XAI_API_KEY",
      "FIGMA_TOKEN",
    ],
    uri: ["SPOTIFY_MUSIQUE_URI", "YOUTUBE_MUSIQUE_URL"],
    oauth: ["GOOGLE_CLIENT_ID", "GOOGLE_PROJECT_ID", "GOOGLE_CLIENT_SECRET"],
  };
}

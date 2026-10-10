// @kelyos/governor/providers/ollama — FOUNDATION-09 REAL local model provider.
// This is the single authorized backend adapter behind the AI Gateway frontier
// (mission rule 3 + PHASE 15): gateway.ts decides and owns the frontier; this
// module performs the ONLY real Ollama HTTP. No other module may fetch Ollama
// (guards 14a/14n/14p). The provider NEVER decides policy — the Governor does.
//
// Absolute invariants honoured here:
//  - NO-LLM-FIRST / ZERO-MODEL-AT-BOOT: nothing in this file runs at boot. The
//    runtime boot proof only calls queryLoadedModels() (a read-only /api/ps).
//  - Fail-closed: every unknown/unreachable state maps to a STRUCTURED error
//    code. There is no `catch { return fakeSuccess }`. An unavailable backend or
//    an uninstalled model is reported honestly (OLLAMA_UNAVAILABLE /
//    MODEL_NOT_INSTALLED), never as a success and never retried in a loop.
//  - No download: load() only loads an ALREADY-INSTALLED model; it never pulls.
//  - No secret leakage: the config is described redacted; the transient prompt
//    is placed only in the outbound body and is never logged or returned.

import type {
  AIRequest,
  InferenceUsage,
  LocalModelProvider,
  ProviderLoadResult,
  ProviderStatus,
} from "@kelyos/contracts";

/** Single source of truth for the default loopback endpoint (blueprint §9). */
export const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434";
/** Default timeout for backend state reads (/api/tags, /api/ps). */
export const OLLAMA_DEFAULT_TIMEOUT_MS = 8000;

/** Stable, structured error codes. Never a raw driver/stack detail. */
export const OLLAMA_ERROR_CODES = [
  "OLLAMA_UNAVAILABLE",
  "OLLAMA_TIMEOUT",
  "MODEL_NOT_INSTALLED",
  "PROVIDER_HTTP_ERROR",
  "PROVIDER_SERVER_ERROR",
  "PROVIDER_INVALID_JSON",
  "PROVIDER_INVALID_RESPONSE",
  "OLLAMA_CONFIG_INVALID_URL",
  "OLLAMA_CONFIG_BAD_SCHEME",
  "OLLAMA_CONFIG_CREDENTIALS_FORBIDDEN",
  "OLLAMA_CONFIG_INSECURE_REMOTE",
] as const;
export type OllamaErrorCode = (typeof OLLAMA_ERROR_CODES)[number];

export interface OllamaConfig {
  baseUrl: string;
  timeoutMs: number;
}

/** Result of one transport call. `ok` false means fail-closed with `error`. */
export interface OllamaTransportResult {
  ok: boolean;
  status: number;
  json?: unknown;
  error?: OllamaErrorCode | string;
}

/** A transport performs one HTTP exchange with a hard timeout and maps every
 *  failure to a structured code. Injectable so contract tests never hit the
 *  network (mission rule 8 + PHASE 9). */
export type OllamaTransport = (
  url: string,
  init: RequestInit,
  timeoutMs: number,
) => Promise<OllamaTransportResult>;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Validate + normalize a base URL fail-closed. Rejects non-http(s), malformed
 *  URLs, embedded credentials, and plain-HTTP remotes (insecure). */
export function normalizeOllamaBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("OLLAMA_CONFIG_INVALID_URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("OLLAMA_CONFIG_BAD_SCHEME");
  if (u.username || u.password) throw new Error("OLLAMA_CONFIG_CREDENTIALS_FORBIDDEN");
  if (u.protocol === "http:" && !LOOPBACK_HOSTS.has(u.hostname)) throw new Error("OLLAMA_CONFIG_INSECURE_REMOTE");
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.protocol}//${u.host}${path}`;
}

/** ENV-only configuration (PHASE 2). Reads OLLAMA_BASE_URL / OLLAMA_TIMEOUT_MS;
 *  falls back to the fixed loopback default. Never reads DATABASE_URL. */
export function resolveOllamaConfig(env: NodeJS.ProcessEnv = process.env): OllamaConfig {
  const raw = (env.OLLAMA_BASE_URL ?? "").trim() || OLLAMA_DEFAULT_BASE_URL;
  const baseUrl = normalizeOllamaBaseUrl(raw);
  const parsed = Number(env.OLLAMA_TIMEOUT_MS ?? "");
  const timeoutMs = Number.isFinite(parsed) && parsed >= 1000 && parsed <= 300000 ? parsed : OLLAMA_DEFAULT_TIMEOUT_MS;
  return { baseUrl, timeoutMs };
}

/** Redacted, human-safe config description: scheme + host + port + timeout ONLY.
 *  No path, no credentials, never a secret (PHASE 2). */
export function describeOllamaConfig(cfg: OllamaConfig): string {
  const u = new URL(cfg.baseUrl);
  return `ollama scheme=${u.protocol} host=${u.hostname} port=${u.port || "default"} timeoutMs=${cfg.timeoutMs}`;
}

/** Default transport: global fetch with an AbortController hard timeout. Every
 *  failure is mapped to a stable code (PHASE 7): refused / timeout / 4xx / 5xx
 *  / invalid JSON. A 404 is MODEL_NOT_INSTALLED (honest, never a fake success). */
export const httpTransport: OllamaTransport = async (url, init, timeoutMs) => {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.max(1000, timeoutMs));
  try {
    const res = await fetch(url, { ...init, signal: ac.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      return { ok: false, status: res.status, error: "PROVIDER_INVALID_JSON" };
    }
    if (!res.ok) {
      if (res.status === 404) return { ok: false, status: 404, json, error: "MODEL_NOT_INSTALLED" };
      if (res.status >= 500) return { ok: false, status: res.status, json, error: "PROVIDER_SERVER_ERROR" };
      return { ok: false, status: res.status, json, error: "PROVIDER_HTTP_ERROR" };
    }
    return { ok: true, status: res.status, json };
  } catch (e) {
    const aborted = e instanceof Error && (e.name === "AbortError" || (e as { code?: string }).code === "ABORT_ERR");
    return { ok: false, status: 0, error: aborted ? "OLLAMA_TIMEOUT" : "OLLAMA_UNAVAILABLE" };
  } finally {
    clearTimeout(timer);
  }
};

interface OllamaModelTag {
  name?: string;
  model?: string;
}

function namesFrom(json: unknown): string[] {
  const body = json as { models?: OllamaModelTag[] };
  return (body?.models ?? []).map((m) => m.name ?? m.model ?? "unknown");
}

function toIntOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A real LocalModelProvider speaking the Ollama HTTP API through the injected
 *  transport. It knows the backend details, but holds NO policy: it never
 *  decides whether a model may be used (that is the Governor's job). */
export class OllamaProvider implements LocalModelProvider {
  readonly id = "ollama";
  readonly capabilities = ["chat", "plan", "embedding", "vision"];
  readonly config: OllamaConfig;
  private readonly transport: OllamaTransport;

  constructor(config: OllamaConfig = resolveOllamaConfig(), transport: OllamaTransport = httpTransport) {
    this.config = config;
    this.transport = transport;
  }

  private url(path: string): string {
    return `${this.config.baseUrl}${path}`;
  }

  /** Real discovery: installed model names. Unreachable => [] (honest). */
  async discover(): Promise<string[]> {
    const r = await this.transport(this.url("/api/tags"), { method: "GET" }, this.config.timeoutMs);
    if (!r.ok) return [];
    return namesFrom(r.json);
  }

  /** Distinguish the six discovery states (PHASE 3) into a normalized view. */
  async status(modelId: string): Promise<ProviderStatus> {
    const r = await this.transport(this.url("/api/tags"), { method: "GET" }, this.config.timeoutMs);
    if (!r.ok) return { available: false, reason: String(r.error ?? "OLLAMA_UNAVAILABLE"), installed: [] };
    const installed = namesFrom(r.json);
    const present = installed.some((n) => n === modelId || n.split(":")[0] === modelId.split(":")[0]);
    return { available: present, reason: present ? "OK" : "MODEL_NOT_INSTALLED", installed };
  }

  /** Load ONLY an already-installed model (POST /api/generate keep_alive).
   *  NEVER pulls/downloads: an uninstalled model is refused before any call. */
  async load(modelId: string): Promise<ProviderLoadResult> {
    const st = await this.status(modelId);
    if (!st.available) return { ok: false, state: "UNAVAILABLE", error: st.reason };
    const r = await this.transport(
      this.url("/api/generate"),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: modelId, prompt: "", keep_alive: "5m" }),
      },
      this.config.timeoutMs,
    );
    if (!r.ok) return { ok: false, state: "FAILED", error: String(r.error ?? "OLLAMA_LOAD_FAILED") };
    return { ok: true, state: "LOADED" };
  }

  /** Release the resident model by asking the backend to expire it. */
  async unload(modelId: string): Promise<ProviderLoadResult> {
    const r = await this.transport(
      this.url("/api/generate"),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: modelId, keep_alive: 0 }),
      },
      this.config.timeoutMs,
    );
    if (!r.ok) return { ok: false, state: "UNAVAILABLE", error: String(r.error ?? "OLLAMA_UNLOAD_FAILED") };
    return { ok: true, state: "RELEASED" };
  }

  /** ONE real inference via POST /api/chat (non-stream). The transient prompt is
   *  used ONLY here, never logged/returned. Response text is normalized; token
   *  usage is reported only when the backend measured it (else UNKNOWN/null). */
  async infer(
    req: AIRequest,
  ): Promise<{ ok: boolean; outputRef?: string; error?: string; text?: string | null; usage?: InferenceUsage | null }> {
    const timeoutMs =
      typeof req.timeoutMs === "number" && req.timeoutMs >= 1000 && req.timeoutMs <= 300000
        ? req.timeoutMs
        : this.config.timeoutMs;
    // A benign, non-sensitive ping is used only when no prompt was supplied; the
    // real governed prompt is passed straight through (never persisted).
    const content = req.prompt && req.prompt.trim().length > 0 ? req.prompt : `[kelyos-ping:${req.task}]`;
    const r = await this.transport(
      this.url("/api/chat"),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: req.modelId, messages: [{ role: "user", content }], stream: false }),
      },
      timeoutMs,
    );
    if (!r.ok) return { ok: false, error: String(r.error ?? "PROVIDER_HTTP_ERROR") };
    const body = r.json as {
      message?: { content?: string };
      response?: string;
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const text = body?.message?.content ?? body?.response ?? null;
    if (text === null) return { ok: false, error: "PROVIDER_INVALID_RESPONSE" };
    const promptTokens = toIntOrNull(body?.prompt_eval_count);
    const completionTokens = toIntOrNull(body?.eval_count);
    const hasUsage = promptTokens !== null || completionTokens !== null;
    const usage: InferenceUsage | null = hasUsage
      ? {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null,
        }
      : null;
    return { ok: true, outputRef: `ollama:${req.modelId}:${req.requestId}`, text, usage };
  }
}

/** Read-only resident-model check (informative boot proof). NEVER generates,
 *  chats, loads or warms up a model. Used by the runtime start() only. */
export async function queryLoadedModels(
  config: OllamaConfig = resolveOllamaConfig(),
  transport: OllamaTransport = httpTransport,
): Promise<{ reachable: boolean; models: string[] }> {
  const r = await transport(`${config.baseUrl}/api/ps`, { method: "GET" }, config.timeoutMs);
  if (!r.ok) return { reachable: false, models: [] };
  return { reachable: true, models: namesFrom(r.json) };
}

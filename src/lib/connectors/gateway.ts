/**
 * Feature 025 — passerelle de connecteurs (T006).
 *
 * SEUL `fetch` sortant de connecteur du dépôt. L'URL, la méthode, les en-têtes et le corps
 * sont construits depuis la table FERMÉE (`declarations.ts`) — rien de tout cela ne vient du
 * client. Délai réel via `AbortSignal.timeout(decl.timeoutMs)` (première usage exécutable du
 * dépôt), borne de taille appliquée à la RÉPONSE (413, jamais de corps partiel), erreurs typées
 * (`upstream_timeout` / `upstream_too_large` / `upstream_error` / `upstream_unreachable`),
 * trace (durée, taille réellement reçue, corrélation) et messages **sans** jamais de secret.
 */
import { randomUUID } from "node:crypto";
import type { ConnectorDeclaration, OpSpec } from "./declarations";
import { boundBody, redactSecrets, sanitizeUpstreamError } from "./sanitize";

export type GatewayFailure =
  | { ok: false; reason: "op_undeclared" }
  | { ok: false; reason: "blocked"; missing: string[]; retryable: false }
  | { ok: false; reason: "param_missing"; param: string }
  | { ok: false; reason: "param_invalid"; param: string }
  | { ok: false; reason: "upstream_timeout"; timeoutMs: number }
  | { ok: false; reason: "upstream_too_large"; maxBytes: number }
  | { ok: false; reason: "upstream_error"; upstreamStatus: number; message: string }
  | { ok: false; reason: "upstream_unreachable"; message: string };

export type GatewayResult =
  | { ok: true; data: unknown; trace: { durationMs: number; bytes: number; correlationId: string } }
  | GatewayFailure;

export interface CallUpstreamOptions {
  fetchImpl: typeof fetch;
  /** Horloge injectable (tests déterministes) ; défaut `Date.now`. */
  now?: () => number;
  correlationId?: string;
}

/** Renvois wire spéciaux, connues et figées ici (le client ne peut pas les toucher). */
const WIRE_RENAMES: Record<string, Record<string, string>> = {
  "search.wikipedia": { q: "srsearch" },
};
const WIRE_FIXED_QUERY: Record<string, Record<string, string>> = {
  "search.wikipedia": { action: "query", list: "search", format: "json", srlimit: "4", origin: "*" },
  "search.duckduckgo": { format: "json", no_html: "1", skip_disambig: "1" },
  "search.serpapi": { engine: "google" },
  "image.pollinations": { nologo: "true", model: "turbo" },
};

/**
 * Construit la destination depuis la déclaration : méthode, chemin (avec substitution
 * `{param}`), query (params déclarés `query` + renois/rename + revois fixes + auth style
 * `query`). Jamais d'URL du client.
 */
function buildUrl(decl: ConnectorDeclaration, spec: OpSpec, resolved: Record<string, string>): URL {
  const path = spec.path.replace(/\{(\w+)\}/g, (_m, name: string) =>
    encodeURIComponent(resolved[name] ?? ""),
  );
  const url = new URL(`https://${decl.host}${path}`);
  const search = url.searchParams;
  const fixed = WIRE_FIXED_QUERY[decl.id] ?? {};
  for (const [k, v] of Object.entries(fixed)) search.set(k, v);
  const renames = WIRE_RENAMES[decl.id] ?? {};
  for (const key of spec.query) {
    if (resolved[key] === undefined) continue;
    search.set(renames[key] ?? key, resolved[key]);
  }
  if (decl.auth.style === "query") {
    search.set(decl.auth.param, resolved.__credential__ ?? "");
  }
  return url;
}

function buildHeaders(decl: ConnectorDeclaration, spec: OpSpec, credential: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (spec.userAgent) headers["user-agent"] = spec.userAgent;
  if (spec.request.style !== "plainGet") headers["content-type"] = "application/json";
  const key = credential ?? "";
  switch (decl.auth.style) {
    case "bearer":
      if (key) headers.authorization = `Bearer ${key}`;
      break;
    case "header":
      if (key) headers[decl.auth.header] = key;
      // Version d'API figée pour Anthropic — contrat du fournisseur, jamais du client.
      if (decl.keyName === "ANTHROPIC_API_KEY") headers["anthropic-version"] = "2023-06-01";
      break;
    case "query":
      break; // porté par l'URL — jamais par un en-tête fourni
    case "none":
      break;
  }
  return headers;
}

/** Corps JSON construit par constructeur déclaré — le client ne fournit jamais `body`. */
function buildBody(
  spec: OpSpec,
  resolved: Record<string, string>,
  rawParams: Record<string, unknown>,
): string | undefined {
  const builder = spec.request;
  if (builder.style === "plainGet") return undefined;
  const prompt = resolved.prompt ?? "";
  const system = resolved.system ?? "";
  const model = resolved.model ?? "";
  if (builder.style === "geminiGenerate") {
    return JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction: system ? { role: "user", parts: [{ text: system }] } : undefined,
      generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
    });
  }
  const history = Array.isArray(rawParams.history) ? rawParams.history : [];
  const messages: Array<{ role: string; content: string }> = [];
  if (system) messages.push({ role: "system", content: system });
  for (const h of history.slice(-10)) {
    const item = h as { role?: unknown; content?: unknown };
    if ((item.role === "user" || item.role === "assistant") && typeof item.content === "string") {
      messages.push({ role: item.role, content: item.content });
    }
  }
  messages.push({ role: "user", content: prompt });
  if (builder.style === "anthropicMessage") {
    const anthropicMessages = messages.filter((m) => m.role !== "system");
    return JSON.stringify({
      // modèle produit figé côté serveur — la liste fermée OpenAI/Anthropic est dite au contrat § 3
      model: model || "claude-sonnet-4-20250514",
      max_tokens: 1024,
      system: system || undefined,
      messages: anthropicMessages,
    });
  }
  return JSON.stringify({
    model: model || "gpt-4o-mini",
    messages,
    max_tokens: 1024,
  });
}

/** Applique défauts requis + transformations de type ; null = paramètre manquant/hors borne. */
export function resolveDeclaredParams(
  spec: OpSpec,
  params: Record<string, unknown>,
): Record<string, string> | { missing: string } | { invalid: string } {
  const out: Record<string, string> = {};
  const declared = spec.params ?? {};
  for (const [name, s] of Object.entries(declared)) {
    let value: string | number | boolean;
    const raw = params[name];
    if (raw === undefined) {
      if (s.required) return { missing: name };
      if (s.default === undefined) continue;
      value = s.default;
    } else {
      value = raw as string | number | boolean;
    }
    if (s.type === "number") {
      const n = typeof value === "number" ? value : Number(String(value));
      if (!Number.isFinite(n)) return { invalid: name };
      if (s.integer && !Number.isInteger(n)) return { invalid: name };
      if (s.min !== undefined && n < s.min) return { invalid: name };
      if (s.max !== undefined && n > s.max) return { invalid: name };
      out[name] = String(n);
    } else if (s.type === "enum") {
      const v = String(value);
      if (!(s.values ?? []).includes(v)) return { invalid: name };
      out[name] = v;
    } else {
      const v = String(value);
      const len = Array.from(v).length;
      if (s.min !== undefined && len < s.min) return { invalid: name };
      if (s.max !== undefined && len > s.max) return { invalid: name };
      out[name] = v;
    }
  }
  return out;
}

/**
 * Lit un corps de réponse en le bornant : au-delà de `maxBytes`, on ABORT la lecture et on
 * rend `upstream_too_large` — aucun octet partiel n'est rendu au client (contrat § 4.7).
 */
async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<{ bytes: number; body: ArrayBuffer; contentType: string } | { tooLarge: true }> {
  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  if (!response.body) {
    const buf = await response.arrayBuffer();
    const check = boundBody(buf.byteLength, maxBytes);
    return check.ok ? { bytes: buf.byteLength, body: buf, contentType } : { tooLarge: true };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: total, body: out.buffer, contentType };
}

/**
 * Appel réel d'une opération déclarée. Préalable : `credential` = valeur résolue côté
 * serveur (null pour un connecteur sans clé). La clé n'est JAMAIS rendue : elle est
 * caviardée de `data`, des messages et de la trace, et une fuite résiduelle est coupée
 * (`data` remplacé) — contrat § 4.10.
 */
export async function callUpstream(
  decl: ConnectorDeclaration,
  op: string,
  params: Record<string, unknown>,
  credential: string | null,
  options: CallUpstreamOptions,
): Promise<GatewayResult> {
  const spec = decl.opSpecs[op];
  if (!spec || !decl.ops.includes(op)) {
    // Défense en profondeur : le service refuse déjà un op non déclaré (refus de politique).
    return { ok: false, reason: "op_undeclared" };
  }
  const resolvedParams = resolveDeclaredParams(spec, params);
  if ("missing" in resolvedParams || "invalid" in resolvedParams) {
    // Le service valide AVANT d'appeler ; ce chemin est une garde, pas la voie normale.
    return {
      ok: false,
      reason: "param_invalid",
      param: "missing" in resolvedParams ? resolvedParams.missing : resolvedParams.invalid,
    };
  }

  const secrets = credential ? [credential] : [];
  const correlationId = options.correlationId ?? randomUUID();
  const now = options.now ?? Date.now;

  const resolved: Record<string, string> = { ...resolvedParams };
  if (credential && decl.auth.style === "query") resolved.__credential__ = credential;

  const url = buildUrl(decl, spec, resolved);
  const headers = buildHeaders(decl, spec, credential);
  const body = buildBody(spec, resolved, params);
  const method = body !== undefined ? "POST" : "GET";

  const start = now();
  const signal = AbortSignal.timeout(decl.timeoutMs);
  let response: Response;
  try {
    response = await options.fetchImpl(url.href, { method, headers, body, signal });
  } catch (err) {
    const durationMs = now() - start;
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { ok: false, reason: "upstream_timeout", timeoutMs: decl.timeoutMs };
    }
    void durationMs;
    const message = redactSecrets(
      err instanceof Error ? err.message : String(err),
      secrets,
    ).replace(/https?:\/\/\S+/gi, "[URL]");
    return { ok: false, reason: "upstream_unreachable", message };
  }

  if (!response.ok) {
    const sanitized = sanitizeUpstreamError(response.status, await response.text().catch(() => ""), secrets);
    return {
      ok: false,
      reason: "upstream_error",
      upstreamStatus: response.status,
      message: redactSecrets(sanitized.body, secrets),
    };
  }

  const read = await readBounded(response, decl.maxBytes);
  if ("tooLarge" in read) {
    return { ok: false, reason: "upstream_too_large", maxBytes: decl.maxBytes };
  }

  const durationMs = now() - start;
  const bytes = read.bytes;

  // Seule sortie binaire tolérée (T015) : rendue en data URL bornée, jamais en corps brut.
  if (spec.binary) {
    const base64 = Buffer.from(read.body).toString("base64");
    return {
      ok: true,
      data: { binary: true, contentType: read.contentType, dataUrl: `data:${read.contentType};base64,${base64}` },
      trace: { durationMs, bytes, correlationId },
    };
  }

  const text = new TextDecoder().decode(read.body);

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = { contentLength: bytes };
  }

  // Filet anti-fuite (contrat § 4.10) : la clé est caviardée ; si une valeur de secret
  // survit dans la charge utile, on ne rend AUCUN contenu — seulement la trace.
  const scrubbedJson = redactSecrets(JSON.stringify(data), secrets);
  let finalData: unknown;
  try {
    finalData = JSON.parse(scrubbedJson);
  } catch {
    finalData = { redacted: true };
  }
  const leakCheck = secrets.some((s) => s !== "" && scrubbedJson.toLowerCase().includes(s.toLowerCase()));
  if (leakCheck) finalData = { redacted: true };

  return { ok: true, data: finalData, trace: { durationMs, bytes, correlationId } };
}

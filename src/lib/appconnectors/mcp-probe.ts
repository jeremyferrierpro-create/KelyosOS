/**
 * Feature 059 phase 2 — sonde MCP réelle (serveur-only).
 *
 * Deux transports déclarés CÔTÉ SERVEUR dans le catalogue (jamais saisis par le
 * client) :
 *  - `http` : POST JSON-RPC `initialize` vers l'URL officielle du connecteur,
 *    en-tête Authorization si un credentialKey est résolu via le coffre ;
 *  - `stdio` : spawn de la commande déclarée, handshake JSON-RPC ligne à ligne,
 *    timeout strict, kill systématique.
 *
 * États honnêtes : `connected` (réponse JSON-RPC valide), `auth-required`
 * (401/403 — le credential manque ou est expiré), `unavailable` (injoignable,
 * timeout, commande absente). Jamais d'état inventé.
 */
import { spawn } from "node:child_process";
import { readCredential } from "@/lib/connectors/credentials";

export type McpProbeState = "connected" | "auth-required" | "unavailable";

export interface McpProbeResult {
  state: McpProbeState;
  /** Détail non sensible (code HTTP, nom d'erreur) — jamais de secret ni de payload brut. */
  detail?: string;
}

const PROBE_TIMEOUT_MS = 5000;

function classifyHttpStatus(status: number): McpProbeState {
  if (status === 401 || status === 403) return "auth-required";
  if (status >= 200 && status < 300) return "connected";
  return "unavailable";
}

/** Sonde HTTP MCP : POST initialize, classify sur statut + forme JSON-RPC. */
export async function probeMcpHttp(
  url: string,
  bearerToken?: string | null,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<McpProbeResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(bearerToken ? { authorization: `Bearer ${bearerToken}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "kelyos-probe", version: "0.1" },
        },
      }),
      signal: ctrl.signal,
    });
    if (res.status === 401 || res.status === 403) return { state: "auth-required", detail: `http_${res.status}` };
    if (!res.ok) return { state: "unavailable", detail: `http_${res.status}` };
    const text = await res.text();
    // JSON-RPC peut arriver en SSE (`data: {...}`) ou en JSON pur.
    const payload = text.trim().startsWith("data:") || text.includes("\ndata:")
      ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n")
      : text;
    try {
      const json = JSON.parse(payload) as { result?: unknown; error?: unknown };
      if (json.error) return { state: "unavailable", detail: "rpc_error" };
      if (json.result) return { state: "connected" };
      return { state: "unavailable", detail: "bad_shape" };
    } catch {
      return { state: "unavailable", detail: "unparseable" };
    }
  } catch (e) {
    const aborted = ctrl.signal.aborted || (e instanceof Error && e.name === "AbortError");
    return { state: "unavailable", detail: aborted ? "timeout" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sonde stdio MCP : spawn déclaré, une ligne JSON-RPC initialize, lecture de la
 * réponse, kill. La commande ET les args viennent du catalogue serveur — aucune
 * entrée client n'atteint cette fonction.
 */
export function probeMcpStdio(
  command: string,
  args: readonly string[],
  timeoutMs = PROBE_TIMEOUT_MS,
  env?: Record<string, string>,
): Promise<McpProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: McpProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch { /* déjà mort */ }
      resolve(r);
    };
    // Windows : `npx` est un script .cmd — spawn direct l'exige avec son extension.
    const bin = process.platform === "win32" && command === "npx" ? "npx.cmd" : command;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, [...args], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
        env: env ? { ...process.env, ...env } : process.env,
      });
    } catch {
      resolve({ state: "unavailable", detail: "spawn_failed" });
      return;
    }
    const timer = setTimeout(() => done({ state: "unavailable", detail: "timeout" }), timeoutMs);
    child.on("error", () => done({ state: "unavailable", detail: "spawn_failed" }));
    child.on("exit", (code) => {
      if (!settled) done({ state: "unavailable", detail: `exit_${code ?? "?"}` });
    });
    let buf = "";
    child.stdout!.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      const line = buf.slice(0, nl).trim();
      try {
        const json = JSON.parse(line) as { result?: unknown; error?: unknown };
        if (json.error) return done({ state: "unavailable", detail: "rpc_error" });
        if (json.result) return done({ state: "connected" });
        done({ state: "unavailable", detail: "bad_shape" });
      } catch {
        done({ state: "unavailable", detail: "unparseable" });
      }
    });
    try {
      child.stdin!.write(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "kelyos-probe", version: "0.1" },
        },
      }) + "\n");
    } catch {
      done({ state: "unavailable", detail: "stdin_failed" });
    }
  });
}

/** Résout le credential d'un connecteur via le coffre (env puis settings chiffrés). */
export async function connectorCredential(keyName: string | undefined): Promise<string | null> {
  if (!keyName) return null;
  const r = await readCredential(keyName).catch(() => null);
  return r && r.ok ? r.value : null;
}

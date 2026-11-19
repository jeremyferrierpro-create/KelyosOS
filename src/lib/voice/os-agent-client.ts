/**
 * Spec 060 / T031 — client du sidecar agent OS (`scripts/os-agent/server.py`).
 *
 * Le sidecar est un service LOCAL (:3780) authentifié par un jeton partagé
 * `logs/os-agent.token` — écrit par le sidecar au démarrage, lu ici à chaque
 * appel (pas de cache : un redémarrage du sidecar doit être pris en compte).
 *
 * Honnêteté : sidecar absent ou jeton illisible → `unavailable` nommé,
 * jamais d'exécution simulée ni de repli.
 */
import fs from "node:fs";
import path from "node:path";

const AGENT_URL = process.env.KELYOS_OS_AGENT_URL ?? "http://127.0.0.1:3780";
const TOKEN_FILE = path.join(process.cwd(), "logs", "os-agent.token");
const EXECUTE_TIMEOUT_MS = 15_000;

export type OsAgentState = "connected" | "unavailable" | "auth-required";

export interface OsAgentHealth {
  state: OsAgentState;
  detail?: string;
}

function readToken(): string | null {
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    return t.length >= 32 ? t : null;
  } catch {
    return null;
  }
}

/** Sonde /health du sidecar — aucune auth requise, aucune donnée sensible. */
export async function probeOsAgent(timeoutMs = 3000): Promise<OsAgentHealth> {
  try {
    const res = await fetch(`${AGENT_URL}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { state: "unavailable", detail: `HTTP ${res.status}` };
    const body = (await res.json()) as { ok?: boolean };
    if (body.ok !== true) return { state: "unavailable", detail: "health non conforme" };
    return readToken() === null
      ? { state: "auth-required", detail: "jeton os-agent.token absent" }
      : { state: "connected" };
  } catch {
    return { state: "unavailable", detail: "sidecar injoignable" };
  }
}

export interface OsExecuteResult {
  ok: boolean;
  status: number;
  /** Corps du sidecar — déjà borné par SON allowlist. */
  body: Record<string, unknown>;
}

/**
 * Exécute UNE action `os.*` sur le sidecar. L'appelant (route) a déjà
 * validé catalogue + deny-list + scope + consentement — ce client ne
 * refait pas la gouvernance, il transporte borné.
 */
export async function executeOsAction(
  action: "app.open" | "file.read" | "ui.type" | "window.list" | "ui.key",
  params: Record<string, string>,
): Promise<OsExecuteResult | null> {
  const token = readToken();
  if (token === null) return null; // sidecar non prêt — honnêtement indisponible
  try {
    const res = await fetch(`${AGENT_URL}/v1/execute`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-kelyos-agent-token": token },
      body: JSON.stringify({ action, params }),
      signal: AbortSignal.timeout(EXECUTE_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok && (body as { ok?: boolean }).ok === true, status: res.status, body };
  } catch {
    return null;
  }
}

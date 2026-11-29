/**
 * specs/070 (R-3) — appel HTTP sous session kernel mintée à la demande.
 * Extrait de `routines/runner.ts` : routines ET moteur de briefing
 * frappent les MÊMES routes gouvernées que la voix — scopes, isolation
 * tenant et #09 restent jugés par les routes cibles.
 *
 * La session est courte (5 min) et révoquée dans `finally`, même en cas
 * d'erreur réseau. Jamais de secret dans les messages d'erreur.
 */
import { mintSession, revokeSession } from "@/lib/kernel/session";
import { SESSION_COOKIE } from "@/lib/kernel/config";
import { appAction } from "@/lib/apps/actions";

const SELF_URL = process.env.KELYOS_SELF_URL
  ?? `http://127.0.0.1:${process.env.PORT ?? process.env.KELYOS_PORT ?? "3777"}`;
const SESSION_TTL_MS = 5 * 60_000;

export interface GovernedIdentity {
  tenantId: string;
  principalId: string;
}

export interface GovernedResult {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
}

/** Appel HTTP générique sous session mintée — mêmes gardes que la voix. */
export async function callGovernedRoute(
  identity: GovernedIdentity, path: string, method: string, body?: unknown,
): Promise<GovernedResult> {
  const { token } = await mintSession(
    { tenantId: identity.tenantId, principalId: identity.principalId },
    SESSION_TTL_MS,
  );
  try {
    const res = await fetch(`${SELF_URL}${path}`, {
      method,
      headers: { cookie: `${SESSION_COOKIE}=${token}`, ...(method === "GET" ? {} : { "content-type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(45_000),
    });
    const env = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: unknown; error?: { message?: string } }
      | null;
    return res.ok && env?.ok !== false
      ? { ok: true, status: res.status, data: env?.data }
      : { ok: false, status: res.status, error: env?.error?.message ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message.slice(0, 200) : "injoignable" };
  } finally {
    await revokeSession(token).catch(() => {});
  }
}

/** Appelle une action déclarée d'`APP_ACTIONS` (query params bornés). */
export async function governedFetch(
  identity: GovernedIdentity, actionId: string, params: Record<string, string>,
): Promise<GovernedResult> {
  const action = appAction(actionId);
  if (!action) return { ok: false, status: 0, error: `action inconnue: ${actionId}` };
  const qs = action.method === "GET"
    ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()
    : "";
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  return callGovernedRoute(identity, `${action.path}${qs}`, action.method, clean);
}

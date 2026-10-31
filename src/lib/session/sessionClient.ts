/**
 * Feature 013 (P048) — client de session du navigateur.
 *
 * Même discipline que `cockpitClient` : fetch SAME-ORIGIN, cookies automatiques,
 * JAMAIS d'en-tête `Authorization`, jamais de jeton manipulé en JavaScript, aucun
 * stockage local. Ce module n'importe aucun module serveur : rien de privilégié ne
 * peut fuiter dans le bundle.
 *
 * Différence assumée : `cockpitClient` LÈVE `GovernedError` (le runtime a refusé une
 * action métier). Ici la lecture d'état est un diagnostic : elle ne doit JAMAIS lever
 * pour un échec d'authentification. Toutes les réponses sont donc des résultats
 * discriminés `{ ok, ... }`, y compris les pannes réseau.
 */
import {
  ANONYMOUS_REASONS,
  SESSION_MODES,
  findForbiddenKeys,
  type AnonymousReason,
  type SessionState,
} from "./session-state";
import type { BootstrapAvailability } from "./bootstrap";

export interface SessionClientError {
  code: string;
  message: string;
  status: number;
}

export type SessionClientResult<T> = { ok: true; data: T } | { ok: false; error: SessionClientError };

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
  correlationId?: string;
}

const NETWORK_ERROR: SessionClientError = {
  code: "network",
  message: "Runtime injoignable (réseau).",
  status: 0,
};

/** Enveloppe HTTP normalisée : aucune exception ne sort de cette fonction. */
async function request<T>(method: string, path: string, body?: unknown): Promise<SessionClientResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }

  let json: Envelope<T> | null = null;
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    // 204 / corps vide sont légitimes pour une déconnexion : on ne lève pas.
    json = null;
  }

  if (!res.ok || (json !== null && json.ok !== true)) {
    return {
      ok: false,
      error: {
        code: json?.error?.code ?? (res.status === 401 ? "unauthorized" : "internal"),
        message: json?.error?.message ?? "Le runtime a refusé la requête.",
        status: res.status,
      },
    };
  }
  return { ok: true, data: (json?.data ?? null) as T };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCapability(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.available !== "boolean") return false;
  const reason = value.reason;
  if (reason !== null && typeof reason !== "string") return false;
  // Invariant I-3 : « indisponible » implique un motif exploitable.
  if (value.available === false && (typeof reason !== "string" || reason.trim() === "")) return false;
  return true;
}

/**
 * Validation FAIL-CLOSED d'une projection d'état reçue du serveur.
 *
 * Toute anomalie ⇒ `{ ok:false }`. Le magasin passera alors en `status:"unknown"` :
 * l'interface dira « état inconnu », jamais « non connecté » — une panne de lecture
 * ne doit jamais être présentée comme une déconnexion (FR-002).
 */
export function parseSessionState(value: unknown): { ok: true; state: SessionState } | { ok: false } {
  if (!isRecord(value)) return { ok: false };

  const { authenticated, mode, principal, tenant, scopes, expiresAt, reason, capabilities, observedAt } = value;

  if (typeof authenticated !== "boolean") return { ok: false };
  if (typeof mode !== "string" || !(SESSION_MODES as readonly string[]).includes(mode)) return { ok: false };
  if (typeof observedAt !== "string" || observedAt.trim() === "") return { ok: false };
  if (!Array.isArray(scopes) || scopes.some((s) => typeof s !== "string")) return { ok: false };
  if (expiresAt !== null && typeof expiresAt !== "string") return { ok: false };
  if (!isRecord(capabilities) || !isCapability(capabilities.login) || !isCapability(capabilities.demo)) return { ok: false };

  // Assainissement défensif : une projection qui contiendrait un identifiant interne
  // ou un secret est REJETÉE, même si le serveur est censé ne jamais en émettre.
  if (findForbiddenKeys(value).length > 0) return { ok: false };

  if (authenticated) {
    // Invariant I-1 : authentifié ⇒ mode réel|démo, identité affichable, aucune raison.
    if (mode === "none") return { ok: false };
    if (reason !== null) return { ok: false };
    if (!isRecord(principal) || typeof principal.label !== "string" || typeof principal.kind !== "string") {
      return { ok: false };
    }
    if (!isRecord(tenant) || typeof tenant.slug !== "string" || typeof tenant.isDemo !== "boolean") {
      return { ok: false };
    }
    if (tenant.isDemo !== (mode === "demo")) return { ok: false };
  } else {
    // Invariant I-2 : anonyme ⇒ mode "none", aucune identité, raison fermée.
    if (mode !== "none") return { ok: false };
    if (principal !== null || tenant !== null) return { ok: false };
    if (typeof reason !== "string" || !(ANONYMOUS_REASONS as readonly string[]).includes(reason)) return { ok: false };
  }

  return { ok: true, state: value as unknown as SessionState };
}

/** Lit l'état de session. Ne lève jamais : une réponse illisible devient un échec typé. */
export async function readSessionState(): Promise<SessionClientResult<SessionState>> {
  const res = await request<unknown>("GET", "/api/session");
  if (!res.ok) return { ok: false, error: res.error };
  const parsed = parseSessionState(res.data);
  if (!parsed.ok) {
    return {
      ok: false,
      error: {
        code: "invalid_projection",
        message: "Le runtime a renvoyé un état de session illisible.",
        status: 200,
      },
    };
  }
  return { ok: true, data: parsed.state };
}

/** Connexion RÉELLE : le serveur décide identité et portées. Le mot de passe n'est pas conservé. */
export async function loginReal(
  email: string,
  password: string,
): Promise<SessionClientResult<{ authenticated: boolean; expiresAt: string }>> {
  return request<{ authenticated: boolean; expiresAt: string }>("POST", "/api/auth/login", { email, password });
}

/** Déconnexion RÉELLE (révoque la session côté serveur puis efface le cookie). */
export async function logoutReal(): Promise<SessionClientResult<unknown>> {
  return request<unknown>("POST", "/api/auth/logout");
}

/** Activation explicite de la démonstration bornée (le serveur l'autorise ou la refuse). */
export async function activateDemo(): Promise<SessionClientResult<unknown>> {
  return request<unknown>("POST", "/api/session");
}

/** Fermeture de la session de démonstration. */
export async function deactivateDemo(): Promise<SessionClientResult<unknown>> {
  return request<unknown>("DELETE", "/api/session");
}

/**
 * Sonde d'état de l'inscription initiale (feature 013bis). Lecture seule, ne lève jamais.
 * Un motif vide sur un refus est rejeté : l'interface doit pouvoir DIRE pourquoi.
 */
export async function readRegistration(): Promise<SessionClientResult<BootstrapAvailability>> {
  const res = await request<unknown>("GET", "/api/auth/register");
  if (!res.ok) return { ok: false, error: res.error };
  const value = res.data;
  if (!isCapability(value)) {
    return {
      ok: false,
      error: {
        code: "invalid_projection",
        message: "Le runtime a renvoyé un état d'inscription illisible.",
        status: 200,
      },
    };
  }
  const record = value as Record<string, unknown>;
  return {
    ok: true,
    data: { available: record.available as boolean, reason: (record.reason as string | null) ?? null },
  };
}

/**
 * Création du PREMIER compte opérateur. Le serveur seul décide des portées et referme
 * la porte dès le compte créé ; le mot de passe n'est transmis qu'une fois, jamais gardé.
 */
export async function registerFirstOperator(
  email: string,
  password: string,
): Promise<SessionClientResult<{ authenticated: boolean; mode: string; expiresAt: string }>> {
  return request<{ authenticated: boolean; mode: string; expiresAt: string }>("POST", "/api/auth/register", {
    email,
    password,
  });
}

/** Ré-export pour les appelants qui n'importent pas `session-state`. */
export type { AnonymousReason, SessionState };

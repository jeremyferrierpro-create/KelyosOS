/**
 * KelyOS kernel — authorization edge (Phase 1).
 *
 * THE single place a bearer credential becomes a resolved principal/tenant. It is
 * fail-closed by construction: if the runtime secret or the persistence store is
 * absent, or the token is missing/unknown/expired/revoked, or the principal/tenant
 * cannot be resolved, the operation is DENIED (never a silent success, never a
 * default "owner" identity). `requireScope` is the authorization guard used by
 * every governed route; a scope the principal does not hold yields 403.
 */
import { runtimeSecret } from "./config";
import { KernelError } from "./errors";
import { hashToken } from "./token";
import type { KernelStore } from "./store";
import { hasScope, type AuthContext, type Principal } from "./types";

/** Extracts the bearer token from an Authorization header value. */
export function bearerToken(headerValue: string | null | undefined): string | null {
  if (!headerValue) return null;
  const m = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return m ? m[1].trim() : null;
}

/**
 * Resolves a bearer token to an AuthContext or throws a fail-closed KernelError.
 */
export async function resolveAuth(
  authorization: string | null | undefined,
  store: KernelStore | null,
): Promise<AuthContext> {
  if (!runtimeSecret()) {
    throw KernelError.unavailable("Authentification du runtime non configurée.");
  }
  if (!store) {
    throw KernelError.unavailable("Persistance du runtime indisponible.");
  }
  const token = bearerToken(authorization);
  if (!token) throw KernelError.unauthorized("Jeton d'accès requis.");

  const tokenHash = await hashToken(token);
  const session = await store.findSessionByTokenHash(tokenHash);
  if (!session) throw KernelError.unauthorized("Session invalide.");
  if (session.revokedAt) throw KernelError.unauthorized("Session révoquée.");
  if (session.expiresAt && Date.parse(session.expiresAt) <= Date.now()) {
    throw KernelError.unauthorized("Session expirée.");
  }

  const principal = await store.findPrincipal(session.principalId);
  const tenant = await store.findTenant(session.tenantId);
  // Integrity: a session must resolve to a real principal AND tenant, else deny.
  if (!principal || !tenant) throw KernelError.unauthorized("Identité irrésolue.");
  // Defense in depth: principal and tenant must agree with the session.
  if (principal.tenantId !== session.tenantId || tenant.id !== session.tenantId) {
    throw KernelError.forbidden("Incohérence de tenant.");
  }

  return { principal, tenant, session };
}

/** Authorization guard — throws 403 unless the principal holds every scope. */
export function requireScope(principal: Principal, ...scopes: string[]): void {
  for (const s of scopes) {
    if (!hasScope(principal, s)) {
      throw KernelError.forbidden(`Permission requise : ${s}.`);
    }
  }
}

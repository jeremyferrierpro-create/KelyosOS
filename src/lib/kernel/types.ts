/**
 * KelyOS kernel — core identity + context types (Phase 1).
 *
 * Minimal principal/tenant/session model — the smallest thing that enables an
 * explicit authentication, a verifiable authorization and correct data isolation.
 * Deliberately NOT an over-engineered IAM. Scopes are simple strings; the guard
 * `hasScope` is the single source of truth for authorization checks.
 */

/** A tenant = an isolation boundary (workspace/organization). */
export interface Tenant {
  id: string;
  slug: string;
  name: string;
  isDemo: boolean;
  createdAt: string;
}

/** A principal = an actor (human or future agent) within a tenant. */
export interface Principal {
  id: string;
  tenantId: string;
  label: string;
  kind: "human" | "agent";
  /** Grants: list of scope strings, e.g. "mission:read", "tool:execute". */
  scopes: string[];
}

/** A session = an authenticated, revocable bearer credential for a principal. */
export interface Session {
  id: string;
  principalId: string;
  tenantId: string;
  /** HMAC-SHA256(secret, token) hex — the raw token is NEVER stored. */
  tokenHash: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

/** The resolved actor attached to every governed operation. */
export interface AuthContext {
  principal: Principal;
  tenant: Tenant;
  session: Session;
}

/** Per-request runtime context: correlation + (optional) resolved actor. */
export interface RuntimeContext {
  correlationId: string;
  receivedAt: string;
  auth: AuthContext | null;
}

/** Common scopes used across the roadmap (documented, not exhaustive). */
export const SCOPE = {
  runtimeRead: "runtime:read",
  identityRead: "identity:read",
  demoTenantRead: "demo_tenant:read",
  missionRead: "mission:read",
  missionWrite: "mission:write",
  toolExecute: "tool:execute",
} as const;

export function hasScope(p: Principal, scope: string): boolean {
  return p.scopes.includes(scope);
}

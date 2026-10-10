// services/api/principal — STATE-14 AUTHORIZATION PROJECTION (subordinate, pure).
//
// PURPOSE. STATE-14 must separate, in code, the two questions the spec (§10)
// distinguishes:
//   AUTHENTICATION  "WHO ARE YOU?"   -> identity.ts (scrypt + HMAC bearer). PROVEN.
//   AUTHORIZATION   "WHAT MAY YOU DO?" -> THIS module derives the trusted view of the
//                                         verified identity and answers a scope request.
//
// It is a MINIMAL, STATELESS, PURE PROJECTION — NOT a new authority and NOT a
// second data store. It owns NO Map, NO table, NO session: it takes a VerifiedIdentity
// produced by identity.ts and re-expresses it as the conceptual chain the spec names
//   USER -> TENANT -> MEMBERSHIP -> ROLE -> SCOPES -> RESOURCE DECISION.
// The existing authorities remain the ONLY sources of truth:
//   * USER      ~ actorId            (identity.ts AuthUser / VerifiedIdentity)
//   * TENANT    ~ tenantId           (the governed TenantContext, packages/data)
//   * MEMBERSHIP~ (tenantId,actorId,scopes) standing pairing (AuthUser) — ALREADY EXISTS
//   * ROLE      ~ a PROJECTED label from the membership scopes (never stored, §5/§10
//                 forbid inventing a useless RBAC table; role is a read-model aid)
//   * SCOPES    ~ the signed scopes[] (the real authorization substrate)
// So STATE-14 REUSES the equivalent structures instead of duplicating them.
//
// HONESTY (no claim without proof). roleFromScopes is a DETERMINISTIC, DOCUMENTED
// projection over scopes that already exist; authorize is a pure scope-subset check.
// Neither grants anything identity.ts/edge did not already verify, and neither is a
// policy engine: it only makes the User→…→Resource chain observable and testable.

import type { VerifiedIdentity } from "./identity.js";

/** A role label is a coarse, PROJECTED view of a scope set — never a stored entity. */
export type PrincipalRole = "owner" | "editor" | "viewer" | "member";

/**
 * The authenticated, trusted projection of a membership for the current request.
 * It is derived ONLY from a VerifiedIdentity (which the edge already authenticated),
 * so it can never assert an identity the bearer did not prove.
 */
export interface Principal {
  readonly tenantId: string;
  readonly actorId: string;
  readonly scopes: readonly string[];
  /** Projected from scopes (see roleFromScopes). Presentation/audit aid, not authority. */
  readonly role: PrincipalRole;
  /** Absolute expiry inherited from the verified bearer (epoch ms). */
  readonly expiresAt: number;
}

/** Deterministic authorization decision: allowed + a machine-readable reason. */
export interface AuthorizationDecision {
  readonly allowed: boolean;
  readonly reason: "GRANTED" | "SCOPE_DENIED" | "NO_ACTIVE_MEMBERSHIP";
}

/**
 * Project a role label from the membership scopes. This is a pure, ordered fold over
 * the scopes the identity already carries — it invents no new grant. The mapping is
 * documented and stable so it can be locked by a contract test:
 *   holds a write + delete/admin scope  -> "owner"
 *   holds a write scope                 -> "editor"
 *   holds only read scopes              -> "viewer"
 *   holds none                          -> "member"
 */
export function roleFromScopes(scopes: readonly string[]): PrincipalRole {
  const has = (pred: (s: string) => boolean): boolean => scopes.some(pred);
  if (has((s) => /(^|:)(admin|delete|owner)($|:)/.test(s)) && has((s) => s.endsWith(":write"))) return "owner";
  if (has((s) => s.endsWith(":write"))) return "editor";
  if (has((s) => s.endsWith(":read"))) return "viewer";
  return "member";
}

/**
 * Re-express a VerifiedIdentity as the request Principal. Fails closed on a missing
 * identity: there is no default/unauthenticated Principal, so the caller must treat a
 * null result as "no active membership" rather than an empty grant.
 */
export function resolvePrincipal(identity: VerifiedIdentity | null | undefined): Principal | null {
  if (!identity) return null;
  const scopes = [...identity.scopes];
  return {
    tenantId: identity.tenantId,
    actorId: identity.actorId,
    scopes,
    role: roleFromScopes(scopes),
    expiresAt: identity.exp,
  };
}

/**
 * Answer "WHAT MAY YOU DO?" for a single required scope. A Principal with no scopes,
 * or a null Principal (unauthenticated), is DENIED (fail closed) — never an implicit
 * allow. This is the authorization step; authentication already happened at the edge.
 */
export function authorize(principal: Principal | null, requiredScope: string): AuthorizationDecision {
  if (!principal) return { allowed: false, reason: "NO_ACTIVE_MEMBERSHIP" };
  if (principal.scopes.includes(requiredScope)) return { allowed: true, reason: "GRANTED" };
  return { allowed: false, reason: "SCOPE_DENIED" };
}

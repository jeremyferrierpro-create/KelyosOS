/**
 * KelyOS kernel — demo session WRITE adapter (Phase 4).
 *
 * Deliberately NARROW and SERVER-ONLY. `KernelStore` stays a read-only port; this
 * module adds only the two capabilities the governed demo path needs, both against
 * the EXISTING `kernel_sessions` table (no new table, no migration):
 *   - issue a short-lived demo session (opaque bearer, stored ONLY as HMAC hash);
 *   - revoke a session by its bearer token (sets revokedAt; idempotent).
 *
 * It also ensures a DEDICATED demo identity — its own tenant (`isDemo`) and a
 * `cockpit-demo` principal carrying ONLY the least-privilege scopes — that is
 * distinct from the shared `demo-operator` used by the seed/tests.
 *
 * The raw token NEVER touches logs or persistent storage; only `HMAC(secret, token)`
 * is written. Every prerequisite failure throws a fail-closed KernelError (503) so a
 * cookie is never set on a half-completed mint.
 */
import { and, eq, isNull } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelPrincipals,
  kernelSessions,
  kernelTenants,
} from "@/lib/db";
import { KernelError } from "./errors";
import { generateToken, hashToken } from "./token";
import { SCOPE } from "./types";

/** Dedicated demo tenant slug + principal label — never a real/shared identity. */
export const DEMO_TENANT_SLUG = "kelyos-cockpit-demo";
export const DEMO_PRINCIPAL_LABEL = "cockpit-demo";
/** Least privilege for the demo path: create + read missions, execute the read-only tools. */
export const DEMO_SCOPES: string[] = [SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute];

function needDb() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Persistance du runtime indisponible.");
  }
  return getDb();
}

export interface DemoIdentity {
  tenantId: string;
  principalId: string;
}

/**
 * Ensures the isolated demo tenant + dedicated principal exist and carry EXACTLY the
 * minimal demo scopes. Idempotent and non-destructive: it never touches other tenants
 * or principals, and only reconciles scopes on the dedicated `cockpit-demo` principal.
 */
export async function ensureDemoIdentity(): Promise<DemoIdentity> {
  const db = needDb();

  let [tenant] = await db.select().from(kernelTenants).where(eq(kernelTenants.slug, DEMO_TENANT_SLUG)).limit(1);
  if (!tenant) {
    [tenant] = await db
      .insert(kernelTenants)
      .values({ slug: DEMO_TENANT_SLUG, name: "Kelyos Cockpit Demo (session navigateur bornée)", isDemo: true })
      .returning();
  }

  const principals = await db.select().from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenant.id));
  let principal = principals.find((p) => p.label === DEMO_PRINCIPAL_LABEL);
  if (!principal) {
    [principal] = await db
      .insert(kernelPrincipals)
      .values({ tenantId: tenant.id, label: DEMO_PRINCIPAL_LABEL, kind: "human", scopes: DEMO_SCOPES })
      .returning();
  } else if (
    principal.scopes.length !== DEMO_SCOPES.length ||
    !DEMO_SCOPES.every((s) => principal!.scopes.includes(s))
  ) {
    // Reconcile ONLY the dedicated demo principal to the minimal set (never widen beyond it).
    [principal] = await db
      .update(kernelPrincipals)
      .set({ scopes: DEMO_SCOPES })
      .where(eq(kernelPrincipals.id, principal.id))
      .returning();
  }

  return { tenantId: tenant.id, principalId: principal.id };
}

export interface IssuedSession {
  /** Opaque raw bearer — returned ONCE to be set as an HttpOnly cookie, never persisted/logged. */
  token: string;
  sessionId: string;
  expiresAt: string;
}

/**
 * Mints a short-lived demo session for the given identity. The raw token is hashed
 * (HMAC) before storage; only the hash is written. Throws fail-closed on any DB or
 * secret failure so the caller must NOT set a cookie.
 */
export async function issueDemoSession(identity: DemoIdentity, ttlMs: number): Promise<IssuedSession> {
  const db = needDb();
  const token = generateToken();
  const tokenHash = await hashToken(token); // fail-closed if KELYOS_RUNTIME_SECRET absent
  const expiresAt = new Date(Date.now() + ttlMs);
  const [row] = await db
    .insert(kernelSessions)
    .values({ principalId: identity.principalId, tenantId: identity.tenantId, tokenHash, expiresAt })
    .returning();
  return { token, sessionId: row.id, expiresAt: row.expiresAt!.toISOString() };
}

/**
 * Revokes the session matching this raw bearer token (sets revokedAt). Idempotent: a
 * second call on an already-revoked/unknown token is a no-op returning false. Never
 * touches sessions of other principals (the hash is unique to this one session).
 */
export async function revokeDemoSession(rawToken: string): Promise<boolean> {
  const db = needDb();
  const tokenHash = await hashToken(rawToken);
  const rows = await db
    .update(kernelSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(kernelSessions.tokenHash, tokenHash), isNull(kernelSessions.revokedAt)))
    .returning({ id: kernelSessions.id });
  return rows.length > 0;
}

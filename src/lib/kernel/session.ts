/**
 * KelyOS kernel — session WRITE adapter (Phase 4 + feature 005 US2).
 *
 * Deliberately NARROW and SERVER-ONLY. `KernelStore` stays a read-only port; this
 * module owns every server-side mutation of the EXISTING `kernel_sessions` table
 * (no new table, no migration). Capabilities:
 *   - issue a session (opaque bearer stored ONLY as an HMAC hash; demo AND real path);
 *   - revoke ONE session by its bearer token (sets revokedAt; idempotent);
 *   - revoke ALL sessions of a principal (global revocation, via `principal_id` index;
 *     idempotent and non-destructive of other principals);
 *   - slide a live real session's expiry (server-authoritative, never past the absolute
 *     cap, and NEVER touching identity/tenant/scopes — so renewal cannot elevate).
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
import { realSessionAbsoluteTtlMs, realSessionTtlMs } from "./config";
import { SCOPE } from "./types";

/** Dedicated demo tenant slug + principal label — never a real/shared identity. */
export const DEMO_TENANT_SLUG = "kelyos-cockpit-demo";
export const DEMO_PRINCIPAL_LABEL = "cockpit-demo";
/**
 * Least privilege for the demo path: create + read missions, execute the read-only tools,
 * and READ/SCAN the tenant's own derived alerts. Feature 021 (décision écrite 3, arbitrage D7) :
 * sans `notification:*` serveur-seule, la capacité serait spécifiée mais INATTEIGNABLE depuis
 * l'écran ARIA (§11.3 du mandat : « implémenté » veut dire atteignable). Ces deux portées
 * n'ouvrent AUCUN domaine métier — le compte démo ne porte ni `erp:read`, ni `production:read`,
 * ni `crm:read`, et verra donc ces sources déclarées non lues plutôt que lues par surprise.
 * Le test qui épingle cette liste (`session.test.ts`) est mis à jour dans la MÊME décision.
 */
export const DEMO_SCOPES: string[] = [
  SCOPE.missionRead,
  SCOPE.missionWrite,
  SCOPE.toolExecute,
  SCOPE.notificationRead,
  SCOPE.notificationWrite,
  // Feature 022 — LECTURE seule, et c'est mesuré : `mail:write` n'est accordé qu'aux principaux
  // portant DÉJÀ `erp:read` (migration 0021), or le compte de démonstration ne porte aucun domaine
  // commercial (décision 018, épinglée ci-dessous). Le donner quand même rendrait la capacité
  // « atteignable » sans qu'elle puisse aboutir — une promesse creuse, pas une livraison.
  SCOPE.mailRead,
  // Feature 046 (FR-009, arbitrage G6) — le catalogue runtime passe sous session + portée.
  // La section « Catalogue » du cockpit est une surface DÉMONTREE et livrée (LOT 22/23) : sans
  // cette LECTURE, chaque visiteur démo verrait un 403 à la place du catalogue — une régression
  // fonctionnelle créée par la garde, ce qu'une garde ne doit jamais faire. Le présent acquis
  // était ANONYME sur ces trois voies ; accorder `runtime:read` au seul tenant démo est donc
  // STRICTEMENT plus étroit qu'avant, et ne touche aucun domaine métier (`erp/crm/production`).
  // Les deux tests qui épinglent cette liste (`session.test.ts`, `session-lifecycle.test.ts`)
  // sont mis à jour dans la MÊME décision, comme la règle 021 l'exige.
  SCOPE.runtimeRead,
  // Spec 060 — la voix est une surface démontrée du cockpit : sans ces deux
  // portées, `/api/voice/status` répond 403 → `enginesReady` reste faux → le
  // micro est mort pour tout visiteur démo (mesuré 15/11). `ensureDemoIdentity`
  // réécrit les scopes à DEMO_SCOPES à chaque session : sans elles ici, la
  // migration 0035 est annulée à la connexion suivante.
  // `os:execute` reste HORS démo : parler n'est pas piloter le poste — le
  // contrôle Windows exige un compte réel (T030/FR-009).
  SCOPE.voiceRead,
  SCOPE.voiceWrite,
];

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

/** Structural identity a session can be minted for (demo OR real principal). */
export type SessionIdentity = { tenantId: string; principalId: string };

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
 * Mints a session for the given identity (generic write used by BOTH the demo path
 * and the real-login path — feature 005 US1). The raw token is hashed (HMAC) before
 * storage; only the hash is written. Throws fail-closed on any DB or secret failure
 * so the caller must NOT set a cookie. `ttlMs` is ALWAYS server-supplied.
 */
export async function mintSession(identity: SessionIdentity, ttlMs: number): Promise<IssuedSession> {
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
 * Mints a short-lived demo session for the given identity. Delegates to the generic
 * `mintSession` — behavior identical to the previously proven Phase 4 path.
 */
export async function issueDemoSession(identity: DemoIdentity, ttlMs: number): Promise<IssuedSession> {
  return mintSession(identity, ttlMs);
}

/**
 * Revokes the session matching this raw bearer token (sets revokedAt). Idempotent: a
 * second call on an already-revoked/unknown token is a no-op returning false. Never
 * touches sessions of other principals (the hash is unique to this one session). This
 * is the server-side revocation — deleting the client cookie is NOT revocation.
 */
export async function revokeSession(rawToken: string): Promise<boolean> {
  const db = needDb();
  const tokenHash = await hashToken(rawToken);
  const rows = await db
    .update(kernelSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(kernelSessions.tokenHash, tokenHash), isNull(kernelSessions.revokedAt)))
    .returning({ id: kernelSessions.id });
  return rows.length > 0;
}

/** Back-compat alias — the demo logout path and its tests keep calling this name. */
export async function revokeDemoSession(rawToken: string): Promise<boolean> {
  return revokeSession(rawToken);
}

/**
 * GLOBAL revocation: marks every still-active session of ONE principal as revoked and
 * returns how many were cut. Uses the existing `principal_id` index (no migration), is
 * idempotent (a second call returns 0) and is non-destructive of OTHER principals' or
 * tenants' sessions (the WHERE is scoped strictly to this principal). Persisted missions
 * are never touched — this only flips `revoked_at`.
 */
export async function revokeAllSessionsForPrincipal(principalId: string): Promise<number> {
  const db = needDb();
  const rows = await db
    .update(kernelSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(kernelSessions.principalId, principalId), isNull(kernelSessions.revokedAt)))
    .returning({ id: kernelSessions.id });
  return rows.length;
}

export interface RenewInput {
  /** Current server time (ms epoch). */
  nowMs: number;
  /** Session creation time (ms epoch) — anchors the absolute cap. */
  createdAtMs: number;
  /** Current stored expiry (ms epoch) or null (unbounded). */
  currentExpiresAtMs: number | null;
  /** Sliding TTL (ms) — server config, NEVER client-supplied. */
  ttlMs: number;
  /** Absolute lifetime cap since creation (ms) — server config. */
  absoluteTtlMs: number;
}

export interface RenewResult {
  shouldRenew: boolean;
  /** Server-authoritative new expiry (ms epoch). Only meaningful when `shouldRenew`. */
  newExpiresAtMs: number | null;
}

/**
 * Pure, server-authoritative sliding-renewal computation (feature 005 US2, R8).
 *
 * Extends a live session's expiry to `min(now + ttl, createdAt + absolute)` on use, but
 * NEVER past the absolute cap, NEVER for an already-dead session, and NEVER as a
 * downgrade (an expiry already at/after the candidate is left untouched). It reasons
 * ONLY about time — identity/tenant/scopes never enter here, so renewal can never
 * elevate privileges or change the resolved actor.
 */
export function computeRenewedExpiry(input: RenewInput): RenewResult {
  const absoluteDeadline = input.createdAtMs + input.absoluteTtlMs;
  // Absolutely expired → refuse renewal (the caller must re-authenticate).
  if (input.nowMs >= absoluteDeadline) return { shouldRenew: false, newExpiresAtMs: null };
  const candidate = Math.min(input.nowMs + input.ttlMs, absoluteDeadline);
  if (input.currentExpiresAtMs !== null && input.currentExpiresAtMs >= candidate) {
    return { shouldRenew: false, newExpiresAtMs: null };
  }
  return { shouldRenew: true, newExpiresAtMs: candidate };
}

/**
 * Applies a best-effort sliding renewal to a live REAL session identified by its raw
 * bearer. Fail-closed on an absent store/secret (throws 503 via `needDb`/`hashToken`).
 * Unknown, revoked, or already-expired sessions are NEVER renewed (returns null). On a
 * successful renewal the stored `expires_at` is extended within the absolute cap and the
 * new ISO expiry returned; when no extension applies the current expiry is echoed back.
 * Touches ONLY `expires_at` — never principal/tenant/scopes.
 */
export async function renewSession(rawToken: string): Promise<string | null> {
  const db = needDb();
  const tokenHash = await hashToken(rawToken);
  const [row] = await db
    .select({ id: kernelSessions.id, createdAt: kernelSessions.createdAt, expiresAt: kernelSessions.expiresAt, revokedAt: kernelSessions.revokedAt })
    .from(kernelSessions)
    .where(eq(kernelSessions.tokenHash, tokenHash))
    .limit(1);
  if (!row || row.revokedAt) return null;
  const now = Date.now();
  if (row.expiresAt && row.expiresAt.getTime() <= now) return null;

  const { shouldRenew, newExpiresAtMs } = computeRenewedExpiry({
    nowMs: now,
    createdAtMs: row.createdAt.getTime(),
    currentExpiresAtMs: row.expiresAt ? row.expiresAt.getTime() : null,
    ttlMs: Math.min(realSessionTtlMs(), realSessionAbsoluteTtlMs()),
    absoluteTtlMs: realSessionAbsoluteTtlMs(),
  });
  if (!shouldRenew || newExpiresAtMs === null) {
    return row.expiresAt ? row.expiresAt.toISOString() : null;
  }
  const [updated] = await db
    .update(kernelSessions)
    .set({ expiresAt: new Date(newExpiresAtMs) })
    .where(eq(kernelSessions.id, row.id))
    .returning({ expiresAt: kernelSessions.expiresAt });
  return updated?.expiresAt ? updated.expiresAt.toISOString() : new Date(newExpiresAtMs).toISOString();
}


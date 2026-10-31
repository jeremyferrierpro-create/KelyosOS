/**
 * KelyOS kernel — identity ↔ principal mapping + credential lookup (feature 005, US1).
 *
 * SERVER-ONLY write/read adapter over the additive `kernel_identities` /
 * `kernel_credentials` tables. It deliberately mirrors the established `session.ts`
 * pattern (direct `getDb()` write, `KernelStore` stays a read-only port):
 *   - normalizeEmail : the single canonicalization used as the login key;
 *   - findLoginRecord : the ONE query that turns a presented e-mail into everything the
 *     login service needs (status, verification, Argon2id hash, demo flag) — server-side
 *     only, never exposed to the client;
 *   - provisionRealUser : creates a NON-demo tenant + principal + verified identity +
 *     Argon2id credential. Server-authoritative scopes and status (decision B):
 *     the client can NEVER widen them. Used by the integration test to seed a real
 *     account; there is NO public auto-registration in US1.
 *   - upgradeCredentialParams : opportunistic rehash after a parameter raise (R2).
 *
 * No password CLEAR and no raw token ever pass through or are logged here.
 */
import { eq } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelTenants,
} from "@/lib/db";
import { KernelError } from "./errors";
import { CURRENT_PARAMS_VERSION, hashPassword } from "./credentials";

/** Canonical login key: trim + lowercase. Single source of truth for e-mail matching. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Everything the login service needs to verify a presented credential — server-side only. */
export interface LoginRecord {
  principalId: string;
  tenantId: string;
  email: string;
  status: string; // active | pending | disabled
  emailVerifiedAt: string | null; // B4-bis : null = adresse non vérifiée
  passwordHash: string; // Argon2id self-describing hash
  paramsVersion: number;
  scopes: string[]; // server-owned; never taken from the client
  tenantIsDemo: boolean; // a demo tenant is never a real-login target
}

function needDb() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Persistance du runtime indisponible.");
  }
  return getDb();
}

/**
 * Resolves a presented e-mail to its login record (joining identity → principal →
 * credential → tenant). Returns null when no credential exists for that address — the
 * caller then emits the SAME generic 401 as a wrong password, never confirming whether
 * the address is known (FR: no account-existence leak).
 */
export async function findLoginRecord(email: string): Promise<LoginRecord | null> {
  const db = needDb();
  const normalized = normalizeEmail(email);
  const rows = await db
    .select({
      principalId: kernelIdentities.principalId,
      tenantId: kernelIdentities.tenantId,
      email: kernelIdentities.email,
      emailVerifiedAt: kernelIdentities.emailVerifiedAt,
      status: kernelPrincipals.status,
      scopes: kernelPrincipals.scopes,
      tenantIsDemo: kernelTenants.isDemo,
      passwordHash: kernelCredentials.passwordHash,
      paramsVersion: kernelCredentials.paramsVersion,
    })
    .from(kernelIdentities)
    .innerJoin(kernelPrincipals, eq(kernelPrincipals.id, kernelIdentities.principalId))
    .innerJoin(kernelCredentials, eq(kernelCredentials.principalId, kernelIdentities.principalId))
    .innerJoin(kernelTenants, eq(kernelTenants.id, kernelIdentities.tenantId))
    .where(eq(kernelIdentities.email, normalized))
    .limit(1);

  const r = rows[0];
  if (!r) return null;
  return {
    principalId: r.principalId,
    tenantId: r.tenantId,
    email: r.email,
    status: r.status,
    emailVerifiedAt: r.emailVerifiedAt ? r.emailVerifiedAt.toISOString() : null,
    passwordHash: r.passwordHash,
    paramsVersion: r.paramsVersion,
    scopes: r.scopes,
    tenantIsDemo: r.tenantIsDemo,
  };
}

export interface ProvisionOptions {
  email: string;
  password: string;
  tenantSlug: string;
  label: string;
  /** Server-authoritative grants. Default = least privilege, no tool:execute (decision B). */
  scopes?: string[];
  status?: "active" | "pending" | "disabled";
  /** B4-bis: when false the identity is left unverified (emailVerifiedAt null). */
  verified?: boolean;
}

export interface ProvisionedUser {
  tenantId: string;
  principalId: string;
  identityId: string;
}

/**
 * Default server-owned grants for a freshly provisioned real user (decision B: no tool:execute).
 *
 * Feature 021 : `notification:read` SEULEMENT. La règle posée en base par la migration 0020
 * est respectée à l'identique — la lecture des alertes va avec `mission:read`, l'écriture
 * (`notification:write`) avec `mission:write` que ce compte ne porte pas. Un utilisateur
 * provisionné sans outil ne peut donc pas fermer/éteindre une alerte. Liste épinglée par
 * `scripts/provision-operator.test.ts`, mise à jour dans la MÊME décision.
 */
export const DEFAULT_REAL_USER_SCOPES: string[] = ["identity:read", "mission:read", "notification:read", "mail:read"];

/**
 * Creates a NON-demo tenant (if absent) + human principal + identity + Argon2id
 * credential. Idempotent on the tenant slug; identity e-mail is unique. NEVER widens
 * scopes from caller-supplied client input — only server code passes `scopes`.
 */
export async function provisionRealUser(opts: ProvisionOptions): Promise<ProvisionedUser> {
  const db = needDb();
  const normalized = normalizeEmail(opts.email);
  const status = opts.status ?? "active";
  const scopes = opts.scopes ?? DEFAULT_REAL_USER_SCOPES;

  let [tenant] = await db.select().from(kernelTenants).where(eq(kernelTenants.slug, opts.tenantSlug)).limit(1);
  if (!tenant) {
    [tenant] = await db
      .insert(kernelTenants)
      .values({ slug: opts.tenantSlug, name: opts.tenantSlug, isDemo: false })
      .returning();
  }

  const [principal] = await db
    .insert(kernelPrincipals)
    .values({ tenantId: tenant.id, label: opts.label, kind: "human", scopes, status })
    .returning();

  const [identity] = await db
    .insert(kernelIdentities)
    .values({
      principalId: principal.id,
      tenantId: tenant.id,
      email: normalized,
      emailVerifiedAt: opts.verified === false ? null : new Date(),
    })
    .returning();

  const passwordHash = await hashPassword(opts.password);
  await db.insert(kernelCredentials).values({
    principalId: principal.id,
    passwordHash,
    paramsVersion: CURRENT_PARAMS_VERSION,
  });

  return { tenantId: tenant.id, principalId: principal.id, identityId: identity.id };
}

/**
 * Nombre de justificatifs de connexion existants — sert UNIQUEMENT à décider si
 * l'inscription initiale est encore ouverte (feature 013bis). Lecture bornée à une
 * ligne : on a seulement besoin de savoir « zéro ou pas », jamais du total exact.
 * Fail-closed : sans persistance, l'appelant reçoit une erreur, pas un « zéro optimiste ».
 */
export async function countCredentials(): Promise<number> {
  const db = needDb();
  const rows = await db.select({ principalId: kernelCredentials.principalId }).from(kernelCredentials).limit(1);
  return rows.length;
}

/**
 * Opportunistic parameter upgrade (R2): after a successful login whose stored hash was
 * produced at a weaker cost, rewrite the hash at the current parameters. Bounded, never
 * blocks the login if it fails (the caller catches).
 */
export async function upgradeCredentialParams(principalId: string, password: string): Promise<void> {
  const db = needDb();
  const passwordHash = await hashPassword(password);
  await db
    .update(kernelCredentials)
    .set({ passwordHash, paramsVersion: CURRENT_PARAMS_VERSION, updatedAt: new Date() })
    .where(eq(kernelCredentials.principalId, principalId));
}

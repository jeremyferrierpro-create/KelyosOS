/**
 * KelyOS kernel — real login service (feature 005, US1). SERVER-ONLY.
 *
 * Turns a presented (e-mail, password) into a minted session ONLY when every
 * server-side check passes. Fail-closed by construction and non-enumerating:
 *
 *  1. Refuses (503) unless the runtime secret AND the persistence store are configured.
 *  2. Progressive rate limit per account (+ best-effort per IP) BEFORE touching the DB,
 *     so brute forcing is throttled without revealing anything about the account.
 *  3. Resolves the credential and verifies the password with Argon2id.
 *  4. Requires status === "active", a verified e-mail (B4-bis), and a NON-demo tenant.
 *  5. Mints the session (server-supplied TTL/R8) — scopes are ALREADY server-owned on
 *     the principal (resolveAuth re-reads them from the DB later), so nothing the client
 *     sends can widen authorization.
 *
 * ANY credential failure — unknown address, wrong password, pending, disabled,
 * unverified, demo tenant — yields the SAME generic 401 ("Identifiants invalides.").
 * The response NEVER distinguishes them, so it leaks no account-existence signal. The
 * raw bearer is returned once for the HttpOnly cookie and never logged.
 */
import { isDatabaseConfigured } from "@/lib/db";
import { KernelError } from "./errors";
import { runtimeSecret, realSessionTtlMs, realSessionAbsoluteTtlMs } from "./config";
import { needsRehash, verifyPassword } from "./credentials";
import { findLoginRecord, normalizeEmail, upgradeCredentialParams, type LoginRecord } from "./identities";
import { mintSession } from "./session";
import { recordFailure, recordSuccess, retryAfterMs } from "./ratelimit";

/** Single generic 401 message — identical for every credential failure. */
const GENERIC_FAILURE = "Identifiants invalides.";

export interface LoginInput {
  email: string;
  password: string;
  /** Best-effort source IP for the secondary rate-limit key (client-forgeable, see ratelimit.ts). */
  ip?: string | null;
}

export interface LoginResult {
  /** Opaque raw bearer — returned ONCE for the HttpOnly cookie, never persisted/logged. */
  token: string;
  expiresAt: string;
  ttlMs: number;
  principalId: string;
  tenantId: string;
  scopes: string[];
}

/** The three server-side account-state gates a real login must clear (subset of LoginRecord). */
export type LoginGate = Pick<LoginRecord, "tenantIsDemo" | "status" | "emailVerifiedAt">;

/** A credential that passes every server gate is one that may start a session. */
export function isLoginable(rec: LoginGate): boolean {
  return !rec.tenantIsDemo && rec.status === "active" && rec.emailVerifiedAt !== null;
}

export async function login(input: LoginInput): Promise<LoginResult> {
  // 1. Fail-closed prerequisites (never half-mint on a missing secret/store).
  if (!runtimeSecret()) {
    throw KernelError.unavailable("Authentification du runtime non configurée.");
  }
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Persistance du runtime indisponible.");
  }

  const email = normalizeEmail(input.email);
  const acctKey = `acct:${email}`;
  const ipKey = input.ip ? `ip:${input.ip}` : null;

  // 2. Rate limit before any credential work.
  const waitAcct = retryAfterMs(acctKey);
  const waitIp = ipKey ? retryAfterMs(ipKey) : 0;
  const wait = Math.max(waitAcct, waitIp);
  if (wait > 0) throw KernelError.rateLimited("Trop de tentatives. Réessayez plus tard.", wait);

  const deny = (): never => {
    recordFailure(acctKey);
    if (ipKey) recordFailure(ipKey);
    throw KernelError.unauthorized(GENERIC_FAILURE);
  };

  // 3. Resolve + verify the credential (Argon2id, constant-time, fail-closed).
  const rec = await findLoginRecord(email);
  if (!rec) deny();

  const valid = await verifyPassword(input.password, rec!.passwordHash);
  if (!valid) deny();

  // 4. Server-side account state (same generic denial — no existence/state leak).
  if (!isLoginable(rec!)) deny();

  // 5. Success — reset the throttle, opportunistic rehash (R2), then mint the session.
  recordSuccess(acctKey);
  if (ipKey) recordSuccess(ipKey);

  if (needsRehash(rec!.passwordHash)) {
    try {
      await upgradeCredentialParams(rec!.principalId, input.password);
    } catch {
      // A failed rehash must NEVER block an otherwise-valid login.
    }
  }

  const ttlMs = Math.min(realSessionTtlMs(), realSessionAbsoluteTtlMs());
  const issued = await mintSession({ tenantId: rec!.tenantId, principalId: rec!.principalId }, ttlMs);

  return {
    token: issued.token,
    expiresAt: issued.expiresAt,
    ttlMs,
    principalId: rec!.principalId,
    tenantId: rec!.tenantId,
    scopes: rec!.scopes,
  };
}

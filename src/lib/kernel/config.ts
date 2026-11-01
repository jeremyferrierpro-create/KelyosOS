/**
 * KelyOS kernel — configuration (Phase 1 : Fondation technique et frontière de sécurité).
 *
 * Server-side only. Reads runtime flags from the environment without throwing at
 * import so the app keeps booting offline (mirrors the existing optional-DB and
 * optional-ENCRYPTION_KEY conventions). The runtime auth secret must NEVER reach
 * the browser and must NEVER be stored in localStorage.
 */

/** Opaque session-token secret used to HMAC-hash stored tokens. Server-only. */
export function runtimeSecret(): string | null {
  const raw = process.env.KELYOS_RUNTIME_SECRET?.trim();
  return raw && raw.length >= 32 ? raw : null;
}

/**
 * Feature 039 (C-118) — RACINE MÈRE de l'atelier (FR-002). Une seule valeur côté serveur,
 * lue depuis `KELYOS_WORKSHOP_ROOT`, sous laquelle VIT chaque racine de projet. Elle DOIT
 * être **hors du dépôt** (FR-010, D2) : sinon la sandbox retomberait sur le défaut qu'elle
 * ferme. **Fail-closed** (FR-014) : absente/vide → `null`, la résolution dira
 * `workshop_root_missing` et **n'écrira rien** — jamais un repli sur `process.cwd()`.
 * Le module ne valide pas ici le caractère absolu : c'est la résolution pure
 * (`resolveProjectRoot`) qui nomme le refus, pour garder la règle à un seul endroit.
 */
export function workshopRoot(): string | null {
  const raw = process.env.KELYOS_WORKSHOP_ROOT?.trim();
  return raw && raw.length > 0 ? raw : null;
}

/** True when the governed kernel can authenticate session tokens. */
export function isAuthConfigured(): boolean {
  return runtimeSecret() !== null;
}

/** Default per-operation timeout (ms) for the execution/observation loop. */
export function runtimeTimeoutMs(): number {
  const raw = Number(process.env.KELYOS_RUNTIME_TIMEOUT_MS ?? "");
  return Number.isFinite(raw) && raw > 0 && raw <= 120_000 ? raw : 30_000;
}

/** Correlation id header (inbound and outbound). */
export const CORRELATION_HEADER = "x-kelyos-correlation-id";
/** Bearer scope separator used by the authorization edge. */
export const AUTH_HEADER = "authorization";

/**
 * Fail-closed gate for the isolated DEMO browser session (Phase 4).
 *
 * A session of demonstration is emitted ONLY when explicitly enabled AND outside
 * production. Absent, empty, malformed, or contradictory configuration yields
 * `false` — never an implicit allow. An environment variable is NOT authentication:
 * this only permits the bounded demo path; it never proves who the caller is.
 */
export function demoEnabled(): boolean {
  const flag = process.env.KELYOS_DEMO_ENABLED?.trim();
  if (flag !== "1") return false;
  if (process.env.NODE_ENV === "production") return false;
  return true;
}

/**
 * Bootstrap flag for the ONE-SHOT creation of the first operator account (013bis).
 *
 * By default the initial registration is reachable from the loopback only; this flag is
 * the explicit, auditable way to allow it on a remote deployment (first boot of a hosted
 * instance). It never re-opens an instance that already has an account — that decision
 * belongs to `bootstrapAvailability`, not here. Kept OUT of the demo flag on purpose:
 * the demo path is refused in production, the bootstrap is not.
 */
export function bootstrapEnabled(): boolean {
  return process.env.KELYOS_BOOTSTRAP_ENABLED?.trim() === "1";
}

/** Short-lived demo session TTL (ms). Bounded server-side; the client cannot extend it. */
export function demoSessionTtlMs(): number {
  const raw = Number(process.env.KELYOS_DEMO_TTL_MS ?? "");
  // Clamp to [60s, 30min]; default 30min. Never a client-supplied value.
  if (!Number.isFinite(raw) || raw <= 0) return 30 * 60 * 1000;
  return Math.min(Math.max(raw, 60_000), 30 * 60 * 1000);
}

/** Name of the HttpOnly cookie carrying the opaque demo bearer. */
export const SESSION_COOKIE = "kelyos_session";

/**
 * Phase 4H — TRANSPORT TRUST is decided ONLY by explicit, server-owned configuration,
 * NEVER by a client header on its own. Why: Next.js folds the client-settable
 * `x-forwarded-proto` into `req.nextUrl.protocol` (see `route-module.js` / `base-server.js`,
 * which use `??=` so a caller-supplied value wins), so reading that field would let a
 * direct HTTP caller flip the cookie `Secure` attribute — proven live in KELYOS_PHASE_4H.md.
 *
 * Two independent, default-OFF switches, each requiring a deliberate operator action:
 */

/**
 * `KELYOS_COOKIE_SECURE` — the operator declares this deployment is served exclusively
 * over HTTPS (transport known server-side, no forwarding proxy needed). Truthy values
 * force `Secure`. Anything else (absent/empty/`0`/malformed) is fail-closed to false.
 */
export function forceSecureCookies(): boolean {
  const v = process.env.KELYOS_COOKIE_SECURE?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "force";
}

/**
 * `KELYOS_TRUST_PROXY` — the operator declares that a specific, trusted TLS-terminating
 * reverse proxy forwards requests and authoritatively sets `X-Forwarded-Proto`. Only then
 * may the forwarded scheme be honored. No proxy is assumed trustworthy by default: absent
 * this explicit switch, forwarded headers are ignored (fail-closed). Malformed/other values
 * are false.
 *
 * Phase 4I limit (§7 / Objective C): this switch is NOT by itself a security boundary. When
 * enabled, the forwarded scheme is honored VERBATIM, so a client that reaches the app
 * DIRECTLY (bypassing the proxy) can still forge `X-Forwarded-Proto` and influence the
 * decision. The app has no reliable way to tell a proxy request from a direct one, and
 * `Host`/`Origin`/`X-Forwarded-Proto` must NOT be used as proof of proxy identity. Safe use
 * REQUIRES infrastructure that (1) makes the app reachable ONLY from the proxy (loopback/
 * UDS bind) and (2) has the proxy OVERWRITE inbound forwarded headers. Until that topology
 * is proven, enabling this flag is a documented RISK, not a recommended production config.
 */
export function isTrustedProxyEnabled(): boolean {
  const v = process.env.KELYOS_TRUST_PROXY?.trim().toLowerCase();
  return v === "1" || v === "true";
}

/**
 * Network reachability for the DEMO emission endpoint (§4.1).
 *
 * A dev-mode demo session must NOT be mintable by an arbitrary network visitor: the
 * runtime secret/`Origin` checks do not by themselves restrict WHO can reach the
 * endpoint, and `next dev` may bind beyond loopback. So emission is allowed ONLY from a
 * loopback host, unless extra hosts are EXPLICITLY allowlisted via
 * `KELYOS_DEMO_ALLOWED_ORIGINS` (comma-separated hostnames). This is fail-closed: an
 * unexpected host is refused, never silently permitted. (A host allowlist limits reach;
 * it is still NOT authentication — see §4.1.)
 */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Strips an IPv4/IPv6 port from a host header value, preserving `[::1]` brackets. */
export function hostNoPort(host: string | null | undefined): string {
  const h = (host ?? "").trim().toLowerCase();
  if (!h) return "";
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end >= 0 ? h.slice(0, end + 1) : h;
  }
  const colon = h.lastIndexOf(":");
  return colon > 0 ? h.slice(0, colon) : h;
}

/** True when the host is a loopback address. */
export function isLoopbackHost(host: string | null | undefined): boolean {
  return LOOPBACK_HOSTS.has(hostNoPort(host));
}

/** Explicitly allowlisted demo hosts (lowercased), from `KELYOS_DEMO_ALLOWED_ORIGINS`. */
export function demoAllowedHosts(): string[] {
  return (process.env.KELYOS_DEMO_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// FEATURE 005 — AUTHENTIFICATION RÉELLE (US1). Server-only, fail-closed.
// These knobs are DISTINCT from the demo path above: a real authenticated
// session is minted only after a server-verified Argon2id credential check.
// Absent/empty/malformed values NEVER widen a bound — they fall back to the
// documented safe default (default-deny / least privilege).
// ---------------------------------------------------------------------------

/** Clamps a positive-integer env value to [min,max], `def` when absent/invalid. */
function clampedNum(raw: string | undefined, def: number, min: number, max: number): number {
  const n = Number((raw ?? "").trim());
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.max(Math.floor(n), min), max);
}

/**
 * Real-session TTL (ms) — R8. Distinct from the bounded demo clamp. Sliding renewal
 * resets expiry at each authenticated use, but NEVER beyond the absolute cap below.
 * Default ≈8h; clamped to [5min, 24h]. Never a client-supplied value.
 */
export function realSessionTtlMs(): number {
  return clampedNum(process.env.KELYOS_SESSION_TTL_MS, 8 * 60 * 60 * 1000, 5 * 60 * 1000, 24 * 60 * 60 * 1000);
}

/** Absolute session lifetime cap (ms) since creation — R8. Default 30 days; never permanent. */
export function realSessionAbsoluteTtlMs(): number {
  const oneDay = 24 * 60 * 60 * 1000;
  return clampedNum(process.env.KELYOS_SESSION_ABSOLUTE_TTL_MS, 30 * oneDay, oneDay, 90 * oneDay);
}

/**
 * Argon2id parameters — R2 (OWASP-first-choice default: m=19456 KiB, t=2, p=1).
 * Version-tagged in the stored hash so a later parameter raise triggers an
 * opportunistic rehash on next successful login (see credentials.needsRehash).
 */
export function argon2Params(): { memoryCost: number; timeCost: number; parallelism: number } {
  return {
    memoryCost: clampedNum(process.env.KELYOS_ARGON2_MEMORY_KIB, 19456, 8192, 1024 * 1024),
    timeCost: clampedNum(process.env.KELYOS_ARGON2_TIME_COST, 2, 1, 32),
    parallelism: clampedNum(process.env.KELYOS_ARGON2_PARALLELISM, 1, 1, 8),
  };
}

/**
 * Login rate limiting — R3. Progressive TEMPORARY lockout, never permanent.
 * In-process best-effort control (see auth/ratelimit.ts) layered on the Argon2id
 * cost and generic error responses; it is defense-in-depth, NOT the sole boundary.
 */
export function loginRateLimit(): { windowMs: number; maxAttempts: number; baseBackoffMs: number; maxBackoffMs: number } {
  const minute = 60 * 1000;
  return {
    windowMs: clampedNum(process.env.KELYOS_LOGIN_RATELIST_WINDOW_MS, 15 * minute, minute, 60 * minute),
    maxAttempts: clampedNum(process.env.KELYOS_LOGIN_RATELIST_MAX_ATTEMPTS, 10, 3, 100),
    baseBackoffMs: clampedNum(process.env.KELYOS_LOGIN_RATELIST_BACKOFF_MS, 1000, 100, 60_000),
    maxBackoffMs: clampedNum(process.env.KELYOS_LOGIN_RATELIST_MAX_BACKOFF_MS, 60_000, 1000, 15 * minute),
  };
}



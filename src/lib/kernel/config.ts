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



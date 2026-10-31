/**
 * KelyOS kernel — demo session cookie helpers (Phase 4, SERVER-ONLY).
 *
 * The browser NEVER sees the bearer: it lives only in an HttpOnly cookie that these
 * helpers read on the server and hand to `resolveAuth` as a reconstructed
 * `Authorization: Bearer <token>` value. `cookies.ts` is imported only by server
 * route handlers; it must never be imported from client code.
 *
 * The same-origin / Sec-Fetch-Site check is a COMPLEMENTARY request guard against
 * CSRF — it is NOT an identity proof (see §4.1/§4.2 of the Phase 4 decision). Identity
 * comes solely from the server-validated session.
 */
import type { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, demoAllowedHosts, forceSecureCookies, hostNoPort, isLoopbackHost, isTrustedProxyEnabled } from "./config";
import { KernelError } from "./errors";

/** Reconstructs the `Authorization` value the kernel edge expects, from the HttpOnly cookie. */
export function sessionBearer(req: NextRequest): string | null {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  return token ? `Bearer ${token}` : null;
}

/** Raw bearer token from the cookie (for revocation), or null. */
export function sessionToken(req: NextRequest): string | null {
  return req.cookies.get(SESSION_COOKIE)?.value ?? null;
}

/**
 * Whether the session cookie may be marked `Secure`, decided ONLY by explicit,
 * server-owned configuration — never by a client header on its own (Phase 4H, §3).
 *
 * The trap this closes: `req.nextUrl.protocol` is NOT a trustworthy TLS signal in Next.js
 * 16.2.6 — the server builds it from the request's `x-forwarded-proto` header, and
 * `base-server.ts` fills that header with `??=`, so a value the CLIENT sent is preserved
 * over the socket-derived one. A direct plain-HTTP caller can therefore forge
 * `x-forwarded-proto: https` and flip `Secure` (proven live in KELYOS_PHASE_4H.md). The
 * Phase 4G code read `req.nextUrl.protocol` unconditionally and so did not actually remove
 * that header trust.
 *
 * Contract for the scenarios actually retained in this repo:
 *  - Dev HTTP on loopback (A): neither switch set → `false` (keeps the local flow working,
 *    §4.4) and a forged forwarded header is ignored.
 *  - Prod (D): the demo mint is refused outright, so no session cookie is ever issued.
 *  - Direct-HTTPS deployment (B): the operator sets `KELYOS_COOKIE_SECURE` → forced `true`.
 *  - Trusted TLS-terminating reverse proxy (C): only if the operator explicitly declares it
 *    via `KELYOS_TRUST_PROXY`, the forwarded scheme is honored. Absent that declaration no
 *    proxy is assumed trustworthy and forwarded headers are ignored (fail-closed).
 */
export function isSecureRequest(req: NextRequest): boolean {
  // 1. Explicit operator override for an all-HTTPS deployment (server-owned, not client-driven).
  if (forceSecureCookies()) return true;
  // 2. Without an explicitly trusted proxy, a client-supplied forwarded header proves nothing.
  if (!isTrustedProxyEnabled()) return false;
  // 3. A trusted proxy IS declared, so its authoritative forwarded scheme may be honored.
  //    Phase 4I caveat: this reads nextUrl.protocol VERBATIM, which Next folds from any
  //    `x-forwarded-proto` present on the request. If a client can reach the app directly
  //    (not only via the declared proxy), it can still forge that header. The flag is only
  //    safe in a topology where the app is reachable EXCLUSIVELY from a proxy that overwrites
  //    inbound forwarded headers — an infrastructure guarantee the app cannot self-verify.
  return req.nextUrl.protocol === "https:";
}

/** Sets the HttpOnly session cookie. `Secure` only when the transport is HTTPS. */
export function setSessionCookie(res: NextResponse, token: string, maxAgeSec: number, secure: boolean): void {
  res.cookies.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: maxAgeSec,
  });
}

/** Expires (clears) the session cookie on logout. */
export function clearSessionCookie(res: NextResponse, secure: boolean): void {
  res.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
  });
}

/** Lowercased `host[:port]` (trailing dot stripped), or null when there is nothing usable. */
function normalizeHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase().replace(/\.+$/, "");
  return trimmed === "" ? null : trimmed;
}

/** `host[:port]` of an absolute Origin, or null when the value is not a parseable URL (`"null"`). */
function originHostOf(origin: string): string | null {
  try {
    return normalizeHost(new URL(origin).host);
  } catch {
    return null;
  }
}

/**
 * Hosts a same-origin browser request may legitimately carry.
 *
 * `req.nextUrl.host` ALONE is not trustworthy here: Next normalizes it to the server's
 * own binding name, so a server bound to `localhost` rejected EVERY request addressed by
 * the user as `127.0.0.1` — `POST /api/auth/login` answered `403 forbidden` while the same
 * body with `Origin: http://localhost:3000` reached the Argon2id check (reproduced live on
 * :3000). The inbound `host` header is how the client actually addressed us, which is the
 * same lesson already encoded in `assertDemoReachable` (Phase 4F): prefer the inbound
 * `host`, and keep the bound name as a fallback for adapters that omit it. A forwarded
 * host is honored only when the operator explicitly declared a trusted proxy.
 */
function acceptedOriginHosts(req: NextRequest): string[] {
  const hosts = new Set<string>();
  const inbound = normalizeHost(req.headers.get("host"));
  if (inbound) hosts.add(inbound);
  const bound = normalizeHost(req.nextUrl.host);
  if (bound) hosts.add(bound);
  if (isTrustedProxyEnabled()) {
    const forwarded = normalizeHost(req.headers.get("x-forwarded-host")?.split(",")[0] ?? null);
    if (forwarded) hosts.add(forwarded);
  }
  return [...hosts];
}

/**
 * Complementary CSRF guard for state-changing (mutating) requests. Rejects a request
 * whose `Origin` is present but does not match a host the request was addressed to, or
 * whose `Sec-Fetch-Site` is explicitly `cross-site`. Same-origin local requests and
 * non-browser calls (no Origin) are allowed through to the real edge, where the
 * server-validated session remains the actual authority.
 */
export function assertTrustedOrigin(req: NextRequest): void {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    throw KernelError.forbidden("Origine de requête non autorisée.");
  }
  const origin = req.headers.get("origin");
  if (!origin) return;

  const originHost = originHostOf(origin);
  const accepted = acceptedOriginHosts(req);
  if (!originHost || accepted.length === 0 || !accepted.includes(originHost)) {
    // Server-side only: hostnames are not secrets, and a silent refusal here once cost
    // a full debugging round because the browser showed the same generic message.
    console.warn("[kelyos] origine refusée", { originHost, accepted });
    throw KernelError.forbidden("Origine de requête non autorisée.");
  }
}

/**
 * Fail-closed NETWORK gate for the demo emission endpoint (§4.1): the request must arrive
 * on a loopback host, unless that host is explicitly allowlisted. `next dev` may bind
 * beyond loopback, so this prevents an arbitrary LAN visitor from minting a demo session.
 * A host gate limits reachability — it is a network control, not authentication.
 *
 * Phase 4F fix: `req.nextUrl.host` is normalized by Next to the server's own binding
 * (typically loopback) even when a LAN client addressed the server by its LAN IP, so it
 * is NOT a trustworthy reachability signal. The inbound `host` header reflects how the
 * client actually addressed the server and is therefore used as the authoritative,
 * fail-closed signal (a same-origin browser request sends the same host it used, so
 * loopback dev still passes). NOTE: `host` is client-controlled and can be forged — this
 * is a reachability DETERRENT, not a hard network boundary. The definitive boundary is to
 * bind the dev server to loopback (`next dev -H 127.0.0.1`); demo is also refused outright
 * in production (`demoEnabled()` gate). See KELYOS_PHASE_4F.md §6.2.
 */
export function assertDemoReachable(req: NextRequest): void {
  const host = req.headers.get("host") || req.nextUrl.host;
  if (isLoopbackHost(host)) return;
  const name = hostNoPort(host);
  if (name && demoAllowedHosts().includes(name)) return;
  throw KernelError.forbidden("Hôte non autorisé pour le mode démonstration (boucle locale uniquement).");
}

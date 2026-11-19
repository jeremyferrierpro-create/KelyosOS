/**
 * Phase 4 — Campagne A (functional + fail-closed rules) unit tests.
 *
 * Covers the ISOLATED security logic that needs no live DB: the demo-enable gate, the
 * bounded TTL, the complementary origin guard, cookie→bearer reconstruction, and the
 * fail-closed behavior of the session write adapter when the store/secret is absent.
 * The full governed path (mint → BFF → real tool → Neon → re-read → revoke) is proven
 * by the live integration harness (Campagne B), not mocked here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { demoEnabled, demoSessionTtlMs, SESSION_COOKIE, hostNoPort, isLoopbackHost } from "./config";
import { assertTrustedOrigin, assertDemoReachable, sessionBearer, sessionToken, isSecureRequest } from "./cookies";
import { KernelError } from "./errors";
import { ensureDemoIdentity, issueDemoSession, revokeDemoSession, DEMO_SCOPES } from "./session";

function fakeReq(opts: {
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
  host?: string;
  protocol?: string;
}): NextRequest {
  return {
    cookies: { get: (n: string) => (opts.cookies && n in opts.cookies ? { value: opts.cookies[n] } : undefined) },
    headers: new Headers(opts.headers ?? {}),
    nextUrl: { host: opts.host ?? "localhost:3000", protocol: opts.protocol ?? "http:" },
  } as unknown as NextRequest;
}

describe("demoEnabled() — fail-closed demo gate", () => {
  beforeEach(() => {
    vi.stubEnv("KELYOS_DEMO_ENABLED", "");
    vi.stubEnv("NODE_ENV", "test");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses when the flag is absent/empty/malformed", () => {
    vi.stubEnv("KELYOS_DEMO_ENABLED", "");
    expect(demoEnabled()).toBe(false);
    vi.stubEnv("KELYOS_DEMO_ENABLED", "0");
    expect(demoEnabled()).toBe(false);
    vi.stubEnv("KELYOS_DEMO_ENABLED", "true");
    expect(demoEnabled()).toBe(false);
  });
  it("refuses in production even when explicitly enabled", () => {
    vi.stubEnv("KELYOS_DEMO_ENABLED", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(demoEnabled()).toBe(false);
  });
  it("allows only an explicit '1' outside production", () => {
    vi.stubEnv("KELYOS_DEMO_ENABLED", "1");
    vi.stubEnv("NODE_ENV", "development");
    expect(demoEnabled()).toBe(true);
  });
  it("accepts surrounding whitespace on the flag", () => {
    vi.stubEnv("KELYOS_DEMO_ENABLED", " 1 ");
    expect(demoEnabled()).toBe(true);
  });
});

describe("demoSessionTtlMs() — bounded server-side TTL", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("defaults to 30 minutes when unset/garbage", () => {
    vi.stubEnv("KELYOS_DEMO_TTL_MS", "");
    expect(demoSessionTtlMs()).toBe(30 * 60 * 1000);
    vi.stubEnv("KELYOS_DEMO_TTL_MS", "abc");
    expect(demoSessionTtlMs()).toBe(30 * 60 * 1000);
  });
  it("clamps to [60s, 30min]; the client can never extend it", () => {
    vi.stubEnv("KELYOS_DEMO_TTL_MS", "1");
    expect(demoSessionTtlMs()).toBe(60_000);
    vi.stubEnv("KELYOS_DEMO_TTL_MS", "999999999");
    expect(demoSessionTtlMs()).toBe(30 * 60 * 1000);
    vi.stubEnv("KELYOS_DEMO_TTL_MS", "120000");
    expect(demoSessionTtlMs()).toBe(120000);
  });
});

describe("assertTrustedOrigin() — complementary CSRF guard (not identity)", () => {
  it("rejects an explicit cross-site request", () => {
    expect(() => assertTrustedOrigin(fakeReq({ headers: { "sec-fetch-site": "cross-site" } }))).toThrow(KernelError);
  });
  it("rejects an Origin that does not match the host", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = fakeReq({ headers: { origin: "https://evil.example" }, host: "localhost:3000" });
    let threw = false;
    try {
      assertTrustedOrigin(req);
    } catch (e) {
      threw = true;
      expect((e as KernelError).status).toBe(403);
    }
    expect(threw).toBe(true);
    warn.mockRestore();
  });
  it("allows a same-origin request (Origin host == request host)", () => {
    const req = fakeReq({ headers: { origin: "http://localhost:3000" }, host: "localhost:3000" });
    expect(() => assertTrustedOrigin(req)).not.toThrow();
  });
  it("allows a non-browser call (no Origin) through to the real edge", () => {
    expect(() => assertTrustedOrigin(fakeReq({}))).not.toThrow();
  });
  it("accepts an Origin matching the inbound Host even when nextUrl is normalized to the binding", () => {
    // Régression 2026-10-28 : serveur lié à `localhost`, utilisateur adressant `127.0.0.1`.
    // `nextUrl.host` valait `localhost:3000` ⇒ tout login en 127.0.0.1 était refusé en 403.
    const req = fakeReq({
      headers: { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" },
      host: "localhost:3000",
    });
    expect(() => assertTrustedOrigin(req)).not.toThrow();
  });
  it("rejects an Origin matching neither the inbound Host nor the binding", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = fakeReq({
      headers: { origin: "https://evil.example", host: "127.0.0.1:3000" },
      host: "localhost:3000",
    });
    expect(() => assertTrustedOrigin(req)).toThrow(KernelError);
    warn.mockRestore();
  });
  it("normalizes host case and a trailing dot", () => {
    const req = fakeReq({ headers: { origin: "http://LOCALHOST:3000", host: "localhost:3000." }, host: "" });
    expect(() => assertTrustedOrigin(req)).not.toThrow();
  });
  it("rejects an opaque Origin (`null`) instead of crashing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = fakeReq({ headers: { origin: "null", host: "localhost:3000" }, host: "localhost:3000" });
    expect(() => assertTrustedOrigin(req)).toThrow(KernelError);
    warn.mockRestore();
  });
  it("rejects when no host can be established at all", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = fakeReq({ headers: { origin: "http://localhost:3000" }, host: "" });
    expect(() => assertTrustedOrigin(req)).toThrow(KernelError);
    warn.mockRestore();
  });
});

describe("cookie → bearer reconstruction (server-side only)", () => {
  it("builds an Authorization value from the HttpOnly cookie", () => {
    const req = fakeReq({ cookies: { [SESSION_COOKIE]: "abc123" } });
    expect(sessionBearer(req)).toBe("Bearer abc123");
    expect(sessionToken(req)).toBe("abc123");
  });
  it("yields null with no session cookie", () => {
    expect(sessionBearer(fakeReq({}))).toBeNull();
    expect(sessionToken(fakeReq({}))).toBeNull();
  });
});

describe("session write adapter — fail-closed without prerequisites", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("KELYOS_RUNTIME_SECRET", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const identity = { tenantId: "t", principalId: "p" };

  it("ensureDemoIdentity refuses when the store is not configured", async () => {
    await expect(ensureDemoIdentity()).rejects.toMatchObject({ code: "unavailable" });
  });
  it("issueDemoSession refuses (no cookie-worthy token) when the store is absent", async () => {
    await expect(issueDemoSession(identity, 30_000)).rejects.toMatchObject({ code: "unavailable" });
  });
  it("revokeDemoSession refuses when the store is absent", async () => {
    await expect(revokeDemoSession("tok")).rejects.toMatchObject({ code: "unavailable" });
  });
  it("grants ONLY the least-privilege demo scopes (no admin, no cross-tenant)", () => {
    // Feature 021 (décision écrite 3) : la liste est ÉPINGLÉE, donc tout élargissement se lit
    // ici et nulle part ailleurs. `notification:*` entre par la porte serveur pour rendre la
    // capacité atteignable depuis l'écran ; elle n'ouvre AUCUN domaine métier.
    expect(DEMO_SCOPES).toEqual([
      "mission:read",
      "mission:write",
      "tool:execute",
      "notification:read",
      "notification:write",
      // Feature 022 : LECTURE seule du mail — écrire exige `erp:read`, que la démo n'a pas.
      "mail:read",
      // Feature 046 : lecture du catalogue runtime, devenue conditionnée à la session.
      "runtime:read",
      // Spec 060 : voix démontrable — lecture/écriture session vocale.
      // `os:execute` reste exclu : parler n'est pas piloter le poste.
      "voice:read",
      "voice:write",
    ]);
    expect(DEMO_SCOPES).not.toContain("identity:read");
    expect(DEMO_SCOPES.every((s) => !s.includes("admin"))).toBe(true);
    // L'invariant qui justifie la décision : lire ses alertes ne donne pas accès à la
    // facturation, à la production ou au pipeline du tenant.
    for (const domain of ["erp:", "production:", "crm:", "project:", "identity:"]) {
      expect(DEMO_SCOPES.some((s) => s.startsWith(domain))).toBe(false);
    }
    // Feature 046 : `runtime:` n'est plus interdit en lecture, mais `runtime:write` (s'il
    // voyait le jour) et toute écriture runtime restent hors de la démo.
    expect(DEMO_SCOPES.filter((s) => s.startsWith("runtime:"))).toEqual(["runtime:read"]);
  });
});

describe("network reachability gate — demo emission is loopback-only unless allowlisted", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("hostNoPort / isLoopbackHost parse IPv4, IPv6 and named loopback", () => {
    expect(hostNoPort("localhost:3210")).toBe("localhost");
    expect(hostNoPort("127.0.0.1:3000")).toBe("127.0.0.1");
    expect(hostNoPort("[::1]:3000")).toBe("[::1]");
    expect(isLoopbackHost("localhost:3210")).toBe(true);
    expect(isLoopbackHost("[::1]:3000")).toBe(true);
    expect(isLoopbackHost("192.168.56.1:3210")).toBe(false);
  });

  it("allows loopback, refuses a LAN host (fail-closed)", () => {
    expect(() => assertDemoReachable(fakeReq({ host: "localhost:3210" }))).not.toThrow();
    let threw = false;
    try {
      assertDemoReachable(fakeReq({ host: "192.168.56.1:3210" }));
    } catch (e) {
      threw = true;
      expect((e as KernelError).status).toBe(403);
    }
    expect(threw).toBe(true);
  });

  it("admits an explicitly allowlisted host, and still refuses others", () => {
    vi.stubEnv("KELYOS_DEMO_ALLOWED_ORIGINS", "192.168.56.1");
    expect(() => assertDemoReachable(fakeReq({ host: "192.168.56.1:3210" }))).not.toThrow();
    expect(() => assertDemoReachable(fakeReq({ host: "10.0.0.9:3210" }))).toThrow(KernelError);
  });

  it("Phase 4F: refuses a LAN `host` header even when `nextUrl.host` is normalized to loopback", () => {
    // Reproduces the real `next dev` behavior: the server's own binding (nextUrl.host)
    // reads as loopback, but the client addressed the server by its LAN IP (host header).
    // The gate must trust the inbound `host` header and fail closed.
    const req = fakeReq({ host: "localhost:3000", headers: { host: "192.168.56.1:3000" } });
    let threw = false;
    try {
      assertDemoReachable(req);
    } catch (e) {
      threw = true;
      expect((e as KernelError).status).toBe(403);
    }
    expect(threw).toBe(true);
  });

  it("Phase 4F: still admits a same-origin loopback `host` header", () => {
    expect(() => assertDemoReachable(fakeReq({ host: "192.168.56.1:3000", headers: { host: "localhost:3000" } }))).not.toThrow();
  });
});

describe("isSecureRequest() — transport from explicit server-owned config only (Phase 4H)", () => {
  beforeEach(() => {
    vi.stubEnv("KELYOS_COOKIE_SECURE", "");
    vi.stubEnv("KELYOS_TRUST_PROXY", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("ignores a client-forged https protocol when no proxy is trusted and Secure is not forced", () => {
    // Next.js folds x-forwarded-proto into nextUrl.protocol; here that value arrives over
    // plain HTTP with no trusted proxy. It must NOT flip Secure (closes the Phase 4G defect).
    const req = fakeReq({ protocol: "https:", headers: { "x-forwarded-proto": "https" } });
    expect(isSecureRequest(req)).toBe(false);
  });

  it("a plain http request without any forwarded header is not Secure", () => {
    expect(isSecureRequest(fakeReq({ protocol: "http:" }))).toBe(false);
  });

  it("honors the forwarded scheme ONLY when a trusted proxy is explicitly declared", () => {
    vi.stubEnv("KELYOS_TRUST_PROXY", "1");
    expect(isSecureRequest(fakeReq({ protocol: "https:" }))).toBe(true);
    expect(isSecureRequest(fakeReq({ protocol: "http:" }))).toBe(false);
  });

  it("[CONTRACT] when the flag is set the forwarded value is honored VERBATIM — so it is not a boundary on its own", () => {
    // Phase 4I (Objective C): with a proxy declared, the code trusts nextUrl.protocol as-is.
    // A request that reached the app DIRECTLY (not via a header-overwriting proxy) carrying a
    // forged x-forwarded-proto => https (which Next folds into nextUrl.protocol) therefore DOES
    // flip Secure. This documents that KELYOS_TRUST_PROXY=1 is only safe when infrastructure
    // guarantees the app is reachable EXCLUSIVELY from a proxy that overwrites the header.
    vi.stubEnv("KELYOS_TRUST_PROXY", "1");
    const directForged = fakeReq({ protocol: "https:", headers: { "x-forwarded-proto": "https" } });
    expect(isSecureRequest(directForged)).toBe(true); // honored verbatim => the flag is NOT self-sufficient
  });

  it("forces Secure via explicit operator override, independent of any header", () => {
    vi.stubEnv("KELYOS_COOKIE_SECURE", "1");
    expect(isSecureRequest(fakeReq({ protocol: "http:" }))).toBe(true);
  });

  it("fail-closed on malformed/inactive flag values", () => {
    vi.stubEnv("KELYOS_TRUST_PROXY", "yes"); // not 1/true
    vi.stubEnv("KELYOS_COOKIE_SECURE", "0"); // not truthy
    expect(isSecureRequest(fakeReq({ protocol: "https:", headers: { "x-forwarded-proto": "https" } }))).toBe(false);
  });
});

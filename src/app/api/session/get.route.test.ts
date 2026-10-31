/**
 * Feature 013 (P048) — contrat HTTP de la LECTURE d'état `GET /api/session`.
 *
 * Ce test verrouille le point exact qui bloquait le produit : l'interface ne pouvait
 * pas CONNAÎTRE son état de session, elle ne le découvrait qu'en essuyant un 401 sur une
 * route métier. Assertions centrales :
 *   - la route répond TOUJOURS 200, jamais 401/403/405 du seul fait de l'absence de session ;
 *   - la projection est assainie (aucune clé interdite) ;
 *   - la route n'a AUCUN effet (ni émission, ni révocation, ni rafraîchissement).
 *
 * `resolveAuth` est mocké (les messages typés du noyau sont reproduits à l'identique) ;
 * la configuration, elle, est RÉELLE (`process.env`) — c'est ce qui rend le test fidèle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import * as sessionModule from "@/lib/kernel/session";
import { KernelError } from "@/lib/kernel/errors";
import { findForbiddenKeys } from "@/lib/session/session-state";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => null }));
vi.mock("@/lib/kernel/session", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    ensureDemoIdentity: vi.fn(),
    issueDemoSession: vi.fn(),
    revokeDemoSession: vi.fn(),
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);

function makeAuth(overrides: { isDemo?: boolean; expiresAt?: string | null } = {}): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: {
      id: "tenant-internal",
      slug: overrides.isDemo ? "kelyos-cockpit-demo" : "agence",
      name: "Agence",
      isDemo: overrides.isDemo ?? false,
      createdAt: now,
    },
    principal: {
      id: "principal-internal",
      tenantId: "tenant-internal",
      label: overrides.isDemo ? "cockpit-demo" : "operateur",
      kind: "human",
      scopes: ["mission:read", "identity:read"],
      status: "active",
    },
    session: {
      id: "session-internal",
      principalId: "principal-internal",
      tenantId: "tenant-internal",
      tokenHash: "hash-should-never-leak",
      createdAt: now,
      expiresAt: overrides.expiresAt === undefined ? "2030-01-01T00:00:00.000Z" : overrides.expiresAt,
      revokedAt: null,
    },
  } as AuthContext;
}

function getReq(cookie?: string): NextRequest {
  return new NextRequest("http://localhost/api/session", {
    method: "GET",
    headers: cookie ? { cookie: `kelyos_session=${cookie}` } : {},
  });
}

async function bodyOf(res: Response) {
  return (await res.json()) as { ok: boolean; data: Record<string, unknown>; correlationId: string };
}

const savedEnv = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthMock.mockReset();
  process.env = { ...savedEnv };
  // Configuration RÉELLE : secret valide + base "configurée" (aucune connexion ouverte).
  process.env.KELYOS_RUNTIME_SECRET = "k".repeat(48);
  process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/kelyos";
  delete process.env.KELYOS_DEMO_ENABLED;
});

afterEach(() => {
  process.env = { ...savedEnv };
});

describe("GET /api/session — lecture d'état (P048)", () => {
  it("sans cookie → 200, anonyme motivé, jamais 401/405", async () => {
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.ok).toBe(true);
    expect(body.data.authenticated).toBe(false);
    expect(body.data.mode).toBe("none");
    expect(body.data.reason).toBe("no_cookie");
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("expose les capacités avec un motif EXACT quand la démo est désactivée", async () => {
    const body = await bodyOf(await GET(getReq()));
    const caps = body.data.capabilities as {
      login: { available: boolean; reason: string | null };
      demo: { available: boolean; reason: string | null };
    };
    expect(caps.login.available).toBe(true);
    expect(caps.login.reason).toBeNull();
    expect(caps.demo.available).toBe(false);
    expect(caps.demo.reason).toContain("KELYOS_DEMO_ENABLED");
  });

  it("sans secret runtime → login indisponible avec motif, toujours 200", async () => {
    delete process.env.KELYOS_RUNTIME_SECRET;
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    const caps = body.data.capabilities as { login: { available: boolean; reason: string | null } };
    expect(caps.login.available).toBe(false);
    expect(caps.login.reason).toContain("KELYOS_RUNTIME_SECRET");
  });

  it("sans base → login indisponible avec motif", async () => {
    delete process.env.DATABASE_URL;
    const body = await bodyOf(await GET(getReq()));
    const caps = body.data.capabilities as { login: { available: boolean; reason: string | null } };
    expect(caps.login.available).toBe(false);
    expect(caps.login.reason).toContain("DATABASE_URL");
  });

  it("cookie valide (réel) → 200, mode real, identité affichable, aucune clé interdite", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    const res = await GET(getReq("valid-token"));
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.authenticated).toBe(true);
    expect(body.data.mode).toBe("real");
    expect(body.data.reason).toBeNull();
    expect(body.data.principal).toEqual({ label: "operateur", kind: "human" });
    expect(body.data.tenant).toEqual({ slug: "agence", isDemo: false });
    expect(body.data.expiresAt).toBe("2030-01-01T00:00:00.000Z");
    expect(findForbiddenKeys(body.data)).toEqual([]);
  });

  it("cookie démo → mode demo", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth({ isDemo: true }));
    const body = await bodyOf(await GET(getReq("demo-token")));
    expect(body.data.mode).toBe("demo");
    expect(body.data.tenant).toEqual({ slug: "kelyos-cockpit-demo", isDemo: true });
  });

  it("session expirée → 200 anonyme motivé (jamais 401)", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Session expirée."));
    const res = await GET(getReq("expired-token"));
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.authenticated).toBe(false);
    expect(body.data.mode).toBe("none");
    expect(body.data.reason).toBe("expired");
  });

  it("session révoquée → 200 anonyme motivé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Session révoquée."));
    const body = await bodyOf(await GET(getReq("revoked-token")));
    expect(body.data.authenticated).toBe(false);
    expect(body.data.reason).toBe("revoked");
  });

  it("jeton forgé → 200 anonyme motivé (invalid)", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Session invalide."));
    const body = await bodyOf(await GET(getReq("deadbeef")));
    expect(body.data.authenticated).toBe(false);
    expect(body.data.reason).toBe("invalid");
  });

  it("persistance indisponible → 200 anonyme (unavailable) et login signalé indisponible", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unavailable("Persistance du runtime indisponible."));
    const res = await GET(getReq("valid-token"));
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.reason).toBe("unavailable");
    expect(findForbiddenKeys(body.data)).toEqual([]);
  });

  it("ne recopie JAMAIS le hachage de jeton exposé par l'acteur résolu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    const text = await (await GET(getReq("valid-token"))).text();
    expect(text).not.toMatch(/hash-should-never-leak/);
    expect(text).not.toMatch(/tokenHash/);
    expect(text).not.toMatch(/principal-internal/);
    expect(text).not.toMatch(/tenant-internal/);
  });

  it("n'a AUCUN effet : ni émission, ni révocation, ni rafraîchissement", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    await GET(getReq("valid-token"));
    expect(vi.mocked(sessionModule.ensureDemoIdentity)).not.toHaveBeenCalled();
    expect(vi.mocked(sessionModule.issueDemoSession)).not.toHaveBeenCalled();
    expect(vi.mocked(sessionModule.revokeDemoSession)).not.toHaveBeenCalled();
  });

  it("l'enveloppe est corrélée", async () => {
    const body = await bodyOf(await GET(getReq()));
    expect(typeof body.correlationId).toBe("string");
    expect(body.correlationId.length).toBeGreaterThan(0);
  });
});

describe("Non-régression des chemins d'écriture démo", () => {
  it("POST reste fail-closed (403) quand la démo est désactivée", async () => {
    const req = new NextRequest("http://localhost/api/session", {
      method: "POST",
      headers: { origin: "http://localhost", host: "localhost" },
    });
    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(vi.mocked(sessionModule.issueDemoSession)).not.toHaveBeenCalled();
  });

  it("DELETE reste idempotent sans cookie et efface le cookie", async () => {
    const req = new NextRequest("http://localhost/api/session", {
      method: "DELETE",
      headers: { origin: "http://localhost", host: "localhost" },
    });
    const res = await DELETE(req);
    expect(res.status).toBe(200);
    expect(vi.mocked(sessionModule.revokeDemoSession)).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie") ?? "").toMatch(/kelyos_session=/);
  });

  it("la route expose bien GET, POST et DELETE ensemble", () => {
    expect(typeof route.GET).toBe("function");
    expect(typeof route.POST).toBe("function");
    expect(typeof route.DELETE).toBe("function");
  });
});

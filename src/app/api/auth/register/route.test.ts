/**
 * Feature 013bis — contrat HTTP de l'amorçage du premier compte.
 *
 * Ce qui est VERROUILLÉ ici, dans l'ordre d'importance :
 *   1. une instance déjà revendiquée ne crée JAMAIS de compte (403, zéro écriture) ;
 *   2. hors boucle locale sans drapeau, aucune création non plus (403, zéro écriture) ;
 *   3. la sonde `GET` répond toujours 200 avec un motif exploitable ;
 *   4. le jeton n'apparaît que dans le cookie HttpOnly, jamais dans le JSON ;
 *   5. le mot de passe trop court est refusé AVANT tout provisionnement.
 *
 * La persistance est simulée : ces assertions portent sur la DÉCISION, pas sur Neon.
 * Les env réels (`process.env`) sont utilisés — c'est ce qui rend le test fidèle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ dbConfigured: true, credentials: 0 }));

vi.mock("@/lib/db", () => ({
  isDatabaseConfigured: () => state.dbConfigured,
  getDb: () => null,
}));

vi.mock("@/lib/kernel/identities", () => ({
  countCredentials: vi.fn(async () => state.credentials),
  provisionRealUser: vi.fn(async () => ({
    tenantId: "tenant-1",
    principalId: "principal-1",
    identityId: "identity-1",
  })),
}));

vi.mock("@/lib/kernel/session", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    mintSession: vi.fn(async () => ({ token: "jeton-brut-secret", expiresAt: "2026-10-29T00:00:00.000Z" })),
  };
});

import { GET, POST } from "./route";
import { countCredentials, provisionRealUser } from "@/lib/kernel/identities";
import { REGISTER_CLOSED_REASON, REGISTER_NETWORK_REASON } from "@/lib/session/bootstrap";

const provisionMock = vi.mocked(provisionRealUser);
const countMock = vi.mocked(countCredentials);

function request(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): NextRequest {
  // Une vraie requête HTTP porte TOUJOURS un en-tête `host` : on le reproduit, car la
  // garde réseau ne lit que lui (jamais `nextUrl.host`, normalisé par Next).
  const headers = new Headers({ host: new URL(url).host, ...(init.headers ?? {}) });
  const isPost = init.method === "POST";
  return new NextRequest(url, {
    method: init.method ?? "GET",
    headers,
    body: isPost ? JSON.stringify(init.body ?? {}) : undefined,
  });
}

function loopback(url = "http://127.0.0.1:3000/api/auth/register") {
  return request(url, { headers: { origin: new URL(url).origin } });
}

function remote(url = "https://aria.example.com/api/auth/register") {
  return request(url, { headers: { origin: new URL(url).origin } });
}

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return request(url, { method: "POST", headers: { origin: new URL(url).origin, ...headers }, body });
}

const VALID_BODY = { email: "jeremy@example.com", password: "MotDePasseSolide123" };

beforeEach(() => {
  state.dbConfigured = true;
  state.credentials = 0;
  provisionMock.mockClear();
  countMock.mockClear();
  vi.stubEnv("KELYOS_BOOTSTRAP_ENABLED", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/auth/register — sonde (toujours 200)", () => {
  it("annonce la porte OUVERTE sur une instance neuve en boucle locale", async () => {
    const res = await GET(loopback());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ available: true, reason: null });
  });

  it("annonce la porte FERMÉE dès qu'un compte existe", async () => {
    state.credentials = 1;
    const res = await GET(loopback());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ available: false, reason: REGISTER_CLOSED_REASON });
  });

  it("refuse un hôte distant sans drapeau", async () => {
    const body = await (await GET(remote())).json();
    expect(body.data.available).toBe(false);
    expect(body.data.reason).toBe(REGISTER_NETWORK_REASON);
  });

  it("accepte un hôte distant avec le drapeau d'exploitation", async () => {
    vi.stubEnv("KELYOS_BOOTSTRAP_ENABLED", "1");
    const res = await GET(remote());
    expect((await res.json()).data.available).toBe(true);
  });

  it("dégrade en 200 « indisponible » quand la persistance lève", async () => {
    countMock.mockRejectedValueOnce(new Error("connexion perdue"));
    const res = await GET(loopback());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.available).toBe(false);
    expect(String(body.data.reason).length).toBeGreaterThan(0);
  });
});

describe("POST /api/auth/register — la porte ne s'ouvre qu'une fois", () => {
  it("REFUSE et n'écrit rien quand un compte existe déjà", async () => {
    state.credentials = 1;
    const res = await POST(post("http://127.0.0.1:3000/api/auth/register", VALID_BODY));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.message).toBe(REGISTER_CLOSED_REASON);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("REFUSE et n'écrit rien depuis un hôte distant sans drapeau", async () => {
    const res = await POST(post("https://aria.example.com/api/auth/register", VALID_BODY));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe(REGISTER_NETWORK_REASON);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("crée le compte propriétaire et pose le cookie HttpOnly (201)", async () => {
    const res = await POST(post("http://127.0.0.1:3000/api/auth/register", VALID_BODY));
    expect(res.status).toBe(201);

    expect(provisionMock).toHaveBeenCalledTimes(1);
    const arg = provisionMock.mock.calls[0]?.[0];
    expect(arg?.email).toBe("jeremy@example.com");
    expect(arg?.scopes).toEqual([
      "identity:read",
      "mission:read",
      "mission:write",
      "tool:execute",
      "runtime:read",
      "notification:read",
      "notification:write",
      // Feature 022 : LECTURE seule du mail. `mail:write` (composer, décider, expédier) exige
      // `erp:read` — la portée serait accordée sans jamais pouvoir servir.
      "mail:read",
    ]);
    expect(arg?.status).toBe("active");
    expect(arg?.verified).toBe(true);
    expect(arg?.tenantSlug).toBe("jeremy");

    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("kelyos_session=");
    expect(cookie).toContain("HttpOnly");

    // Le jeton ne doit JAMAIS apparaître dans le corps JSON.
    expect(JSON.stringify(await res.json())).not.toContain("jeton-brut-secret");
  });

  it("refuse un mot de passe trop court AVANT tout provisionnement", async () => {
    const res = await POST(post("http://127.0.0.1:3000/api/auth/register", { ...VALID_BODY, password: "court" }));
    expect(res.status).toBe(400);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("refuse une adresse sans domaine", async () => {
    const res = await POST(post("http://127.0.0.1:3000/api/auth/register", { ...VALID_BODY, email: "jeremy" }));
    expect(res.status).toBe(400);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("refuse une requête cross-site avant même de compter", async () => {
    const res = await POST(
      post("http://127.0.0.1:3000/api/auth/register", VALID_BODY, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(403);
    expect(countMock).not.toHaveBeenCalled();
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("refuse une origine étrangère", async () => {
    // Le refus est JOURNALISÉ par la garde d'origine : on tait la trace attendue.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await POST(
        post("http://127.0.0.1:3000/api/auth/register", VALID_BODY, { origin: "http://evil.example" }),
      );
      expect(res.status).toBe(403);
      expect(provisionMock).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("re-vérifie le décompte juste avant l'écriture (course fermée)", async () => {
    // 1er appel = 0 (garde d'entrée), 2e appel = 1 (course gagnée par un autre).
    countMock.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const res = await POST(post("http://127.0.0.1:3000/api/auth/register", VALID_BODY));
    expect(res.status).toBe(403);
    expect(provisionMock).not.toHaveBeenCalled();
  });
});

/**
 * Feature 046 (D-FK-02, US1 P1) — contrat HTTP de la route RÉELLE `/api/settings`.
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope`,
 * `assertTrustedOrigin` et la **fenêtre de clés** restent RÉELS : la garde testée est
 * celle du code, pas une réimplémentation de test. Ce que ces tests figent, dans l'ordre
 * où la route l'applique :
 *   - sans session → **401** et **aucune** clé rendue (la base n'est pas interrogée) ;
 *   - session sans portée → **403**, et `settings:write` **ne donne pas** la lecture (D-1) ;
 *   - origine non fiable sur une écriture → **403 AVANT** toute résolution d'accès ;
 *   - clé hors fenêtre → **422 nommé**, `encryptSecret` et le dépôt **jamais atteints**
 *     (SC-003 : la chaîne `POST → resolveServerApiKey → /api/chat` est coupée ici) ;
 *   - pose en clair d'un secret → refusée (le chiffrement n'est pas une option du client) ;
 *   - corps invalide → 400 avec les champs fautifs **nommés**, plus jamais le format brut
 *     de zod (`route.ts` L47 avant la vague) ;
 *   - aucune réponse ne contient la **valeur**, ni un début de valeur ; message ≤ 300 car.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { encryptSecret } from "@/lib/crypto/secrets";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/crypto/secrets", () => ({
  isEncryptionConfigured: () => true,
  encryptSecret: vi.fn(async (v: string) => `ENC(${v.length})`),
}));

const dbState = { configured: true, rows: [] as unknown[], deleteCalls: [] as string[] };
const chain = {
  select: vi.fn().mockReturnThis(),
  from: vi.fn().mockResolvedValue([]),
  insert: vi.fn().mockReturnThis(),
  values: vi.fn().mockReturnThis(),
  onConflictDoUpdate: vi.fn().mockResolvedValue(undefined),
  delete: vi.fn().mockReturnThis(),
  where: vi.fn(async () => undefined),
};
vi.mock("@/lib/db", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    isDatabaseConfigured: () => dbState.configured,
    getDb: () => chain,
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const encryptMock = vi.mocked(encryptSecret);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "atelier", name: "Atelier", isDemo: false, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "operateur", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost:3777/api/settings${search}`, {
    method,
    headers: { host: "localhost", origin: "http://localhost:3777", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const NO_SESSION = () => resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));

beforeEach(() => {
  vi.clearAllMocks();
  dbState.configured = true;
  dbState.rows = [];
  dbState.deleteCalls = [];
  chain.from.mockResolvedValue([]);
  chain.where.mockResolvedValue(undefined);
});

describe("GET /api/settings (T012)", () => {
  it("aucune session → 401 gouverné, et la base n'est PAS interrogée", async () => {
    NO_SESSION();
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("unauthorized");
    expect(body.correlationId).toBeTruthy();
    expect(body.data ?? null).toBeNull();
    expect(chain.select).not.toHaveBeenCalled();
  });

  it("session sans settings:read → 403 nommant la portée, aucun inventaire", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("forbidden");
    expect(body.error.message).toContain(SCOPE.settingsRead);
    expect(chain.select).not.toHaveBeenCalled();
  });

  it("settings:write SANS settings:read → lecture refusée (D-1 : écrire ne donne pas lire)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
  });

  it("avec la portée → inventaire (key, encrypted, updatedAt) et AUCUNE valeur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsRead]));
    chain.from.mockResolvedValue([{ key: "secret.apikey.openai", encrypted: true, updatedAt: "2026-11-02T00:00:00.000Z" }]);
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(JSON.stringify(body.data[0])).not.toContain("value");
  });

  it("base non configurée → 503 SEULEMENT si la garde est passée (un dégradé n'ouvre pas la porte)", async () => {
    NO_SESSION();
    dbState.configured = false;
    const anon = await GET(req("GET"));
    expect(anon.status).toBe(401);

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsRead]));
    const gated = await GET(req("GET"));
    expect(gated.status).toBe(503);
    expect((await gated.json()).error.code).toBe("unavailable");
  });
});

describe("POST /api/settings (T012)", () => {
  const VALID = { key: "secret.apikey.openai", value: "sk-test-valeur-interne", isEncrypted: true };

  it("porteur de settings:write → upsert chiffré, réponse sans valeur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await POST(req("POST", "", VALID));
    expect(res.status).toBe(200);
    expect(encryptMock).toHaveBeenCalledWith(VALID.value);
    expect(chain.onConflictDoUpdate).toHaveBeenCalled();
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("sk-test-valeur-interne");
    expect(text).not.toContain("ENC(");
  });

  it("clé HORS fenêtre → 422 nommant la clé, chiffrement et dépôt JAMAIS atteints", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await POST(req("POST", "", { key: "secret.apikey.gemini", value: "x", isEncrypted: true }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("unprocessable");
    expect(body.error.message).toContain("secret.apikey.gemini");
    expect(body.error.details.key).toBe("secret.apikey.gemini");
    expect(encryptMock).not.toHaveBeenCalled();
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("isEncrypted:false sur une clé secret.* → refusé, aucune écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await POST(req("POST", "", { key: "secret.apikey.openai", value: "x", isEncrypted: false }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.code).toBe("secret_must_be_encrypted");
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("corps invalide → 400 avec les champs fautifs NOMMÉS (fin du format zod brut)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await POST(req("POST", "", { key: "", value: 42 }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("invalid_input");
    expect(Object.keys(body.error.details)).toContain("key");
    expect(body.error.details._form).toBeUndefined();
  });

  it("origine non fiable (cross-site) → 403 ANTÉRIEUR à la résolution d'accès", async () => {
    NO_SESSION();
    const res = await POST(req("POST", "", VALID, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("session sans settings:write → 403, aucune écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsRead]));
    const res = await POST(req("POST", "", VALID));
    expect(res.status).toBe(403);
    expect(chain.insert).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/settings (T012)", () => {
  it("clé hors fenêtre → 422 nommé et AUCUNE suppression", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await DELETE(req("DELETE", "?key=pilot.modes", ""));
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toContain("pilot.modes");
    expect(chain.delete).not.toHaveBeenCalled();
  });

  it("dans la fenêtre et autorisé → suppression rendue, sans valeur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await DELETE(req("DELETE", "?key=secret.apikey.anthropic", ""));
    expect(res.status).toBe(200);
    expect(chain.delete).toHaveBeenCalledTimes(1);
    expect((await res.json()).data).toEqual({ ok: true, deleted: "secret.apikey.anthropic" });
  });

  it("session absente → 401 avant le paramètre manquant (la garde d'abord)", async () => {
    NO_SESSION();
    const res = await DELETE(req("DELETE", "", ""));
    expect(res.status).toBe(401);
  });

  it("?key absent → 400 nommant le paramètre", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const res = await DELETE(req("DELETE", "", ""));
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.parameter).toBe("key");
  });
});

describe("exposition minimale (principe IV)", () => {
  it("tout message de refus rendu fait au plus 300 caractères", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const longue = "k".repeat(90) + ".apikey.openai";
    const res = await POST(req("POST", "", { key: longue, value: "v", isEncrypted: true }));
    const body = await res.json();
    expect(body.error.message.length).toBeLessThanOrEqual(300);
  });

  it("aucune réponse ne trahit la présence d'une clé pour un non-porteur", async () => {
    NO_SESSION();
    chain.from.mockResolvedValue([{ key: "secret.apikey.openai", encrypted: true, updatedAt: "2026-11-02T00:00:00.000Z" }]);
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(JSON.stringify(await res.json())).not.toContain("secret.apikey.openai");
  });
});

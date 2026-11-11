/**
 * Feature 046 (D-FK-02, US2 P2) — contrat HTTP de la route RÉELLE `/api/storage`.
 *
 * `resolveAuth` est mocké mais `requireScope` et le module pur `storage/target` restent
 * RÉELS. Ce que ces tests figent :
 *   - sans session → **401** et **aucun** lien présigné produit (mock compté : la preuve
 *     négative vaut plus que le statut) ;
 *   - `storage:read` seul → les mutations sont refusées et `putObject`/`deleteObject`
 *     **jamais appelés** (une mutation refusée = 0 objet touché) ;
 *   - `?bucket=` → **400 nommant le paramètre** (SC-004), et la cible d'un appel valide est
 *     **toujours** celle dérivée de la catégorie par `resolveBucket` ;
 *   - la durée du lien reste **900 s** (valeur contractuelle, non allongée) ;
 *   - une panne S3 ne relâche **plus** `error.message` brut (L45/L82 avant la vague) ;
 *   - `isS3Configured()` faux → 503 **après** la garde, jamais avant.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import { deleteObject, isS3Configured, presignedGetUrl, putObject, resolveBucket } from "@/lib/storage/s3";
import { resolveAuth } from "@/lib/kernel/auth";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/storage/s3", () => ({
  isS3Configured: vi.fn(() => true),
  resolveBucket: vi.fn((c?: string) => (c ? `bucket-${c}` : "bucket-defaut")),
  presignedGetUrl: vi.fn(() => "https://objets.example/signe"),
  putObject: vi.fn(async () => ({ bucket: "bucket-defaut", key: "k", url: "https://objets.example/k" })),
  deleteObject: vi.fn(async () => undefined),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const presignMock = vi.mocked(presignedGetUrl);
const putMock = vi.mocked(putObject);
const delMock = vi.mocked(deleteObject);
const bucketMock = vi.mocked(resolveBucket);
const configuredMock = vi.mocked(isS3Configured);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "atelier", name: "Atelier", isDemo: false, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "operateur", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost:3777/api/storage${search}`, {
    method,
    headers: { host: "localhost", origin: "http://localhost:3777", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  configuredMock.mockReturnValue(true);
  presignMock.mockReturnValue("https://objets.example/signe");
  putMock.mockResolvedValue({ bucket: "bucket-defaut", key: "k", url: "https://objets.example/k" });
  bucketMock.mockImplementation((c?: string) => (c ? `bucket-${c}` : "bucket-defaut"));
});

describe("GET /api/storage (T015)", () => {
  it("aucune session → 401 et AUCUN lien présigné produit", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await GET(req("GET", "?key=a/b.txt"));
    expect(res.status).toBe(401);
    expect(presignMock).not.toHaveBeenCalled();
    expect((await res.json()).data ?? null).toBeNull();
  });

  it("avec storage:read → 200, durée 900 s et bucket DÉRIVÉ de la catégorie", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await GET(req("GET", "?key=media/logo.png&category=media"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.expiresInSeconds).toBe(900);
    expect(body.data.bucket).toBe("bucket-media");
    expect(bucketMock).toHaveBeenCalledWith("media");
    expect(presignMock).toHaveBeenCalledWith("media/logo.png", 900, "bucket-media");
  });

  it("`?bucket=` → 400 NOMMANT le paramètre, et aucun présignage", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await GET(req("GET", "?key=a.txt&bucket=backups"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toContain("bucket");
    expect(body.error.details.parameter).toBe("bucket");
    expect(JSON.stringify(body)).not.toContain('"backups"');
    expect(presignMock).not.toHaveBeenCalled();
  });

  it("catégorie inconnue → 400 avec la liste fermée nommée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await GET(req("GET", "?key=a.txt&category=secrets"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("assets");
  });

  it("clé absente → 400 nommant `key`", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await GET(req("GET", ""));
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.parameter).toBe("key");
  });

  it("S3 non configuré → 503 SEULEMENT pour un porteur autorisé (l'anonyme reste à 401)", async () => {
    configuredMock.mockReturnValue(false);
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    expect((await GET(req("GET", "?key=a"))).status).toBe(401);

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await GET(req("GET", "?key=a"));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("unavailable");

    // T025 (preuve live) : un stockage HORS SERVICE n'absorbe pas la faute d'entrée.
    // `?bucket=` reste un 400 nommé — sinon l'indisponibilité masquerait le paramètre forgé
    // et la violation de contrat ne serait jamais visible sur un environnement dégradé.
    const forged = await GET(req("GET", "?key=a&bucket=autre&category=media"));
    expect(forged.status).toBe(400);
    const forgedBody = await forged.json();
    expect(forgedBody.error.code).toBe("invalid_input");
    expect(forgedBody.error.details.parameter).toBe("bucket");
  });
});

describe("POST /api/storage (T015)", () => {
  const BODY = { key: "uploads/x.txt", content: "bonjour", contentType: "text/plain", category: "uploads" };

  it("storage:read seul → 403 et AUCUN objet écrit", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await POST(req("POST", "", BODY));
    expect(res.status).toBe(403);
    expect(putMock).not.toHaveBeenCalled();
  });

  it("avec storage:write → 201 enveloppé, cible dérivée, jamais le bucket du client", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageWrite]));
    const res = await POST(req("POST", "", BODY));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.bucket).toBe("bucket-uploads");
    expect(body.correlationId).toBeTruthy();
  });

  it("un `bucket` dans le CORPS est refusé nommément, putObject jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageWrite]));
    const res = await POST(req("POST", "", { ...BODY, bucket: "backups" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.parameter).toBe("bucket");
    expect(putMock).not.toHaveBeenCalled();
  });

  it("panne S3 → refus typé, le message interne de l'erreur NE sort PAS", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageWrite]));
    putMock.mockRejectedValue(new Error("SignatureDoesNotMatch: credential AKIA1234567890 secret interne"));
    const res = await POST(req("POST", "", BODY));
    expect(res.status).toBe(503);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("AKIA1234567890");
    expect(text).not.toContain("SignatureDoesNotMatch");
  });

  it("origine non fiable → 403 ANTÉRIEUR à la résolution d'accès", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(req("POST", "", BODY, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/storage (T015)", () => {
  it("sans storage:write → 403 et AUCUN objet supprimé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageRead]));
    const res = await DELETE(req("DELETE", "?key=a.txt&category=assets"));
    expect(res.status).toBe(403);
    expect(delMock).not.toHaveBeenCalled();
  });

  it("`?bucket=` → 400 nommé, aucune suppression", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageWrite]));
    const res = await DELETE(req("DELETE", "?key=a.txt&bucket=backups"));
    expect(res.status).toBe(400);
    expect(delMock).not.toHaveBeenCalled();
  });

  it("autorisé et dans la cible dérivée → 200 {deleted, key, bucket}", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageWrite]));
    const res = await DELETE(req("DELETE", "?key=exports/f.csv&category=exports"));
    expect(res.status).toBe(200);
    expect(delMock).toHaveBeenCalledWith("exports/f.csv", "bucket-exports");
    expect((await res.json()).data).toEqual({ deleted: true, key: "exports/f.csv", bucket: "bucket-exports" });
  });

  it("panne S3 → refus typé sans message brut", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.storageWrite]));
    delMock.mockRejectedValue(new Error("NoSuchBucket https://interne.example/chemin"));
    const res = await DELETE(req("DELETE", "?key=a.txt"));
    expect(res.status).toBe(503);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("NoSuchBucket");
    expect(text).not.toContain("interne.example");
  });
});

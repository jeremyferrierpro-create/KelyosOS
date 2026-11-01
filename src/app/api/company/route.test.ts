/**
 * Feature 027 — contrat HTTP de la route RÉELLE `/api/company`.
 *
 * Ce que ces tests figent, dans l'ordre où la route applique ses gardes :
 *   - sans session → 401 ; entorse d'origine sur une écriture → 403 AVANT toute résolution ;
 *   - les portées sont les SIENNES : `crm:read` ou `erp:read` ne donnent pas à lire l'identité
 *     légale du vendeur, et `company:read` ne donne pas à l'écrire ;
 *   - le tenant vient de la SESSION : `readCompanyProfile` est appelé avec l'identifiant de
 *     l'espace résolu, et un `tenantId` envoyée par le client est un `400` (contrat strict) ;
 *   - **un profil incomplet se sauvegarde** (le manque bloque l'émission, pas la saisie) ;
 *   - **une valeur mal formée est refusée et n'est pas écrite** ;
 *   - une valeur déjà en base et invalide NE VERROUILLE PAS la correction d'un autre champ —
 *     c'est le cas réel du vendeur de test seedé par 0022 avec une clé de TVA fausse.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, PATCH } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { readCompanyProfile, writeCompanyProfile } from "@/lib/company/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { testSellerProfile } from "@/lib/company/profile";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/company/repository", () => ({
  readCompanyProfile: vi.fn(),
  writeCompanyProfile: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const readMock = vi.mocked(readCompanyProfile);
const writeMock = vi.mocked(writeCompanyProfile);

const TENANT = "11111111-1111-4111-8111-111111111111";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "kelyos-jeremy", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: {
      id: "s1",
      principalId: "pA",
      tenantId: TENANT,
      tokenHash: "h",
      createdAt: now,
      expiresAt: null,
      revokedAt: null,
    },
  };
}

function req(method: string, body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/company", {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Enveloppe JSON servie par `/api/company` (typée au champ près pour les assertions). */
type Envelope = {
  ok: boolean;
  data: {
    profile: { isTestData: boolean };
    emission: { ready: boolean; reason: string; missing: string[] };
  };
  error: { code: string; details: { invalid: string[] } };
};

async function jsonOf(res: Response): Promise<Envelope> {
  return (await res.json()) as Envelope;
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  readMock.mockReset();
  writeMock.mockReset();
});

describe("GET /api/company", () => {
  it("sans session → 401, dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("les portées des domaines voisins ne donnent PAS à lire l'identité légale", async () => {
    // Un commercial (`crm:*`) et un comptable (`erp:*`) voient des affaires et des documents ;
    // ils n'ont pas pour autant accès à l'identité qui engage l'entreprise.
    for (const scopes of [[SCOPE.crmRead], [SCOPE.erpRead], [SCOPE.missionRead], [SCOPE.companyWrite]]) {
      resolveAuthMock.mockResolvedValue(makeAuth(scopes));
      const res = await GET(req("GET"));
      expect(res.status, scopes.join("+")).toBe(403);
    }
    expect(readMock).not.toHaveBeenCalled();
  });

  it("avec company:read → le profil du tenant de la SESSION, avec le verdict d'émission", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    readMock.mockResolvedValue(testSellerProfile());
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    // La preuve que le tenant vient de la session et nulle part d'ailleurs :
    expect(readMock).toHaveBeenCalledTimes(1);
    expect(readMock.mock.calls[0]?.[0]).toBe(TENANT);
    const body = await jsonOf(res);
    expect(body.ok).toBe(true);
    expect(body.data.profile.isTestData).toBe(true);
    expect(body.data.emission.ready).toBe(true);
  });

  it("un profil non déclaré en option TVA est rendu PRÊT À ÉMETTRE = non, motif nommé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    readMock.mockResolvedValue({ ...testSellerProfile(), vatOnDebits: null });
    const body = await jsonOf(await GET(req("GET")));
    expect(body.data.emission.ready).toBe(false);
    expect(body.data.emission.reason).toBe("vat_on_debits_undeclared");
  });

  it("une session sans ligne tenant correspondante répond 404 (et pas 500)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    readMock.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(404);
  });
});

describe("PATCH /api/company — gardes d'abord", () => {
  it("entorse d'origine → 403, avant même de résoudre la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyWrite]));
    const res = await PATCH(req("PATCH", { legalName: "Acme" }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(writeMock).not.toHaveBeenCalled();
  });

  it("company:read ne donne pas à écrire", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    const res = await PATCH(req("PATCH", { legalName: "Acme" }));
    expect(res.status).toBe(403);
    expect(writeMock).not.toHaveBeenCalled();
  });

  it("un corps vide est refusé : une mise à jour qui n'écrit rien n'est pas un succès", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyWrite]));
    const body = await jsonOf(await PATCH(req("PATCH", {})));
    expect(body.error.code).toBe("invalid_input");
    expect(writeMock).not.toHaveBeenCalled();
  });

  it("un tenantId ou isTestData dans le corps est un 400 nommé, pas une clé ignorée en silence", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyWrite]));
    for (const body of [{ tenantId: "tAutre", legalName: "Acme" }, { isTestData: false }]) {
      const res = await PATCH(req("PATCH", body));
      expect(res.status).toBe(400);
    }
    expect(writeMock).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/company — la ligne de partage manque / mal formé", () => {
  beforeEach(() => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyWrite]));
  });

  it("un profil INCOMPLET se sauvegarde : le manque bloque l'émission, pas la saisie", async () => {
    readMock.mockResolvedValue({ ...testSellerProfile(), legalName: null, postalCode: null });
    writeMock.mockResolvedValue({ ...testSellerProfile(), legalName: "Kelyos SARL", postalCode: null });

    const res = await PATCH(req("PATCH", { legalName: "Kelyos SARL" }));
    expect(res.status).toBe(200);
    expect(writeMock).toHaveBeenCalledTimes(1);
    const body = await jsonOf(res);
    // L'écran reçoit le motif du refus d'émettre À CÔTÉ du succès d'enregistrement :
    expect(body.data.emission.ready).toBe(false);
    expect(body.data.emission.missing).toContain("postalCode");
  });

  it("un SIREN qui échoue au Luhn est refusé et N'EST PAS écrit", async () => {
    readMock.mockResolvedValue(testSellerProfile());
    const res = await PATCH(req("PATCH", { siren: "732829321" }));
    expect(res.status).toBe(400);
    const body = await jsonOf(res);
    expect(body.error.details.invalid.join(" ")).toContain("siren");
    expect(writeMock).not.toHaveBeenCalled();
  });

  it("une valeur déjà en base et invalide ne verrouille PAS la correction d'un autre champ", async () => {
    // Le cas réel : 0022 a semé une clé de TVA fausse. Si la garde jugeait le profil entier,
    // PLUS AUCUNE écriture ne serait possible — l'utilisateur ne pourrait jamais réparer la TVA.
    readMock.mockResolvedValue({ ...testSellerProfile(), vatNumber: "FR00000000000" });
    writeMock.mockResolvedValue({ ...testSellerProfile(), vatNumber: "FR00000000000", city: "Lyon" });

    const res = await PATCH(req("PATCH", { city: "Lyon" }));
    expect(res.status).toBe(200);
    expect(writeMock.mock.calls[0]?.[1]).toEqual({ city: "Lyon" });
  });

  it("réparer la TVA fausse fonctionne : la nouvelle valeur est jugée, et acceptée si correcte", async () => {
    readMock.mockResolvedValue({ ...testSellerProfile(), vatNumber: "FR00000000000" });
    writeMock.mockResolvedValue({ ...testSellerProfile(), vatNumber: "FR12000000000" });
    const res = await PATCH(req("PATCH", { vatNumber: "FR12000000000" }));
    expect(res.status).toBe(200);
  });

  it("la forme est normalisée avant écriture : casse et espaces ne sont pas des données", async () => {
    readMock.mockResolvedValue(testSellerProfile());
    writeMock.mockResolvedValue(testSellerProfile());
    // IBAN RÉELLEMENT VALIDE au mod 97 (clé `11` calculée, pas supposée) : la route juge la
    // forme avant d'écrire, un IBAN fabriqué pour les besoins du test serait donc refusé.
    await PATCH(
      req("PATCH", {
        countryCode: "fr",
        siren: "55 210 0554",
        iban: "fr11 3000 2005 5000 0012 3456 789",
      }),
    );
    expect(writeMock.mock.calls[0]?.[1]).toEqual({
      countryCode: "FR",
      siren: "552100554",
      iban: "FR1130002005500000123456789",
    });
  });

  it("une zone vidée est un effacement explicite, transmis comme null", async () => {
    readMock.mockResolvedValue(testSellerProfile());
    writeMock.mockResolvedValue(testSellerProfile());
    await PATCH(req("PATCH", { rcs: "" }));
    expect(writeMock.mock.calls[0]?.[1]).toEqual({ rcs: null });
  });
});

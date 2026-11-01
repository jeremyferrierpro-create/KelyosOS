/**
 * Feature 027 — contrat HTTP de la route RÉELLE `/api/company/lookup`.
 *
 * Le contrat tient en une phrase : **cette route ne peut rien écrire.** Elle rend une
 * PROPOSITION, l'humain la valide dans Réglages, et `/api/company` l'écrit. Ce que les tests
 * figent :
 *   - la garde de session et la portée `company:read` (lire une source publique pour remplir un
 *     formulaire n'est pas encore modifier son identité légale → `company:write` n'est pas requis,
 *     et `crm:read`/`erp:read` ne suffisent pas) ;
 *   - les trois refus de l'annuaire, cartographiés sur les codes DU NOYAU : `invalid_input` 400,
 *     `not_found` 404, `unavailable` 503 — avec `details.reason` qui nomme la cause exacte ;
 *   - une saisie invalide ne déclenche AUCUNE requête réseau ;
 *   - la réponse ne propose JAMAIS de numéro de TVA : la source ne le porte pas (mesuré `null`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { writeCompanyProfile } from "@/lib/company/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
// Mocké pour être ACCUSÉ d'inactivité : cette route n'a pas de dépôt, et doit le prouver.
vi.mock("@/lib/company/repository", () => ({
  readCompanyProfile: vi.fn(),
  writeCompanyProfile: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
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

function req(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/company/lookup", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/** Enveloppe JSON servie par `/api/company/lookup` (typée au champ près pour les assertions). */
type Envelope = {
  data: {
    written: boolean;
    source: string;
    etatAdministratif: string;
    proposal: {
      legalName: string;
      siren: string;
      vatNumber: string | null;
      vatOnDebits: string | null;
    };
  };
  error: { code: string; details: { reason: string; source: string } };
};

async function jsonOf(res: Response): Promise<Envelope> {
  return (await res.json()) as Envelope;
}

/** Réponse de l'annuaire : le relevé RÉEL du 30/10/2026 (SIREN 552100554, PEUGEOT SA). */
const ANNUAIRE_HIT = {
  results: [
    {
      siren: "552100554",
      nom_complet: "PEUGEOT SA",
      nature_juridique: "5699",
      etat_administratif: "C",
      activite_principale: "70.10Z",
      siege: { siret: "55210055400054", code_postal: "78140", libelle_commune: "VELIZY-VILLACOUBLAY" },
    },
  ],
  total_results: 1,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  writeMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("gardes", () => {
  it("sans session → 401, aucune requête à l'annuaire", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    expect((await POST(req({ q: "552100554" }))).status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("une portée d'un autre domaine ne suffit pas", async () => {
    for (const scopes of [[SCOPE.crmRead], [SCOPE.erpRead], [SCOPE.notificationRead]]) {
      resolveAuthMock.mockResolvedValue(makeAuth(scopes));
      expect((await POST(req({ q: "552100554" }))).status, scopes.join("+")).toBe(403);
    }
  });

  it("entorse d'origine → 403 avant toute résolution", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    const res = await POST(req({ q: "552100554" }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("la portée company:write N'EST PAS exigée : proposer n'est pas écrire", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(ANNUAIRE_HIT)));
    expect((await POST(req({ q: "552100554" }))).status).toBe(200);
  });
});

describe("la route n'écrit rien", () => {
  it("ni le dépôt entreprise ni aucun écriture ne sont touchés, et la réponse le dit", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(ANNUAIRE_HIT)));
    const body = await jsonOf(await POST(req({ q: "552100554" })));
    expect(writeMock).not.toHaveBeenCalled();
    expect(body.data.written).toBe(false);
    expect(body.data.proposal.legalName).toBe("PEUGEOT SA");
    expect(body.data.proposal.siren).toBe("552100554");
    expect(body.data.source).toContain("recherche-entreprises.api.gouv.fr");
  });

  it("la proposition porte l'état administratif SANS le corriger, et AUCUNE TVA", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(ANNUAIRE_HIT)));
    const body = await jsonOf(await POST(req({ q: "552100554" })));
    // `C` = cessée : affiché, pas masqué, pas « réparé ».
    expect(body.data.etatAdministratif).toBe("C");
    expect(body.data.proposal.vatNumber).toBeNull();
    expect(body.data.proposal.vatOnDebits).toBeNull();
  });
});

describe("les trois refus, cartographiés sur les codes du noyau", () => {
  beforeEach(() => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.companyRead]));
  });

  it("saisie invalide → 400, et AUCUNE requête réseau", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const body = await jsonOf(await POST(req({ q: "123" })));
    expect(body.error.code).toBe("invalid_input");
    expect(body.error.details.reason).toBe("lookup_invalid_input");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("corps sans `q`, ou avec une clé inconnue → 400 au contrat", async () => {
    for (const body of [{}, { q: "" }, { q: "552100554", tenantId: "tAutre" }]) {
      const res = await POST(req(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("annuaire inconnu (aucun résultat) → 404 nommé, pas un profil vide", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ results: [], total_results: 0 })));
    const body = await jsonOf(await POST(req({ q: "000000000" })));
    expect(body.error.code).toBe("not_found");
    expect(body.error.details.reason).toBe("lookup_no_result");
  });

  it("annuaire coupé → 503, et RIEN n'est proposé par défaut", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    const body = await jsonOf(await POST(req({ q: "552100554" })));
    expect(body.error.code).toBe("unavailable");
    expect(body.error.details.reason).toBe("lookup_unavailable");
    expect(body.data).toBeUndefined();
  });

  it("l'annuaire répond pour un AUTRE SIREN → 404 : on ne pré-remplit pas avec le voisin", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(ANNUAIRE_HIT)));
    const body = await jsonOf(await POST(req({ q: "732829320" })));
    expect(body.error.code).toBe("not_found");
    expect(body.error.details.reason).toBe("lookup_no_result");
    expect(body.error.details.source).toBe("recherche-entreprises.api.gouv.fr");
  });
});

/**
 * specs/043 T019 (FR-006, D-3bis) — contrat HTTP de `/api/settings/pricing/rate-cards`.
 *
 * Les deux refus que ce fichier existe pour prouver :
 *   1. **changer un tarif n'existe pas** : un `PATCH` qui porte autre chose que `validTo` est refusé
 *      **structurellement**, avant la moindre lecture ou écriture en base — la route n'a même pas
 *      besoin de savoir quelle carte est visée ;
 *   2. **deux cartes qui se recouvrent** sont refusées en nommant la colonne et les deux dates :
 *      c'est `findCardOverlap` (pur, conservé volontairement après la mesure D-3) qui décide, et
 *      `insertRateCard` n'est jamais atteint.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { GET, PATCH, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { closeRateCard, insertRateCard, listRateCards, readPricingSettings } from "@/lib/services/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/services/store", () => ({
  listRateCards: vi.fn(),
  insertRateCard: vi.fn(),
  closeRateCard: vi.fn(),
  readPricingSettings: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listRateCards);
const insertMock = vi.mocked(insertRateCard);
const closeMock = vi.mocked(closeRateCard);
const settingsMock = vi.mocked(readPricingSettings);

const TENANT = "aaaaaaaa-1111-4111-8111-111111111111";
const FAMILLE = "ffffffff-1111-4111-8111-111111111111";
const CARTE = "cccccccc-1111-4111-8111-111111111111";

const CARTE_OUVERTE = {
  id: CARTE,
  tenantId: TENANT,
  rateKind: "bill",
  familyId: FAMILLE,
  roleCode: "dev",
  rateCents: 85_000,
  currency: "EUR",
  unit: "day",
  validFrom: "2026-01-01",
  validTo: null,
  note: null,
};

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "atelier", name: "Atelier", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "operateur", kind: "human", scopes },
    session: {
      id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h",
      createdAt: now, expiresAt: null, revokedAt: null,
    },
  };
}

function req(method: string, body?: unknown): NextRequest {
  return new NextRequest("http://localhost:3777/api/settings/pricing/rate-cards", {
    method,
    headers: { host: "localhost", origin: "http://localhost:3777" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  insertMock.mockReset();
  closeMock.mockReset();
  settingsMock.mockReset();
  // La résolution `familyCode` → `family_id` **de ce tenant** passe par les réglages lus : c'est le
  // seul endroit où l'atelier a déjà ouvert cette famille (marge posée).
  settingsMock.mockResolvedValue({
    defaultCurrency: "EUR",
    defaultPaymentTermCode: "deposit_30",
    engineVersion: "pricing-1",
    families: [{ id: FAMILLE, code: "web_build", label: "Création web", targetMarginBps: 3000 }],
  });
});

describe("043 T019 — une carte se remplace à compter d'une date, elle ne se modifie pas", () => {
  it("401 anonyme sans SQL, et un PATCH qui touche au taux est refusé AVANT toute écriture", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await POST(req("POST", { rateKind: "bill" }))).status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsRead]));
    const lectureSeule = await POST(req("POST", {
      rateKind: "bill", familyCode: "web_build", roleCode: "dev",
      rateCents: 90_000, currency: "EUR", unit: "day", validFrom: "2026-07-01",
    }));
    expect(lectureSeule.status).toBe(403);
    expect((await lectureSeule.json()).error.message).toContain(SCOPE.settingsWrite);
    expect(insertMock).not.toHaveBeenCalled();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    const changementDeTaux = await PATCH(req("PATCH", { id: CARTE, rateCents: 90_000 }));
    expect(changementDeTaux.status).toBe(422);
    const corps = await changementDeTaux.json();
    expect(corps.error.message).toContain("RATE_CARD_IMMUTABLE");
    expect(corps.error.details.champ).toBe("rateCents");
    // **Aucun** effet en base : ni lecture de la carte visée, ni écriture.
    expect(closeMock).not.toHaveBeenCalled();

    // La seule écriture admise : la clôture.
    closeMock.mockResolvedValue({ ...CARTE_OUVERTE, validTo: "2026-07-01" });
    const cloture = await PATCH(req("PATCH", { id: CARTE, validTo: "2026-07-01" }));
    expect(cloture.status).toBe(200);
    expect(closeMock.mock.calls[0]![0]).toBe(TENANT);
    expect((await cloture.json()).data.card.validTo).toBe("2026-07-01");
  });

  it("deux cartes chevauchées du même scope → 422 nommé avec colonne et dates, et AUCUNE insertion", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    // La période en cause est **déjà fermée** : l'index partiel `erp_rate_cards_open_unique` ne voit
    // que les cartes ouvertes (`log/v6-probe-exclusion.log`), c'est exactement le trou que
    // `findCardOverlap` (code) doit boucher avant l'insertion.
    const CARTE_FERME_E = { ...CARTE_OUVERTE, validTo: "2026-06-01" };
    listMock.mockResolvedValue([CARTE_FERME_E]);
    insertMock.mockResolvedValue({ ...CARTE_FERME_E, validTo: null, validFrom: "2026-07-01", rateCents: 90_000 });

    const chevauchee = await POST(req("POST", {
      rateKind: "bill", familyCode: "web_build", roleCode: "dev",
      rateCents: 90_000, currency: "EUR", unit: "day", validFrom: "2026-03-01",
    }));
    expect(chevauchee.status).toBe(422);
    const corps = await chevauchee.json();
    expect(corps.error.message).toContain("RATE_CARD_OVERLAP");
    expect(corps.error.details.colonnes).toContain("valid_from");
    expect(corps.error.details.valid_from).toBe("2026-03-01");
    expect(corps.error.details.avec).toBe(CARTE);
    expect(insertMock).not.toHaveBeenCalled();

    // Le geste D14 juste — **à compter du** 01/07 — n'est pas un chevauchement (bord `[)` exclusif).
    const remplacements = await POST(req("POST", {
      rateKind: "bill", familyCode: "web_build", roleCode: "dev",
      rateCents: 90_000, currency: "EUR", unit: "day", validFrom: "2026-07-01",
    }));
    expect(remplacements.status).toBe(200);
    expect(insertMock).toHaveBeenCalledTimes(1);

    // Une unité hors liste fermée (la base la borne, le seuil aussi) : 400 nommé.
    expect((await POST(req("POST", {
      rateKind: "bill", familyCode: "web_build", roleCode: "dev",
      rateCents: 90_000, currency: "EUR", unit: "semaine", validFrom: "2026-07-01",
    }))).status).toBe(400);
  });
});

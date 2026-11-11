/**
 * specs/043 T021 (FR-006, FR-004, D-6) — contrat HTTP de `/api/erp/services/estimate`.
 *
 * Le point entier de cette route est là : **le prix vient du serveur**. Un client ne déclare pas
 * un total, il demande un chiffrage ; la valeur rendue est celle de `computePriceVersion`, et la
 * version écrite en base est **la même** que celle qui s'affiche (SC-005 côté contrat).
 *
 * Les mocks suivent le patron mesuré (`erp/payments/route.test.ts`) : le **dépôt** est mocké —
 * `resolveAuth`, `requireScope`, les gardes **pures** (`rate-card.ts`, `fx.ts`, `engine.ts`) et la
 * SHA-256 restent RÉELS. C'est ce qui rend le second test utile : le refus de change est joué par
 * le moteur, pas rejoué par le test.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  listFxRates, listRateCards, listServices, listVersionNumbers, readPricingSettings, writePriceVersion,
} from "@/lib/services/store";
import { sellerTaxRatesBps } from "@/lib/erp/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/services/store", () => ({
  readPricingSettings: vi.fn(),
  listRateCards: vi.fn(),
  listServices: vi.fn(),
  listFxRates: vi.fn(),
  listVersionNumbers: vi.fn(),
  writePriceVersion: vi.fn(),
}));
vi.mock("@/lib/erp/repository", () => ({ sellerTaxRatesBps: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const settingsMock = vi.mocked(readPricingSettings);
const cardsMock = vi.mocked(listRateCards);
const servicesMock = vi.mocked(listServices);
const fxMock = vi.mocked(listFxRates);
const numbersMock = vi.mocked(listVersionNumbers);
const writeMock = vi.mocked(writePriceVersion);
const taxMock = vi.mocked(sellerTaxRatesBps);

const TENANT = "aaaaaaaa-1111-4111-8111-111111111111";
const FAMILLE = "ffffffff-1111-4111-8111-111111111111";
const SERVICE = "bbbbbbbb-1111-4111-8111-111111111111";
const CARTE = "cccccccc-1111-4111-8111-111111111111";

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

function req(body?: unknown): NextRequest {
  return new NextRequest("http://localhost:3777/api/erp/services/estimate", {
    method: "POST",
    headers: { host: "localhost", origin: "http://localhost:3777" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const REGLAGE = {
  defaultCurrency: "EUR",
  defaultPaymentTermCode: "deposit_30",
  engineVersion: "pricing-1",
  families: [{ id: FAMILLE, code: "web_build", label: "Création web", targetMarginBps: 3000 }],
};
const PRESTATION = {
  id: SERVICE, tenantId: TENANT, familyId: FAMILLE, familyCode: "web_build",
  code: "site-vitrine", title: "Site vitrine", unit: "flat", description: null,
  active: true, recurrenceYears: null,
};
const CARTE_FLATTE = {
  id: CARTE, tenantId: TENANT, rateKind: "bill", familyId: FAMILLE, roleCode: null,
  rateCents: 450_000, currency: "EUR", unit: "flat", validFrom: "2026-01-01", validTo: null,
  note: null,
};

function cheminValide(corps: Record<string, unknown> = {}) {
  return {
    at: "2026-03-01",
    taxBps: 2000,
    items: [{ kind: "service", serviceId: SERVICE }],
    ...corps,
  };
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  settingsMock.mockReset();
  cardsMock.mockReset();
  servicesMock.mockReset();
  fxMock.mockReset();
  numbersMock.mockReset();
  writeMock.mockReset();
  taxMock.mockReset();
  settingsMock.mockResolvedValue(REGLAGE);
  servicesMock.mockResolvedValue([PRESTATION]);
  cardsMock.mockResolvedValue([CARTE_FLATTE]);
  fxMock.mockResolvedValue([]);
  numbersMock.mockResolvedValue([]);
  taxMock.mockResolvedValue([0, 2000]);
  writeMock.mockResolvedValue({ id: "vvvvvvvv-1111-4111-8111-111111111111", number: 1 });
});

describe("043 T021 — le montant rendu vient du moteur, et un refus n'écrit rien", () => {
  it("401 anonyme sans écriture, 403 sans `erp:write`, et un total déclaré par le client ne change rien", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    expect((await POST(req(cheminValide()))).status).toBe(401);
    expect(writeMock).not.toHaveBeenCalled();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await POST(req(cheminValide()))).status).toBe(403);
    expect(writeMock).not.toHaveBeenCalled();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(req(cheminValide({
      // Deux champs que le contrat ne connaît pas : un client qui **prétend** un total.
      subtotalCents: 1,
      totalCents: 2,
      lines: [{ lineTotalCents: 3 }],
    })));
    expect(res.status).toBe(200);
    const corps = await res.json();

    // 450 000 centimes HT (carte `flat` à 4 500 €), TVA 2 000 bps = 90 000, TTC 540 000.
    expect(corps.data.version.subtotalCents).toBe(450_000);
    expect(corps.data.version.taxCents).toBe(90_000);
    expect(corps.data.version.totalCents).toBe(540_000);
    expect(corps.data.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(corps.data.engineVersion).toBe("pricing-1");
    // Ce que la base reçoit **est** ce que le moteur a rendu — pas ce que le client a envoyé.
    const dossier = writeMock.mock.calls[0]![1];
    expect(dossier.totals.subtotalCents).toBe(450_000);
    expect(dossier.totals.totalCents).toBe(540_000);
    expect(dossier.digest).toBe(corps.data.digest);
    expect(JSON.stringify(dossier).includes("\"subtotalCents\":1")).toBe(false);
  });

  it("change absent et carte absente sont refusés NOMMÉMENT, et aucune version n'est écrite", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));

    // Une devise qui n'est pas celle des cartes, sans taux apporté → D-6 : refus, jamais `1`.
    const sansChange = await POST(req(cheminValide({ currency: "XAF" })));
    expect(sansChange.status).toBe(422);
    const corps = await sansChange.json();
    expect(corps.error.message).toContain("FX_RATE_ABSENT");
    expect(corps.error.details.from).toBe("EUR");
    expect(corps.error.details.to).toBe("XAF");
    expect(writeMock).not.toHaveBeenCalled();

    // La carte du forfait n'existe qu'à partir du 01/01/2026 : un chiffrage antérieur refuse.
    const avantTouteCarte = await POST(req(cheminValide({ at: "2025-06-01" })));
    expect(avantTouteCarte.status).toBe(422);
    expect((await avantTouteCarte.json()).error.message).toContain("RATE_CARD_ABSENT");
    expect(writeMock).not.toHaveBeenCalled();

    // Un taux de TVA hors pack du vendeur est un taux inventé : refusé, et rien n'est écrit.
    const tvaInventee = await POST(req(cheminValide({ taxBps: 555 })));
    expect(tvaInventee.status).toBe(422);
    expect((await tvaInventee.json()).error.message).toContain("TAX_RATE_ABSENT");
    expect(writeMock).not.toHaveBeenCalled();

    // Une entrée sans ligne n'est pas un devis à 0 €.
    expect((await POST(req({ at: "2026-03-01", taxBps: 0, items: [] }))).status).toBe(400);
    expect(writeMock).not.toHaveBeenCalled();
  });
});

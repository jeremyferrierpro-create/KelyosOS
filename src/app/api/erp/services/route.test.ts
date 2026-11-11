/**
 * specs/043 T020 (FR-006) — contrat HTTP de `/api/erp/services`.
 *
 * Le test qui nomme une cloison : un porteur de `settings:write` — qui peut donc poser une marge
 * et une carte — **n'a pas** `erp:write`. Le paramétrage et la vente sont deux domaines (acquis
 * `specs/018`) ; une portée qui déborde de l'un à l'autre est exactement ce que ces routes ont le
 * droit d'interdire.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { createService, listServices } from "@/lib/services/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/services/store", () => ({
  listServices: vi.fn(),
  createService: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listServices);
const createMock = vi.mocked(createService);

const TENANT = "aaaaaaaa-1111-4111-8111-111111111111";
const FAMILLE = "ffffffff-1111-4111-8111-111111111111";

const SERVICE = {
  id: "bbbbbbbb-1111-4111-8111-111111111111",
  tenantId: TENANT,
  familyId: FAMILLE,
  familyCode: "web_build",
  code: "site-vitrine",
  title: "Site vitrine",
  unit: "flat",
  description: null,
  active: true,
  recurrenceYears: null,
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
  return new NextRequest("http://localhost:3777/api/erp/services", {
    method,
    headers: { host: "localhost", origin: "http://localhost:3777" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  createMock.mockReset();
});

describe("043 T020 — /api/erp/services est cloisonné par portée et par tenant", () => {
  it("401 anonyme sans SQL, et `settings:write` ne donne NI `erp:read` NI `erp:write`", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await POST(req("POST", { code: "x", title: "T", familyCode: "web_build", unit: "flat" }))).status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();

    // Le porteur de réglages lit et pose les tarifs ; il ne crée **pas** de prestation.
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsRead, SCOPE.settingsWrite]));
    const lecture = await GET(req("GET"));
    expect(lecture.status).toBe(403);
    expect((await lecture.json()).error.message).toContain(SCOPE.erpRead);

    const ecriture = await POST(req("POST", {
      code: "site-vitrine", title: "Site vitrine", familyCode: "web_build", unit: "flat",
    }));
    expect(ecriture.status).toBe(403);
    expect((await ecriture.json()).error.message).toContain(SCOPE.erpWrite);
    expect(createMock).not.toHaveBeenCalled();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    listMock.mockResolvedValue([SERVICE]);
    const rendu = await GET(req("GET"));
    expect(rendu.status).toBe(200);
    expect((await rendu.json()).data.services[0].code).toBe("site-vitrine");
    expect(listMock).toHaveBeenCalledWith(TENANT, expect.anything());
  });

  it("une prestation se crée sous `erp:write`, et une famille ou une unité hors liste fermée est refusée à champ nommé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));

    const familleInconnue = await POST(req("POST", {
      code: "audit-seo", title: "Audit SEO", familyCode: "seo", unit: "flat",
    }));
    expect(familleInconnue.status).toBe(400);
    expect(Object.keys((await familleInconnue.json()).error.details)).toContain("familyCode");

    const uniteInconnue = await POST(req("POST", {
      code: "audit-seo", title: "Audit SEO", familyCode: "consulting", unit: "quart-dheure",
    }));
    expect(uniteInconnue.status).toBe(400);
    expect(Object.keys((await uniteInconnue.json()).error.details)).toContain("unit");

    // Une récurrence posée sur une prestation qui n'est pas annuelle n'a pas de sens : refus nommé,
    // et le dépôt n'est pas atteint (la borne `1…10` est déjà dans le contrat).
    const recurrenceHorsAnnee = await POST(req("POST", {
      code: "audit-seo", title: "Audit SEO", familyCode: "consulting", unit: "flat", recurrenceYears: 2,
    }));
    expect(recurrenceHorsAnnee.status).toBe(422);
    expect((await recurrenceHorsAnnee.json()).error.details.champ).toBe("recurrence_years");
    expect(createMock).not.toHaveBeenCalled();

    // La fixture **rendue** par le dépôt est celle qui correspond à la demande : relue avec sa
    // famille, son unité et sa récurrence (le dépôt joint `erp_service_families.code`).
    createMock.mockResolvedValue({
      ...SERVICE, familyCode: "web_maintenance", code: "maintenance-12-mois",
      title: "Maintenance 12 mois", unit: "year", recurrenceYears: 1,
    });
    const cree = await POST(req("POST", {
      code: "maintenance-12-mois", title: "Maintenance 12 mois",
      familyCode: "web_maintenance", unit: "year", recurrenceYears: 1,
    }));
    expect(cree.status).toBe(200);
    // Le tenant vient de la session, jamais du client : premier argument du dépôt.
    expect(createMock.mock.calls[0]![0]).toBe(TENANT);
    expect((await cree.json()).data.service.familyCode).toBe("web_maintenance");
  });
});

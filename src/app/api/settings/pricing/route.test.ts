/**
 * specs/043 T018 (FR-006) — contrat HTTP de `/api/settings/pricing`.
 *
 * Patron mesuré `src/app/api/settings/route.test.ts` : `resolveAuth` est mocké, `requireScope`
 * et les gardes **restent réels**. Le dépôt est mocké **comme dépôt** (patron
 * `src/app/api/erp/payments/route.test.ts`) : ce que ces deux tests assertent tient en une phrase —
 * **rien n'est écrit avant que la garde ait parlé**.
 *   1. sans session → 401 et **aucun** appel au dépôt ; et `settings:write` ne donne **pas** la
 *      lecture (acquis D-1 de `specs/046` : lire n'est pas écrire) ;
 *   2. un code hors liste fermée (famille, modalité) ou une marge hors `0…9 999` → refus **à champs
 *      nommés**, et l'écriture n'est **pas** tentée.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { readPricingSettings, writePricingSettings } from "@/lib/services/store";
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
  writePricingSettings: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const readMock = vi.mocked(readPricingSettings);
const writeMock = vi.mocked(writePricingSettings);

const TENANT = "aaaaaaaa-1111-4111-8111-111111111111";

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

function req(method: string, body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost:3777/api/settings/pricing", {
    method,
    headers: { host: "localhost", origin: "http://localhost:3777", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const SANS_ECRITURE = () => expect(writeMock).not.toHaveBeenCalled();

beforeEach(() => {
  resolveAuthMock.mockReset();
  readMock.mockReset();
  writeMock.mockReset();
});

describe("043 T018 — /api/settings/pricing est gouverné avant d'être consultatif", () => {
  it("sans session → 401 sans SQL ; sans la portée → 403 qui la nomme ; settings:write ne donne pas la lecture", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const anonyme = await GET(req("GET"));
    expect(anonyme.status).toBe(401);
    expect(await anonyme.json().then((b) => b.error.code)).toBe("unauthorized");
    expect(readMock).not.toHaveBeenCalled();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const sansPortee = await GET(req("GET"));
    expect(sansPortee.status).toBe(403);
    expect((await sansPortee.json()).error.message).toContain(SCOPE.settingsRead);
    expect(readMock).not.toHaveBeenCalled();

    // D-1 (acquis 046) : écrire n'est pas lire.
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));
    expect((await GET(req("GET"))).status).toBe(403);

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsRead]));
    readMock.mockResolvedValue({
      defaultCurrency: "EUR",
      defaultPaymentTermCode: "deposit_30",
      engineVersion: "pricing-1",
      families: [{ id: "f1", code: "web_build", label: "Création web", targetMarginBps: 3000 }],
    });
    const rendu = await GET(req("GET"));
    expect(rendu.status).toBe(200);
    const body = await rendu.json();
    expect(body.data.defaultCurrency).toBe("EUR");
    // Le premier argument du dépôt **est** le tenant : la lecture cloisonnée se lit dans l'appel.
    expect(readMock).toHaveBeenCalledWith(TENANT);
  });

  it("POST : un code ou une marge hors liste fermée est refusé à champs nommés, sans aucune écriture", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    expect((await POST(req("POST", { defaultCurrency: "EUR" }))).status).toBe(401);
    SANS_ECRITURE();

    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.settingsWrite]));

    // Famille hors `SERVICE_FAMILY_CODES` : 400, et le champ fautif est **désigné**.
    const mauvaiseFamille = await POST(req("POST", { familyMargins: [{ code: "plomberie", targetMarginBps: 4000 }] }));
    expect(mauvaiseFamille.status).toBe(400);
    const detailFamille = (await mauvaiseFamille.json()).error.details;
    expect(Object.keys(detailFamille).join(" ")).toContain("familyMargins");

    // Marge à 10 000 bps : hors `BETWEEN 0 AND 9999`, refusée **avant** l'écriture.
    const margePleine = await POST(req("POST", { familyMargins: [{ code: "web_build", targetMarginBps: 10_000 }] }));
    expect(margePleine.status).toBe(400);
    expect(Object.keys((await margePleine.json()).error.details).join(" ")).toContain("targetMarginBps");

    // Modalité de paiement hors liste fermée.
    const mauvaiseModalite = await POST(req("POST", { defaultPaymentTermCode: "net_45_jours" }));
    expect(mauvaiseModalite.status).toBe(400);

    // Devise hors `^[A-Z]{3}$` : la colonne a une forme, l'écran ne la négocie pas.
    expect((await POST(req("POST", { defaultCurrency: "eur" }))).status).toBe(400);
    SANS_ECRITURE();

    // La forme juste passe, et le dépôt est appelé **avec le tenant en premier argument**.
    writeMock.mockResolvedValue({
      defaultCurrency: "XAF",
      defaultPaymentTermCode: "three_parts",
      engineVersion: "pricing-1",
      families: [{ id: "f1", code: "web_build", label: "Création web", targetMarginBps: 4200 }],
    });
    const ok = await POST(req("POST", {
      defaultCurrency: "XAF",
      defaultPaymentTermCode: "three_parts",
      familyMargins: [{ code: "web_build", targetMarginBps: 4200 }],
    }));
    expect(ok.status).toBe(200);
    expect(writeMock.mock.calls[0]![0]).toBe(TENANT);
    expect((await ok.json()).data.defaultCurrency).toBe("XAF");
  });
});

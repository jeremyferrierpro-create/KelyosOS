/**
 * Feature 018 — GARDE de pagination (FR-015).
 *
 * Le défaut mesuré : les routes CRM bornent `limit` à `PAGINATION_MAX_LIMIT`, alors que
 * `crmClient` demandait `200` et que `Crm.tsx` passait `200` aux deux listes. La route
 * répond `400 invalid_response` — donc **l'écran ne peut pas charger**. Ni les tests de
 * route (`limit=999` → 400, borne volontaire) ni la preuve live (qui respectait la borne)
 * ne pouvaient le voir : seule la chaîne client→route le pouvait.
 *
 * Ce fichier rend la divergence **impossible à reproduire sans rouge** : il compare la
 * borne du client à celle de la route, et vérifie que TOUTe demande émise par le client
 * — y compris une demande déraisonnable — passe le schéma de la route.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { PAGINATION_MAX_LIMIT, PaginationSchema } from "@/lib/kernel/contracts";
import {
  CRM_FETCH_LIMIT,
  getCrmPipeline,
  listCrmContacts,
  listCrmDeals,
} from "./crmClient";

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "corr" });

function stubFetch() {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(envelope({ count: 0, contacts: [], deals: [], pipeline: { columns: [], outcomes: [] } })), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Le `limit` réellement envoyé, lu dans l'URL passée à fetch. */
function limitOfCall(fetchMock: ReturnType<typeof stubFetch>, index = 0): number {
  const url = new URL(String(fetchMock.mock.calls[index][0]), "http://localhost");
  const raw = url.searchParams.get("limit");
  expect(raw, "toute lecture envoie une limite").not.toBeNull();
  return Number(raw);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("bornes client et route", () => {
  it("la borne demandée par le client ne dépasse jamais la borne de la route", () => {
    // Si quelqu'un relève CRM_FETCH_LIMIT au-dessus de PAGINATION_MAX_LIMIT, ce test
    // rougit AVANT que l'écran ne casse en production.
    expect(CRM_FETCH_LIMIT).toBeLessThanOrEqual(PAGINATION_MAX_LIMIT);
  });

  it("la borne du client est acceptée par le schéma de la route", () => {
    expect(PaginationSchema.safeParse({ limit: CRM_FETCH_LIMIT }).success).toBe(true);
    // Et la valeur immédiatement au-dessus de la borne de la route est refusée : la
    // frontière est bien celle de la route, pas une coïncidence de valeurs identiques.
    expect(PaginationSchema.safeParse({ limit: PAGINATION_MAX_LIMIT + 1 }).success).toBe(false);
  });
});

describe("aucune demande du client ne peut sortir de la borne", () => {
  it("une demande déraisonnable est ramenée dans la borne, pas envoyée telle quelle", async () => {
    for (const asked of [5000, -1, 0, Number.NaN, 1.9, Number.POSITIVE_INFINITY]) {
      const fetchMock = stubFetch();
      await listCrmContacts(asked);
      const sent = limitOfCall(fetchMock);
      expect(
        PaginationSchema.safeParse({ limit: sent }).success,
        `contacts: limite demandée ${asked} → envoyée ${sent}`,
      ).toBe(true);

      const fetchMock2 = stubFetch();
      await listCrmDeals(asked);
      expect(
        PaginationSchema.safeParse({ limit: limitOfCall(fetchMock2) }).success,
        `affaires: limite demandée ${asked} → envoyée ${limitOfCall(fetchMock2)}`,
      ).toBe(true);

      const fetchMock3 = stubFetch();
      await getCrmPipeline(asked);
      expect(PaginationSchema.safeParse({ limit: limitOfCall(fetchMock3) }).success).toBe(true);
    }
  });

  it("la limite par défaut est la borne du client (et non un nombre magique par fonction)", async () => {
    const fetchMock = stubFetch();
    await listCrmContacts();
    expect(limitOfCall(fetchMock)).toBe(CRM_FETCH_LIMIT);

    const fetchMock2 = stubFetch();
    await listCrmDeals();
    expect(limitOfCall(fetchMock2)).toBe(CRM_FETCH_LIMIT);

    const fetchMock3 = stubFetch();
    await getCrmPipeline();
    expect(limitOfCall(fetchMock3)).toBe(CRM_FETCH_LIMIT);
  });
});

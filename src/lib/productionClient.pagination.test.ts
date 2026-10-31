/**
 * Feature 019 — GARDE de parité de pagination (FR-013).
 *
 * LE DÉFAUT MESURÉ QUI IMPOSE CE FICHIER (feature 018) : les routes bornent `limit` à
 * `PAGINATION_MAX_LIMIT`, alors que `crmClient` demandait `200` et que l'écran passait `200`.
 * La route répond `400` — donc **l'écran ne peut pas charger**. Ni les tests de route (qui
 * voulaient ce `400`) ni la preuve live (qui respectait la borne) ne pouvaient le voir : seule
 * la chaîne client → route le pouvait.
 *
 * La production reprend exactement cette surface : trois listes bornées (`deliverables`,
 * `time-entries`, `summary`). Ce fichier rend la divergence **impossible à reproduire sans
 * rouge** : il compare la borne du client à celle de la route, puis vérifie que TOUTE limite
 * envoyée par le client passe le schéma de la route — y compris sur une demande déraisonnable.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { PAGINATION_MAX_LIMIT, PaginationSchema } from "@/lib/kernel/contracts";
import {
  PRODUCTION_FETCH_LIMIT,
  clampLimit,
  getProjectSummary,
  listDeliverables,
  listTimeEntries,
  withinRouteLimit,
} from "./productionClient";

const PROJECT = "11111111-1111-4111-8111-111111111111";

/** Enveloppe unique, licite pour les trois lectures bornées. */
function envelope(data: Record<string, unknown>) {
  return { ok: true, data, correlationId: "corr" };
}

function stubFetch() {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(
      JSON.stringify(
        envelope({
          count: 0,
          limit: PAGINATION_MAX_LIMIT,
          truncated: false,
          asOf: "2026-10-29",
          deliverables: [],
          entries: [],
          // Agrégat : deux régimes de nombres, tous entiers sûrs.
          progress: { total: 0, counts: { todo: 0, doing: 0, done: 0, blocked: 0 }, percent: 0, hasDeliverables: false },
          totalMinutes: 0,
          overdue: 0,
          byDeliverable: {},
          projectOnlyMinutes: 0,
          deliverablesTruncated: false,
          timeTruncated: false,
        }),
      ),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Le `limit` réellement envoyé, lu dans l'URL passée à fetch — pas celui qu'on a demandé. */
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
  it("la borne demandée par productionClient ne dépasse jamais la borne des routes", () => {
    // Si quelqu'un relève PRODUCTION_FETCH_LIMIT au-dessus de PAGINATION_MAX_LIMIT, ce test
    // rougit AVANT que l'écran de production ne casse.
    expect(PRODUCTION_FETCH_LIMIT).toBeLessThanOrEqual(PAGINATION_MAX_LIMIT);
    expect(withinRouteLimit(PRODUCTION_FETCH_LIMIT)).toBe(true);
  });

  it("la borne du client passe le schéma de la route, et la valeur au-dessus est refusée", () => {
    expect(PaginationSchema.safeParse({ limit: PRODUCTION_FETCH_LIMIT }).success).toBe(true);
    // La frontière est bien celle de la route, pas une coïncidence de deux valeurs identiques.
    expect(PaginationSchema.safeParse({ limit: PAGINATION_MAX_LIMIT + 1 }).success).toBe(false);
  });
});

describe("aucune lecture de productionClient ne peut sortir de la borne", () => {
  it("une demande déraisonnable est ramenée dans la borne, pas envoyée telle quelle", async () => {
    for (const asked of [5000, -1, 0, Number.NaN, 1.9, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      const deliverables = stubFetch();
      await listDeliverables(PROJECT, asked);
      const sentDeliverables = limitOfCall(deliverables);
      expect(
        PaginationSchema.safeParse({ limit: sentDeliverables }).success,
        `livrables : limite demandée ${asked} → envoyée ${sentDeliverables}`,
      ).toBe(true);

      const time = stubFetch();
      await listTimeEntries(PROJECT, asked);
      const sentTime = limitOfCall(time);
      expect(
        PaginationSchema.safeParse({ limit: sentTime }).success,
        `temps : limite demandée ${asked} → envoyée ${sentTime}`,
      ).toBe(true);

      const summary = stubFetch();
      await getProjectSummary(PROJECT, asked);
      const sentSummary = limitOfCall(summary);
      expect(
        PaginationSchema.safeParse({ limit: sentSummary }).success,
        `agrégat : limite demandée ${asked} → envoyée ${sentSummary}`,
      ).toBe(true);
    }
  });

  it("la limite par défaut est la borne du client (pas un nombre magique par fonction)", async () => {
    const deliverables = stubFetch();
    await listDeliverables(PROJECT);
    expect(limitOfCall(deliverables)).toBe(PRODUCTION_FETCH_LIMIT);

    const time = stubFetch();
    await listTimeEntries(PROJECT);
    expect(limitOfCall(time)).toBe(PRODUCTION_FETCH_LIMIT);

    const summary = stubFetch();
    await getProjectSummary(PROJECT);
    expect(limitOfCall(summary)).toBe(PRODUCTION_FETCH_LIMIT);
  });

  it("`clampLimit` ne fabrique jamais de 0 : une limite licite est bornée, jamais annulée", () => {
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-5)).toBe(1);
    expect(clampLimit(37)).toBe(37);
    expect(clampLimit(PAGINATION_MAX_LIMIT)).toBe(PAGINATION_MAX_LIMIT);
    expect(clampLimit(PAGINATION_MAX_LIMIT + 1)).toBe(PRODUCTION_FETCH_LIMIT);
    // Une valeur non entière ne devient pas un flottant au détour d'un `Math.round`.
    expect(clampLimit(10.9)).toBe(10);
    expect(Number.isInteger(clampLimit(10.9))).toBe(true);
  });

  it("le chemin d'URL porte l'espace : aucune requête ne charrie de `tenantId` ni de `projectId`", async () => {
    const fetchMock = stubFetch();
    await listDeliverables(PROJECT, 10, { state: "doing" });
    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://localhost");
    expect(url.pathname).toBe(`/api/production/projects/${PROJECT}/deliverables`);
    expect(url.searchParams.get("state")).toBe("doing");
    expect(url.searchParams.has("tenantId")).toBe(false);
    expect(url.searchParams.has("projectId")).toBe(false);
    expect(url.searchParams.has("progress")).toBe(false);
    expect(url.searchParams.has("percent")).toBe(false);
  });
});

/**
 * Feature 019 — contrat HTTP de la route RÉELLE `/api/production/projects/[id]/summary`.
 *
 * CE TEST FIGE D'ABORD L'ABSENCE D'ÉCRITURE : la route n'exporte ni POST, ni PATCH, ni DELETE.
 * Un avancement et un cumul qui se saisiraient seraient deux chiffres libres de mentir
 * (FR-004, FR-003) — l'invariant ne se démontre pas en lisant le code, il se verrouille ici.
 *
 * `resolveAuth` est mocké ; `projectSummary` est mockée (elle fait cinq requêtes), mais le
 * module pur `time` reste RÉEL : c'est lui qui rend `minutesLabel`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import * as route from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { projectSummary, type ProductionSummary } from "@/lib/production/repository";
import { projectInTenant } from "@/lib/projects/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/projects/repository", () => ({ projectInTenant: vi.fn() }));
vi.mock("@/lib/production/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, projectSummary: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const summaryMock = vi.mocked(projectSummary);
const projectMock = vi.mocked(projectInTenant);

const TENANT = "tA";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const DELIVERABLE = "22222222-2222-4222-8222-222222222222";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Agrégat tel que le dépôt le rend : pourcentage ENTIER sur comptes de population entière. */
function summary(overrides: Partial<ProductionSummary> = {}): ProductionSummary {
  return {
    projectId: PROJECT,
    progress: {
      total: 4,
      counts: { todo: 2, doing: 1, blocked: 0, done: 1 },
      percent: 25,
      hasDeliverables: true,
    },
    totalMinutes: 300,
    overdue: 1,
    byDeliverable: { [DELIVERABLE]: 300 },
    projectOnlyMinutes: 0,
    asOf: "2026-10-29",
    limit: 50,
    deliverablesTruncated: false,
    timeTruncated: false,
    ...overrides,
  };
}

function ctx(id: string = PROJECT) {
  return { params: Promise.resolve({ id }) };
}

function req(method: string, search = ""): NextRequest {
  return new NextRequest(`http://localhost/api/production/projects/${PROJECT}/summary${search}`, {
    method,
    headers: { host: "localhost" },
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  summaryMock.mockReset();
  projectMock.mockReset();
  projectMock.mockResolvedValue(true);
});

// --------------------------------------------------------------- L'invariant d'absence d'écriture

describe("surface de la route summary", () => {
  it("aucun verbe d'écriture n'est exporté : un agrégat ne se saisit pas (FR-004)", () => {
    expect(route.GET).toBeTypeOf("function");
    expect("POST" in route).toBe(false);
    expect("PATCH" in route).toBe(false);
    expect("PUT" in route).toBe(false);
    expect("DELETE" in route).toBe(false);
  });
});

// --------------------------------------------------------------------------- GET

describe("GET /api/production/projects/[id]/summary", () => {
  it("sans session → 401, agrégat jamais calculé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(401);
    expect(summaryMock).not.toHaveBeenCalled();
  });

  it("production:write seul ne donne pas le droit de lire → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(403);
    expect(summaryMock).not.toHaveBeenCalled();
  });

  it("nominal : avancement entier, minutes entières, libellé rendu par la fonction pure", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    summaryMock.mockResolvedValue(summary());

    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);

    // FR-003 : le pourcentage est un entier, les minutes sont des minutes entières.
    expect(json.data.progress.percent).toBe(25);
    expect(Number.isInteger(json.data.progress.percent)).toBe(true);
    expect(json.data.totalMinutes).toBe(300);
    expect(json.data.minutesLabel).toBe("5 h");

    // Le jour jugé est dit : un nombre dérivé sans date se relit comme une vérité.
    expect(json.data.asOf).toBe("2026-10-29");
    expect(summaryMock.mock.calls[0][0]).toBe(TENANT);
    expect(summaryMock.mock.calls[0][1]).toBe(PROJECT);
  });

  it("US2.2 : zéro livrable rend 0 % défini, jamais NaN ni null", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    summaryMock.mockResolvedValue(
      summary({
        progress: { total: 0, counts: { todo: 0, doing: 0, blocked: 0, done: 0 }, percent: 0, hasDeliverables: false },
        totalMinutes: 0,
        overdue: 0,
        byDeliverable: {},
        projectOnlyMinutes: 0,
      }),
    );

    const res = await GET(req("GET"), ctx());
    const json = await res.json();
    expect(json.data.progress.percent).toBe(0);
    expect(Number.isNaN(json.data.progress.percent)).toBe(false);
    expect(json.data.progress.hasDeliverables).toBe(false);
    expect(json.data.minutesLabel).toBe("0 min");
  });

  it("FR-012 : les drapeaux de troncature traversent la route — une liste bornée est annoncée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    summaryMock.mockResolvedValue(summary({ deliverablesTruncated: true, timeTruncated: true, limit: 100 }));

    const res = await GET(req("GET", "?limit=100"), ctx());
    const json = await res.json();
    expect(json.data.deliverablesTruncated).toBe(true);
    expect(json.data.timeTruncated).toBe(true);
    expect(json.data.limit).toBe(100);
    // Les totaux viennent de la population entière : ils sont rendus tels quels, non « recalculés
    // sur ce qui reste », ce qui serait le vrai mensonge d'une liste tronquée.
    expect(json.data.progress.percent).toBe(25);
    expect(json.data.totalMinutes).toBe(300);
  });

  it("espace hors du tenant → 404 avant agrégation (existence non sondable, FR-010)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    projectMock.mockResolvedValue(false);
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(404);
    expect(summaryMock).not.toHaveBeenCalled();
  });

  it("identifiant d'espace non UUID → 400, base jamais interrogée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET"), ctx("pas-un-uuid"));
    expect(res.status).toBe(400);
    expect(projectMock).not.toHaveBeenCalled();
    expect(summaryMock).not.toHaveBeenCalled();
  });

  it("?limit=5000 → 400 hors borne PaginationSchema", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET", "?limit=5000"), ctx());
    expect(res.status).toBe(400);
    expect(summaryMock).not.toHaveBeenCalled();
  });

  it("limite licite est transmise au dépôt telle quelle", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    summaryMock.mockResolvedValue(summary({ limit: 10 }));
    const res = await GET(req("GET", "?limit=10"), ctx());
    expect(res.status).toBe(200);
    expect(summaryMock.mock.calls[0][2]).toBe(10);
  });

  it("tenantId client ignoré : l'agrégat se prend sur le tenant de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    summaryMock.mockResolvedValue(summary());
    const res = await GET(req("GET", "?tenantId=t-etranger"), ctx());
    expect(res.status).toBe(200);
    expect(summaryMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("un agrégat que le dépôt ne sait pas calculer échoue bruyamment : jamais un 200 au cumul incertain", async () => {
    // `breakDownTime` refuse les minutes non entières ; le dépôt propage l'incohérence au lieu
    // de rendre un total approximatif. Une réponse d'erreur est vraie ; un chiffre plausible
    // calculé sur des données incohérentes est un mensonge bien présenté (FR-003, §11.3).
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    summaryMock.mockRejectedValue(new Error("Cumul de temps illisible sur l'espace"));
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(500);
    expect(res.ok).toBe(false);
  });
});

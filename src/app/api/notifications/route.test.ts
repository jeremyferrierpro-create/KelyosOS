/**
 * Feature 021 / P056 — T024 : contrat HTTP des routes RÉELLES `/api/notifications` et `…/[id]`.
 *
 * Ce que ni les modules purs ni les tests du dépôt ne peuvent voir :
 *   - l'ORDRE des gardes : entorse d'origine sur le scan → 403 **avant** toute résolution de
 *     session (une écriture refusée ne doit pas même regarder qui la demande) ;
 *   - `notification:write` ne donne PAS le droit de lister, et `notification:read` ne donne PAS le
 *     droit de scanner : les deux portées sont distinctes parce qu'elles n'ont pas les mêmes effets
 *     (FR-011) ;
 *   - ce qui TRAVERSE le bord : un `tenantId`, `principalId` ou `scopes` envoyé par le client est
 *     strippé par le contrat, et le dépôt reçoit les PORTÉES DE LA SESSION — si un client pouvait
 *     proposer ses portées, toute la mécanique `skippedSources` serait décorative ;
 *   - les VERBES ABSENTS sont déclarés et TENUS : `DELETE` et `PUT` n'existent pas sur ces
 *     ressources, et une promesse écrite dans un commentaire ne se vérifie pas — les clés exportées
 *     du module de route, si.
 *
 * `resolveAuth` est mocké (l'`AuthContext` est injecté) mais `requireScope`, `mustParse`,
 * `PaginationSchema`, `assertTrustedOrigin` et `resolveHorizonDays` restent RÉELS : ce sont eux, le
 * contrat. Le dépôt, lui, est simulé — ses garde-fous ont `repository.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import * as collectionRoute from "./route";
import * as itemRoute from "./[id]/route";
import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  DEFAULT_HORIZON_DAYS,
  dismissNotification,
  listNotifications,
  markNotificationRead,
  scanTenant,
  type NotificationRow,
  type ScanResult,
} from "@/lib/notifications/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { NOTIFICATION_VERBS } from "@/lib/notifications/notifications-input";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/notifications/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    listNotifications: vi.fn(),
    scanTenant: vi.fn(),
    markNotificationRead: vi.fn(),
    dismissNotification: vi.fn(),
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listNotifications);
const scanMock = vi.mocked(scanTenant);
const markMock = vi.mocked(markNotificationRead);
const dismissMock = vi.mocked(dismissNotification);

const TENANT = "11111111-1111-4111-8111-111111111111";
const PRINCIPAL = "22222222-2222-4222-8222-222222222222";
const ALERT_ID = "33333333-3333-4333-8333-333333333333";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: PRINCIPAL, tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: PRINCIPAL, tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(
  method: string,
  search = "",
  body?: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`http://localhost/api/notifications${search}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Corps ILLISIBLE, mais annoncé comme du JSON — le cas que `.catch(() => ({}))` avalerait. */
function rawBodyReq(body: string): NextRequest {
  return new NextRequest("http://localhost/api/notifications", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body,
  });
}

const itemParams = (id: string) => ({ params: Promise.resolve({ id }) });

function alertRow(over: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: ALERT_ID,
    kind: "invoice_overdue",
    dedupeKey: `erp_documents:${ALERT_ID}:invoice_overdue`,
    title: "Facture FA-2026-0001 en retard de paiement",
    body: "Échéance du 2026-02-20, impayée.",
    severity: "urgent",
    entityKind: "document",
    entityId: ALERT_ID,
    projectId: null,
    asOf: "2026-02-28",
    createdAt: "2026-02-28T08:00:00.000Z",
    readAt: null,
    dismissedAt: null,
    revokedAt: null,
    state: "unread",
    ...over,
  };
}

/** Un scan qui n'a rien trouvé, rendu avec SES champs de transparence. */
function scanResult(over: Partial<ScanResult> = {}): ScanResult {
  return {
    asOf: "2026-03-01",
    horizonDays: DEFAULT_HORIZON_DAYS,
    counters: { read: 4, created: 1, refreshed: 0, alreadyPresent: 0, revoked: 0, undatable: 0 },
    skippedSources: [{ source: "erp_documents", reason: "portée erp:read absente" }],
    truncatedSources: [],
    revocationSkipped: null,
    signals: 1,
    ...over,
  };
}

/** Les verbes réellement exportés par un module de route App Router. */
function verbsOf(mod: Record<string, unknown>): string[] {
  return Object.keys(mod).filter((k) => ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(k));
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  scanMock.mockReset();
  markMock.mockReset();
  dismissMock.mockReset();
});

describe("GET /api/notifications", () => {
  it("sans session → 401, dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("notification:write seul ne donne pas le droit de LISTER → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : destinataire et tenant de la SESSION, fenêtre et compteur rendus", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    listMock.mockResolvedValue({ notifications: [alertRow()], count: 1, truncated: false, unread: 1 });

    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.correlationId).toBeTruthy();
    expect(json.data.count).toBe(1);
    expect(json.data.truncated).toBe(false);
    expect(json.data.unread).toBe(1);
    expect(json.data.limit).toBe(50);
    // L'état rendu est celui que le dépôt DÉRIVE des horodatages, pas une colonne lue.
    expect(json.data.notifications[0].state).toBe("unread");
    expect(listMock.mock.calls[0][0]).toMatchObject({ tenantId: TENANT, principalId: PRINCIPAL });
  });

  it("un `tenantId` de query est ignoré : le chemin reste celui de la session (FR-012)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    listMock.mockResolvedValue({ notifications: [], count: 0, truncated: false, unread: 0 });
    const res = await GET(req("GET", "?limit=10&tenantId=t-etranger&principalId=p-etranger"));
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toMatchObject({ tenantId: TENANT, principalId: PRINCIPAL, limit: 10 });
  });

  it("`limit` hors borne → 400 typé, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    const res = await GET(req("GET", "?limit=0"));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("invalid_input");
    expect(listMock).not.toHaveBeenCalled();
  });

  it("base indisponible → 503 `unavailable`, et NON une liste vide (FR-016, US « edge »)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    listMock.mockRejectedValue(KernelError.unavailable("Persistance du runtime indisponible."));
    const res = await GET(req("GET"));
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error.code).toBe("unavailable");
    expect(json.data).toBeUndefined();
  });

  it("le défaut d'horizon est RENDU, sans que l'écran ait à le recoder", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    listMock.mockResolvedValue({ notifications: [], count: 0, truncated: false, unread: 0 });
    const json = await (await GET(req("GET"))).json();
    expect(json.data.defaultHorizonDays).toBe(DEFAULT_HORIZON_DAYS);
    expect(json.data.defaultHorizonDays).toBe(7);
  });
});

describe("POST /api/notifications — le scan est une écriture", () => {
  it("origine cross-site → 403 AVANT toute résolution de session", async () => {
    const res = await POST(req("POST", "", {}, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(scanMock).not.toHaveBeenCalled();
  });

  it("notification:read seul ne donne pas le droit de scanner → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    const res = await POST(req("POST"));
    expect(res.status).toBe(403);
    expect(scanMock).not.toHaveBeenCalled();
  });

  it("sans corps : horizon demandé `undefined`, et c'est le juge du dépôt qui prend le défaut", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    scanMock.mockResolvedValue(scanResult());
    const res = await POST(req("POST"));
    expect(res.status).toBe(200);
    expect(scanMock.mock.calls[0][0].requestedHorizon).toBeUndefined();
    expect(scanMock.mock.calls[0][0].tenantId).toBe(TENANT);
    expect(scanMock.mock.calls[0][0].principalId).toBe(PRINCIPAL);
  });

  it("les PORTÉES viennent de la session, jamais du corps (sinon `skippedSources` serait décoratif)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite, SCOPE.notificationRead]));
    scanMock.mockResolvedValue(scanResult());
    await POST(
      req("POST", "", {
        horizonDays: 14,
        tenantId: "t-etranger",
        principalId: "p-etranger",
        scopes: ["erp:read", "crm:read", "production:read"],
      }),
    );
    const args = scanMock.mock.calls[0][0];
    expect(args.requestedHorizon).toBe(14);
    expect(args.tenantId).toBe(TENANT);
    expect(args.principalId).toBe(PRINCIPAL);
    // Les trois portées de domaine proposées par le client n'ont PAS été retenues.
    expect(args.scopes).toEqual([SCOPE.notificationWrite, SCOPE.notificationRead]);
  });

  it("un JSON annoncé et illisible est un 400, pas un « corps absent »", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    const res = await POST(rawBodyReq("{ horizonDays"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("Corps JSON invalide");
    expect(scanMock).not.toHaveBeenCalled();
  });

  it("un horizon hors borne arrive INTACT au juge, et son refus est rendu en 400 (SC-007)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    const { resolveHorizonDays } = await import("@/lib/notifications/limits");
    scanMock.mockImplementation(async (args) => {
      // LE JUGE RÉEL, appelé depuis la route : une seule autorité sur la borne, pas de doublure.
      const resolved = resolveHorizonDays(args.requestedHorizon);
      if (!resolved.ok) throw KernelError.invalidInput(resolved.reason);
      return scanResult({ horizonDays: resolved.days });
    });
    const res = await POST(req("POST", "", { horizonDays: 90 }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("invalid_input");
    expect(json.error.message).toContain("horizon hors borne");
    expect(scanMock.mock.calls[0][0].requestedHorizon).toBe(90);
  });

  it("les trois champs de transparence sont rendus TEL QUELS, jamais réduits à un compteur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    scanMock.mockResolvedValue(
      scanResult({
        truncatedSources: ["crm_deals"],
        revocationSkipped: "200 alertes vivantes lues, borne de 200 atteinte : aucune révocation jugée sur ce scan",
      }),
    );
    const json = await (await POST(req("POST"))).json();
    expect(json.data.skippedSources).toEqual([{ source: "erp_documents", reason: "portée erp:read absente" }]);
    expect(json.data.truncatedSources).toEqual(["crm_deals"]);
    expect(json.data.revocationSkipped).toContain("aucune révocation jugée");
    expect(json.data.counters).toMatchObject({ read: 4, created: 1 });
  });

  it("lecture seule sur le domaine : la route N'IMPORTE aucun chemin d'exécution ni de décision (FR-007)", async () => {
    // Le contrat vit dans le fichier source, pas dans l'intention : un `executeMission` importé par
    // erreur serait invisible aux 200 tests du dépôt. Motifs relevés sur le noyau réel.
    const files = ["route.ts", "[id]/route.ts"];
    for (const file of files) {
      const path = fileURLToPath(new URL(`./${file}`, import.meta.url));
      const source = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
      expect(source).not.toMatch(/\b(executeMission|runGovernedTool|startMission|resumeMission|decideApproval|decide)\s*\(/);
      expect(source).not.toMatch(/from "@\/lib\/kernel\/(execution|approval|orchestrator|tools)/);
    }
  });
});

describe("PATCH /api/notifications/[id] — le geste humain, sous garde", () => {
  it("origine cross-site → 403 avant résolution", async () => {
    const res = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "read" }, { "sec-fetch-site": "cross-site" }), itemParams(ALERT_ID));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("notification:read seul ne donne pas le droit d'écrire le cycle → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationRead]));
    const res = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "dismiss" }), itemParams(ALERT_ID));
    expect(res.status).toBe(403);
    expect(dismissMock).not.toHaveBeenCalled();
  });

  it("identifiant non-uuid → 400, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    const res = await PATCH(req("PATCH", "/not-a-uuid", { action: "read" }), itemParams("not-a-uuid"));
    expect(res.status).toBe(400);
    expect(markMock).not.toHaveBeenCalled();
  });

  it("action inconnue → 400 typé : le contrat est fermé à `read` et `dismiss`", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    const res = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "approve" }), itemParams(ALERT_ID));
    expect(res.status).toBe(400);
    // « approve » est justement le geste qui n'existe pas : la route ne peut pas l'écrire.
    expect(markMock).not.toHaveBeenCalled();
    expect(dismissMock).not.toHaveBeenCalled();
  });

  it("marquer lu : tenant et destinataire de la session, horodatage DU SERVEUR", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    markMock.mockResolvedValue({ ok: true, notification: alertRow({ state: "read", readAt: "2026-03-01T09:00:00.000Z" }) });
    // Un `now` et un `state` proposés par le client sont strippés par le contrat : la route date elle-même.
    const res = await PATCH(
      req("PATCH", `/${ALERT_ID}`, { action: "read", now: "1999-01-01T00:00:00.000Z", state: "dismissed", principalId: "p-etranger" }),
      itemParams(ALERT_ID),
    );
    expect(res.status).toBe(200);
    const args = markMock.mock.calls[0][0];
    expect(args.tenantId).toBe(TENANT);
    expect(args.principalId).toBe(PRINCIPAL);
    expect(args.id).toBe(ALERT_ID);
    expect(args.now).toBeInstanceOf(Date);
    expect(args.now.getFullYear()).toBeGreaterThan(2020);
    expect(Object.keys(args).sort()).toEqual(["id", "now", "principalId", "tenantId"]);
    expect((await res.json()).data.notification.state).toBe("read");
  });

  it("écarter appelle LE GESTE DEMANDÉ, pas les deux", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    dismissMock.mockResolvedValue({ ok: true, notification: alertRow({ state: "dismissed", dismissedAt: "2026-03-01T09:00:00.000Z" }) });
    const res = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "dismiss" }), itemParams(ALERT_ID));
    expect(res.status).toBe(200);
    expect(dismissMock).toHaveBeenCalledTimes(1);
    expect(markMock).not.toHaveBeenCalled();
    expect((await res.json()).data.action).toBe("dismiss");
  });

  it("transition interdite → 409 avec le MOTIF DU DÉPÔT tel quel, CHECK compris", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    markMock.mockResolvedValue({
      ok: false,
      code: "transition",
      reason: "Alerte écartée : la marquer lu reviendrait sur un geste humain (kernel_notifications_cycle_chk).",
    });
    const res = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "read" }), itemParams(ALERT_ID));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toContain("kernel_notifications_cycle_chk");
    expect(json.error.details).toMatchObject({ code: "transition", action: "read" });
  });

  it("absence ou autre tenant → 404 ; cycle bougé → 409 — deux refus que la route ne confond pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.notificationWrite]));
    dismissMock.mockResolvedValue({ ok: false, code: "not_found", reason: "Notification introuvable." });
    const missing = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "dismiss" }), itemParams(ALERT_ID));
    expect(missing.status).toBe(404);

    dismissMock.mockResolvedValue({
      ok: false,
      code: "concurrent",
      reason: "La notification a changé de cycle entre la lecture et l'écriture.",
    });
    const raced = await PATCH(req("PATCH", `/${ALERT_ID}`, { action: "dismiss" }), itemParams(ALERT_ID));
    expect(raced.status).toBe(409);
    expect((await raced.json()).error.details.code).toBe("concurrent");
  });

  it("les verbes absents sont DÉCLARÉS absents, et la déclaration est tenue", () => {
    expect(verbsOf(collectionRoute)).toEqual([...NOTIFICATION_VERBS.collection]);
    expect(verbsOf(itemRoute)).toEqual([...NOTIFICATION_VERBS.item]);
    for (const verb of NOTIFICATION_VERBS.absent) {
      // Indexé en `Record` assumé : TypeScript sait déjà que ces clés n'existent pas (le tester par
      // le compilateur serait le vérifier par lui-même). Ce que ce test garde, c'est le RUNTIME —
      // qu'un futur `export async function DELETE` n'apparaisse pas ici sans passer par le contrat.
      expect((collectionRoute as Record<string, unknown>)[verb]).toBeUndefined();
      expect((itemRoute as Record<string, unknown>)[verb]).toBeUndefined();
    }
  });
});

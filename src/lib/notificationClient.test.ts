/**
 * Feature 021 / P056 — T025 : tests du client PUR `notificationClient`.
 *
 * Ce que ni les modules purs ni les routes ne peuvent voir, dans l'ordre de gravité :
 *   1. **Un refus n'est jamais un vide.** Une `401`, une `403` de portée, une `409` de transition ou
 *      un corps non JSON lèvent une `NotificationClientError` portant le code machine, le MESSAGE
 *      SERVEUR TEL QUEL et le `correlationId`. Rendre `[]` à la place presenterait « rien à
 *      signaler » comme un constat alors que c'est une panne (FR-016) ;
 *   2. **Les vocabulaires se vérifient à la lecture** contre les listes fermées du CODE — les mêmes
 *      que la base tient par CHECK et que `apply-0020.mjs` relit. Un `kind` que l'écran ne sait pas
 *      traduire n'est pas une variante à tolérer : c'est une alerte à laquelle il inventerait un
 *      libellé, et un contenu inventé à l'écran est exactement ce que FR-015 interdit ;
 *   3. **L'état et les comptes se recalculent avec les FONCTIONS DU SERVEUR** (`stateOf`,
 *      `isStillPending`) et l'écart est DIT (`stateMatch`, `unreadMatch`, `countMatch`,
 *      `countersCoherent`) — deux implémentations d'un même cycle pourraient se contredire ;
 *   4. **La projection est le filtre, pas le miroir** : une colonne de plus côté serveur n'atteint
 *      pas le DOM sans passage explicite ici ;
 *   5. une seule fabrique d'URL, et AUCUN chemin de serveur dans le bundle (invariant scanné sur le
 *      source, parce qu'un `import` de `repository` ne rougit dans aucun des tests ci-dessus).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  clampLimit,
  dismiss,
  gesture,
  itemUrl,
  listUrl,
  markRead,
  NOTIFICATION_FETCH_LIMIT,
  NotificationClientError,
  runScan,
  scanUrl,
  withinRouteLimit,
  fetchNotifications,
} from "./notificationClient";
import { PAGINATION_MAX_LIMIT } from "@/lib/kernel/contracts";
import { HORIZON_DEFAULT_DAYS, HORIZON_MAX_DAYS, MAX_BODY_CHARS, MAX_TITLE_CHARS } from "@/lib/notifications/limits";

const ALERT = "33333333-3333-4333-8333-333333333333";
const PROJECT = "11111111-1111-4111-8111-111111111111";

/** Une alerte VIVANTE non lue, telle que la route la rend (l'objet `NotificationRow` complet). */
function alertJson(overrides: Record<string, unknown> = {}) {
  return {
    id: ALERT,
    kind: "invoice_overdue",
    dedupeKey: `erp_documents:${ALERT}:invoice_overdue`,
    title: "Facture FA-2026-0001 en retard de paiement",
    body: "Échéance du 2026-02-20, impayée.",
    severity: "urgent",
    entityKind: "document",
    entityId: ALERT,
    projectId: PROJECT,
    asOf: "2026-03-01",
    createdAt: "2026-03-01T08:00:00.000Z",
    readAt: null,
    dismissedAt: null,
    revokedAt: null,
    state: "unread",
    ...overrides,
  };
}

function listJson(overrides: Record<string, unknown> = {}) {
  return {
    notifications: [alertJson()],
    count: 1,
    truncated: false,
    unread: 1,
    limit: NOTIFICATION_FETCH_LIMIT,
    asOf: "2026-03-01",
    defaultHorizonDays: HORIZON_DEFAULT_DAYS,
    ...overrides,
  };
}

function scanJson(overrides: Record<string, unknown> = {}) {
  return {
    asOf: "2026-03-01",
    horizonDays: HORIZON_DEFAULT_DAYS,
    counters: { read: 4, created: 1, refreshed: 0, alreadyPresent: 0, revoked: 0, undatable: 0 },
    skippedSources: [{ source: "erp_documents", reason: "portée erp:read absente" }],
    truncatedSources: [],
    revocationSkipped: null,
    signals: 1,
    ...overrides,
  };
}

/** La signature du faux : celle d'un `fetch`, pour que `mock.calls` reste un couple (url, options). */
type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Réponse du runtime : enveloppe `{ok, data, correlationId}` comme les routes gouvernées. */
function respond(data: unknown, status = 200, correlationId = "corr-x") {
  // Le faux ne lit ni l'URL ni les options, il rend la même enveloppe ; les appels sont
  // inspectés APRÈS coup par `callsOf`, depuis `mock.calls`.
  return vi.fn<FetchFn>(async () =>
    new Response(JSON.stringify({ ok: status < 400, data, correlationId }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function refuse(code: string, message: string, status: number, details?: unknown, correlationId = "corr-refus") {
  return vi.fn<FetchFn>(async () =>
    new Response(JSON.stringify({ ok: false, error: { code, message, details }, correlationId }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function callsOf(fn: ReturnType<typeof respond>) {
  return fn.mock.calls.map((c) => ({ url: String(c[0]), init: c[1] as RequestInit | undefined }));
}

/** Le source du client, commentaires et cordes à part, pour les invariants qui ne testent pas un comportement. */
function clientSource(): string {
  const path = fileURLToPath(new URL("./notificationClient.ts", import.meta.url));
  return readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
}

afterEach(() => vi.unstubAllGlobals());

// ------------------------------------------------------- 1. Un refus n'est jamais un vide

describe("refus typés — le message du runtime traverse intact", () => {
  it("401 sans session : l'erreur porte code, message et correlationId — jamais []", async () => {
    vi.stubGlobal("fetch", refuse("unauthorized", "Session absente ou expirée.", 401));
    await expect(fetchNotifications()).rejects.toMatchObject({
      name: "NotificationClientError",
      code: "unauthorized",
      status: 401,
      message: "Session absente ou expirée.",
      correlationId: "corr-refus",
    });
  });

  it("403 de portée : le motif du serveur est conservé MOT POUR MOT", async () => {
    const reason = "Portée notification:write absente pour ce principal.";
    vi.stubGlobal("fetch", refuse("forbidden", reason, 403));
    const err = await runScan().catch((e) => e);
    expect(err).toBeInstanceOf(NotificationClientError);
    expect(err.message).toBe(reason);
    expect(err.status).toBe(403);
  });

  it("409 de transition interdite : la contrainte nommée par la base reste lisible (FR-008)", async () => {
    const reason =
      "Alerte écartée : la marquer lu reviendrait sur un geste humain (kernel_notifications_cycle_chk).";
    vi.stubGlobal("fetch", refuse("conflict", reason, 409, { code: "transition", action: "read" }));
    const err = await markRead(ALERT).catch((e) => e);
    expect(err.message).toBe(reason);
    expect(err.details).toMatchObject({ code: "transition", action: "read" });
  });

  it("404 = absence comme une autre : le client n'invente pas de distinction (FR-012)", async () => {
    vi.stubGlobal("fetch", refuse("not_found", "Notification introuvable.", 404));
    const err = await dismiss(ALERT).catch((e) => e);
    expect(err.code).toBe("not_found");
    expect(err.status).toBe(404);
  });

  it("503 base indisponible : le code machine passe tel quel, pas un « scan sans signal »", async () => {
    vi.stubGlobal("fetch", refuse("unavailable", "Persistance du runtime indisponible.", 503));
    const err = await runScan().catch((e) => e);
    expect(err.code).toBe("unavailable");
    expect(err.status).toBe(503);
  });

  it("corps non JSON (proxy, page d'erreur HTML) : refuse, ne rend jamais « aucune alerte »", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>502 Bad Gateway</html>", { status: 502 })));
    const err = await fetchNotifications().catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.status).toBe(502);
  });

  it("runtime injoignable : `network`, status 0 — un échec de transport n'est pas un état du tenant", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    const err = await fetchNotifications().catch((e) => e);
    expect(err).toMatchObject({ code: "network", status: 0 });
  });

  it("enveloppe `ok:true` sans `data` : `invalid_response`, pas une liste vide", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true, correlationId: "c" }), { status: 200 })),
    );
    await expect(fetchNotifications()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// --------------------------------------------------- 2. Les vocabulaires se vérifient à la lecture

describe("parité des vocabulaires — une alerte que l'écran ne sait pas nommer se refuse", () => {
  for (const [field, value] of [
    ["kind", "invoice_paid_at_last_week"],
    ["severity", "critique"],
    ["entityKind", "contract"],
    ["state", "acknowledged"],
  ] as const) {
    it(`${field} « ${value} » hors liste fermée : refus typé nommant la valeur`, async () => {
      vi.stubGlobal("fetch", respond(listJson({ notifications: [alertJson({ [field]: value })] })));
      const err = await fetchNotifications().catch((e) => e);
      expect(err).toBeInstanceOf(NotificationClientError);
      expect(err.code).toBe("invalid_response");
      // Le nom de la valeur inconnue reste dans le message : sans lui, l'anomalie est indicatable.
      expect(err.message).toContain(String(value));
    });
  }

  it("`asOf` non ISO : refus — un jour jugé illisible daterait faux en silence", async () => {
    vi.stubGlobal("fetch", respond(listJson({ notifications: [alertJson({ asOf: "hier" })] })));
    await expect(fetchNotifications()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("un horodatage de cycle non parsé se refuse, il ne devient pas `null`", async () => {
    vi.stubGlobal("fetch", respond(listJson({ notifications: [alertJson({ readAt: "pas une date" })] })));
    const err = await fetchNotifications().catch((e) => e);
    expect(err.message).toContain("readAt");
  });

  it("une alerte sans `created_at` se refuse : elle ne peut être ni triée ni datée", async () => {
    vi.stubGlobal("fetch", respond(listJson({ notifications: [alertJson({ createdAt: null })] })));
    await expect(fetchNotifications()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// ----------------------------------------- 3. L'état et les comptes se recalculent avec le serveur

describe("parité de calcul — ce que l'écran affiche a été recalculé avec la fonction du serveur", () => {
  it("nominal : état rendu = état dérivé, comptes cohérents", async () => {
    vi.stubGlobal("fetch", respond(listJson()));
    const out = await fetchNotifications();
    expect(out.notifications[0].state).toBe("unread");
    expect(out.notifications[0].stateMatch).toBe(true);
    expect(out.pending).toBe(1);
    expect(out.unreadMatch).toBe(true);
    expect(out.countMatch).toBe(true);
    expect(out.defaultHorizonDays).toBe(HORIZON_DEFAULT_DAYS);
  });

  it("le serveur rend `unread` alors que `read_at` est posé : l'écart est DIT, pas caché", async () => {
    vi.stubGlobal(
      "fetch",
      respond(listJson({ notifications: [alertJson({ state: "unread", readAt: "2026-03-01T09:00:00.000Z" })] })),
    );
    const out = await fetchNotifications();
    // La dérivée est `read` : le cycle se relit des horodatages, et le désaccord se voit.
    expect(out.notifications[0].stateMatch).toBe(false);
  });

  it("ligne éteinte rendue comme vivante : `stateMatch` à faux, alors que `revokedAt` n'est pas projeté", async () => {
    // Le contre-exemple du choix ci-dessus : la colonne n'arrive pas à l'écran, MAIS elle est lue
    // pour le contrôle. Sans cette ligne, « ne pas projeter revokedAt » serait une perte
    // d'information ; avec elle, c'est un filtre qui ne rend pas aveugle.
    vi.stubGlobal(
      "fetch",
      respond(listJson({ notifications: [alertJson({ state: "unread", revokedAt: "2026-03-01T10:00:00.000Z" })] })),
    );
    const out = await fetchNotifications();
    expect(out.notifications[0].stateMatch).toBe(false);
    expect(out.notifications[0]).not.toHaveProperty("revokedAt");
  });

  it("`unread` du serveur ≠ recompté : `unreadMatch` à faux, et le recompté est rendu", async () => {
    vi.stubGlobal("fetch", respond(listJson({ unread: 5, notifications: [alertJson(), alertJson({ id: PROJECT })] })));
    const out = await fetchNotifications();
    expect(out.unread).toBe(5);
    expect(out.pending).toBe(2);
    expect(out.unreadMatch).toBe(false);
  });

  it("`count` annoncé ≠ lignes servies : `countMatch` à faux (la troncature se dit, pas se devine)", async () => {
    vi.stubGlobal("fetch", respond(listJson({ count: 9 })));
    const out = await fetchNotifications();
    expect(out.countMatch).toBe(false);
    expect(out.truncated).toBe(false);
  });

  it("compteurs du scan non entiers : refus — un demi-signal ne se compte pas", async () => {
    vi.stubGlobal("fetch", respond(scanJson({ counters: { ...scanJson().counters, created: 1.5 } })));
    const err = await runScan().catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("created");
  });

  it("signaux qui ne se répartissent pas entre création, redite et rafraîchissement : `countersCoherent` à faux", async () => {
    vi.stubGlobal("fetch", respond(scanJson({ signals: 3 })));
    const out = await runScan();
    expect(out.countersCoherent).toBe(false);
    expect(out.counters.created + out.counters.refreshed + out.counters.alreadyPresent).toBe(1);
  });

  it("scan nominal : les trois champs de transparence traversent INTACTS", async () => {
    vi.stubGlobal(
      "fetch",
      respond(
        scanJson({
          counters: { read: 120, created: 2, refreshed: 1, alreadyPresent: 1, revoked: 3, undatable: 2 },
          signals: 4,
          truncatedSources: ["crm_deals"],
          revocationSkipped: "200 alertes vivantes lues, borne de 200 atteinte : aucune révocation jugée sur ce scan",
        }),
      ),
    );
    const out = await runScan();
    expect(out.counters).toMatchObject({ read: 120, created: 2, refreshed: 1, revoked: 3, undatable: 2 });
    expect(out.countersCoherent).toBe(true);
    expect(out.truncatedSources).toEqual(["crm_deals"]);
    expect(out.revocationSkipped).toContain("aucune révocation jugée");
    expect(out.skippedSources).toEqual([{ source: "erp_documents", reason: "portée erp:read absente" }]);
  });

  it("source inconnue du code dans `truncatedSources` : refus — la liste est fermée aussi ici", async () => {
    vi.stubGlobal("fetch", respond(scanJson({ truncatedSources: ["erp_lines"] })));
    const err = await runScan().catch((e) => e);
    expect(err.message).toContain("erp_lines");
  });

  it("une source non lue SANS MOTIF est un refus : `skippedSources` dit quelque chose ou ne dit rien", async () => {
    vi.stubGlobal("fetch", respond(scanJson({ skippedSources: [{ source: "crm_deals" }] })));
    await expect(runScan()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("compteurs absents : refus typé, pas un scan à zéro", async () => {
    vi.stubGlobal("fetch", respond({ ...scanJson(), counters: undefined }));
    await expect(runScan()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// ------------------------------------------------- 4. La projection est un filtre, pas un miroir

describe("projection assainie (FR-015) — une colonne de plus côté serveur n'atteint pas le DOM", () => {
  it("les seules clés projetées sont celles que l'écran a demandées explicitement", async () => {
    vi.stubGlobal("fetch", respond(listJson()));
    const out = await fetchNotifications();
    expect(Object.keys(out.notifications[0]).sort()).toEqual(
      [
        "asOf",
        "body",
        "createdAt",
        "dismissedAt",
        "entityId",
        "entityKind",
        "id",
        "kind",
        "projectId",
        "readAt",
        "severity",
        "state",
        "stateMatch",
        "title",
      ].sort(),
    );
    // `revokedAt` est ABSENT par décision, pas par oubli : la liste du dépôt filtre les alertes
    // éteintes, donc projeter cette colonne serait afficher un `null` perpétuel — et le garde-fou
    // qui attraperait une ligne éteinte rendue vivante est `stateMatch`, pas la colonne.
    expect(out.notifications[0]).not.toHaveProperty("revokedAt");
    expect(out.notifications[0].stateMatch).toBe(true);
  });

  it("une colonne nouvelle, un montant et une matière secrète restent de l'autre côté du bord", async () => {
    vi.stubGlobal(
      "fetch",
      respond(
        listJson({
          notifications: [
            alertJson({
              // Ce que la base et le dépôt savent rendre, et que l'écran ne projette pas.
              dedupeKey: "erp_documents:x:invoice_overdue",
              totalCents: 1234567,
              amount: 12345.67,
              request: "executer rm -rf",
              tokenHash: "a".repeat(64),
              email: "comptable@client.invalid",
            }),
          ],
        }),
      ),
    );
    const row = (await fetchNotifications()).notifications[0];
    const keys = Object.keys(row);
    for (const absent of ["dedupeKey", "totalCents", "amount", "request", "tokenHash", "email"]) {
      expect(keys).not.toContain(absent);
    }
    // La clé interne n'est pas un secret, mais elle n'a aucun usage d'écran : le deep-link passe
    // par `entityKind`/`entityId`, et chaque champ non projeté est un champ qui ne peut pas fuir.
    expect(JSON.stringify(row)).not.toContain("dedupe");
    expect(JSON.stringify(row)).not.toContain("1234567");
  });

  it("les bornes de texte sont CELLES DE LA BASE, rappelées — pas une tolérance d'écran", async () => {
    // Contrôle positif de la parité : une alerte aux dimensions maximales se projette sans être
    // ni coupée ni échappée par le client. Le découpage appartient à `clipLabel`, côté serveur.
    vi.stubGlobal(
      "fetch",
      respond(listJson({ notifications: [alertJson({ title: "T".repeat(MAX_TITLE_CHARS), body: "B".repeat(MAX_BODY_CHARS) })] })),
    );
    const row = (await fetchNotifications()).notifications[0];
    expect(row.title).toHaveLength(MAX_TITLE_CHARS);
    expect(row.body).toHaveLength(MAX_BODY_CHARS);
  });
});

// --------------------------------------------------------------- 5. URLs, verbes et frontière

describe("une seule fabrique d'URL, et rien d'autre autour", () => {
  it("listUrl : défaut à la borne du client, borne inférieure à 1, jamais de 0 inventé", () => {
    expect(listUrl()).toBe(`/api/notifications?limit=${NOTIFICATION_FETCH_LIMIT}`);
    expect(listUrl(0)).toBe(`/api/notifications?limit=1`);
    expect(listUrl(-25)).toBe(`/api/notifications?limit=1`);
    expect(listUrl(Number.NaN)).toBe(`/api/notifications?limit=${NOTIFICATION_FETCH_LIMIT}`);
    expect(listUrl(9999)).toBe(`/api/notifications?limit=${NOTIFICATION_FETCH_LIMIT}`);
  });

  it("régression 018 : la borne du client ne peut pas dépasser celle des routes", () => {
    expect(withinRouteLimit(NOTIFICATION_FETCH_LIMIT)).toBe(true);
    expect(NOTIFICATION_FETCH_LIMIT).toBeLessThanOrEqual(PAGINATION_MAX_LIMIT);
    expect(clampLimit(10_000)).toBeLessThanOrEqual(PAGINATION_MAX_LIMIT);
  });

  it("scanUrl ne porte AUCUNE identité : le tenant et le principal viennent de la session", () => {
    expect(scanUrl()).toBe("/api/notifications");
    expect(scanUrl()).not.toMatch(/tenant|principal|scope/i);
  });

  it("itemUrl : un identifiant non-uuid est refusé AVANT d'entrer dans l'URL", () => {
    // `/a?b` dans un `id` changerait de ressource ; `encodeURIComponent` seul le cacherait.
    for (const bad of ["not-a-uuid", "", `${ALERT}/../erp/documents`, ALERT.slice(0, -1)]) {
      expect(() => itemUrl(bad)).toThrow(NotificationClientError);
    }
    expect(itemUrl(ALERT)).toBe(`/api/notifications/${ALERT}`);
  });

  it("GET nominal : une seule requête, same-origin, sans corps ni bearer", async () => {
    const fetchMock = respond(listJson());
    vi.stubGlobal("fetch", fetchMock);
    await fetchNotifications(20);
    const [c] = callsOf(fetchMock);
    expect(c.url).toBe("/api/notifications?limit=20");
    expect(c.init?.method).toBe("GET");
    expect(c.init?.credentials).toBe("same-origin");
    expect(c.init?.body).toBeUndefined();
    expect(c.init?.headers).toBeUndefined();
  });

  it("POST de scan : le corps ne porte QUE l'horizon, transmis TEL QUEL même hors borne", async () => {
    const fetchMock = respond(scanJson());
    vi.stubGlobal("fetch", fetchMock);
    await runScan(HORIZON_MAX_DAYS + 60);
    const [c] = callsOf(fetchMock);
    expect(c.init?.method).toBe("POST");
    expect(JSON.parse(String(c.init?.body))).toEqual({ horizonDays: HORIZON_MAX_DAYS + 60 });
    // Le juge est `resolveHorizonDays` côté serveur : un client qui pré-réduirait volerait le 400.
    expect(JSON.parse(String(c.init?.body)).horizonDays).toBeGreaterThan(HORIZON_MAX_DAYS);
  });

  it("aucun corps pour un scan par défaut : le serveur prend SON défaut, pas le client", async () => {
    const fetchMock = respond(scanJson());
    vi.stubGlobal("fetch", fetchMock);
    await runScan();
    expect(JSON.parse(String(callsOf(fetchMock)[0].init?.body))).toEqual({});
  });

  it("gestes humains : deux verbes, un seul chemin, corps fermé à `action`", async () => {
    const fetchMock = respond({ notification: alertJson({ state: "read" }), action: "read" });
    vi.stubGlobal("fetch", fetchMock);
    await markRead(ALERT);
    await dismiss(ALERT);
    const [readCall, dismissCall] = callsOf(fetchMock);
    expect(readCall.url).toBe(`/api/notifications/${ALERT}`);
    expect(readCall.init?.method).toBe("PATCH");
    expect(JSON.parse(String(readCall.init?.body))).toEqual({ action: "read" });
    expect(JSON.parse(String(dismissCall.init?.body))).toEqual({ action: "dismiss" });
  });

  it("le client n'émet JAMAIS de `DELETE`, verbe qui n'existe pas sur la ressource", async () => {
    const fetchMock = respond({ notification: alertJson(), action: "read" });
    vi.stubGlobal("fetch", fetchMock);
    await gesture(ALERT, "read");
    expect(callsOf(fetchMock)[0].init?.method).not.toBe("DELETE");
    expect(clientSource()).not.toMatch(/method[^)]*"DELETE"/);
  });

  it("invariant de source : une seule écriture du chemin, et AUCUN module serveur importé", () => {
    const source = clientSource();
    // Le chemin n'apparaît qu'à l'endroit qui le fabrique. Un second littéral serait une seconde
    // frontière, et la route changerait pendant que l'écran croirait encore appeler la précédente.
    expect(source.match(/"\/api\/notifications/g)?.length).toBe(1);
    expect(source).not.toMatch(/@\/lib\/(db|notifications\/repository|kernel\/(auth|store|http|db))/);
    expect(source).not.toMatch(/\b(process\.env|createConnection|neon|drizzle)\b/);
    // `notifications-input` n'est importé que pour son TYPE : effacé à la compilation, donc pas de
    // zod dans le bundle par ce chemin. Un import de valeur ici serait une régression de bundle.
    expect(source).toMatch(/^import type \{ NotificationGesture \} from "@\/lib\/notifications\/notifications-input";$/m);
    expect(source).not.toMatch(/from "zod"/);
  });
});

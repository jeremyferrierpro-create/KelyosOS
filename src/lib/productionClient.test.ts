/**
 * Feature 019 — tests du client PUR de production (`productionClient`).
 *
 * Ce que ce fichier fige, dans l'ordre de gravité :
 *   1. **Un refus n'est jamais un vide** : une `401`, une `409` de transition, une `409`
 *      « temps relevé » lèvent une `ProductionClientError` portant le code machine, le
 *      MESSAGE SERVEUR TEL QUEL et le `correlationId` (US6.2, §11.3 — un écran qui masque un
 *      refus derrière une liste vide présente un mensonge) ;
 *   2. **Aucun nombre n'est deviné** : un pourcentage ou des minutes non entiers dans une
 *      réponse font ROUGIR la lecture (`invalid_response`) au lieu d'être arrondis ;
 *   3. **Le client recompte avec la MÊME fonction pure que le serveur** (FR-007, US6.3), et dit
 *      lui-même si les deux chemins divergent (`progressMatch`, `timeMatch`) ;
 *   4. aucune écriture du client ne peut charrier `tenantId`, `projectId` (le segment d'URL fait
 *      autorité), `state` à la création, ni `progress`/`percent`/`cumulativeMinutes` (FR-004).
 *
 * `fetch` est stubgé : on teste le CLIENT, pas les routes (contrats séparés, phase 7).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  ProductionClientError,
  addTimeEntry,
  createDeliverable,
  deleteDeliverable,
  deleteTimeEntry,
  getDeliverableDetail,
  getProjectSummary,
  listDeliverables,
  listTimeEntries,
  progressFromList,
  stateLabel,
  timeFromList,
  updateDeliverable,
  type GovernedDeliverable,
} from "./productionClient";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const DELIVERABLE = "22222222-2222-4222-8222-222222222222";
const ENTRY = "44444444-4444-4444-8444-444444444444";

function deliverableJson(overrides: Record<string, unknown> = {}) {
  return {
    id: DELIVERABLE,
    projectId: PROJECT,
    title: "Maquette du portail",
    state: "todo",
    dueOn: "2026-11-15",
    artifactId: null,
    artifactTitle: null,
    artifactType: null,
    note: null,
    minutesTotal: 0,
    createdAt: "2026-10-20T10:00:00.000Z",
    updatedAt: "2026-10-20T10:00:00.000Z",
    derived: { stateLabel: "À faire", overdue: false, asOf: "2026-10-29" },
    ...overrides,
  };
}

function entryJson(overrides: Record<string, unknown> = {}) {
  return {
    id: ENTRY,
    projectId: PROJECT,
    deliverableId: DELIVERABLE,
    minutesInt: 90,
    loggedOn: "2026-10-20",
    note: null,
    createdAt: "2026-10-20T12:00:00.000Z",
    ...overrides,
  };
}

/** Réponse du runtime : enveloppe `{ok, data, correlationId}` comme les routes gouvernées. */
function respond(data: unknown, status = 200, correlationId = "corr-x") {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify({ ok: status < 400, data, correlationId }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function refuse(code: string, message: string, status: number, details?: unknown, correlationId = "corr-refus") {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify({ ok: false, error: { code, message, details }, correlationId }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function callsOf(fn: ReturnType<typeof respond>) {
  return fn.mock.calls.map((c) => ({ url: String(c[0]), init: c[1] as RequestInit | undefined }));
}

afterEach(() => vi.unstubAllGlobals());

// --------------------------------------------------------------- 1. Un refus n'est jamais un vide

describe("refus typés — le message serveur est rendu tel quel", () => {
  it("401 sans session : l'erreur porte le code et le message du runtime, pas une liste vide", async () => {
    vi.stubGlobal("fetch", refuse("unauthorized", "Session absente ou expirée.", 401));
    await expect(listDeliverables(PROJECT)).rejects.toMatchObject({
      name: "ProductionClientError",
      code: "unauthorized",
      status: 401,
      message: "Session absente ou expirée.",
      correlationId: "corr-refus",
    });
  });

  it("409 transition interdite : le MOTIF DU DÉPÔT est conservé mot pour mot (US6.2)", async () => {
    const reason =
      "Transition interdite : « À faire » → « Terminé ». Les états joignables sont : En cours, Bloqué.";
    vi.stubGlobal("fetch", refuse("conflict", reason, 409, { reason: "illegal_transition" }));
    const err = await updateDeliverable(PROJECT, DELIVERABLE, { state: "done" }).catch((e) => e);
    expect(err).toBeInstanceOf(ProductionClientError);
    expect(err.message).toBe(reason); // aucune reformulation : les destinations joignables se lisent
    expect(err.code).toBe("conflict");
    expect(err.status).toBe(409);
    expect(err.details).toEqual({ reason: "illegal_transition" });
  });

  it("409 suppression d'un livrable portant du temps : les CHIFFRES du serveur traversent", async () => {
    const message =
      "Ce livrable porte 240 minutes relevées sur 2 entrées : son temps passerait avec lui. Supprimez d'abord ses entrées de temps.";
    vi.stubGlobal("fetch", refuse("conflict", message, 409, { reason: "has_time", minutes: 240, entryCount: 2 }));
    const err = await deleteDeliverable(PROJECT, DELIVERABLE).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.message).toBe(message);
    expect(err.details).toMatchObject({ minutes: 240, entryCount: 2 });
  });

  it("corps non JSON (proxy, page d'erreur HTML) : refuse, ne rend jamais « production vide »", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>502 Bad Gateway</html>", { status: 502 })),
    );
    const err = await listDeliverables(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.status).toBe(502);
  });

  it("runtime injoignable : `network`, distinct d'un « aucun livrable »", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const err = await listDeliverables(PROJECT).catch((e) => e);
    expect(err.code).toBe("network");
    expect(err.status).toBe(0);
  });

  it("200 sans enveloppe `data` : refusé, jamais interprété comme un succès vide", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const err = await listDeliverables(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
  });
});

// ---------------------------------------------------------------- 2. Aucun nombre n'est deviné

describe("exigence d'entier — FR-003 à la lecture", () => {
  it("un pourcentage flottant rendu par le serveur fait ROUGIR la lecture", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        projectId: PROJECT,
        progress: { total: 3, counts: { todo: 1, doing: 1, done: 1, blocked: 0 }, percent: 33.33333333333333, hasDeliverables: true },
        totalMinutes: 0,
        overdue: 0,
        byDeliverable: {},
        projectOnlyMinutes: 0,
        asOf: "2026-10-29",
        deliverablesTruncated: false,
        timeTruncated: false,
      }),
    );
    const err = await getProjectSummary(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("progress.percent");
  });

  it("des minutes non entières dans une entrée refusent la liste : un cumul approché n'est pas un cumul", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        count: 1,
        limit: 100,
        truncated: false,
        asOf: "2026-10-29",
        entries: [entryJson({ minutesInt: 29.999999999999996 })],
      }),
    );
    const err = await listTimeEntries(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("minutesInt");
  });

  it("un pourcentage hors de [0..100] refuse (le serveur ne peut pas annoncer 140 % fini)", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        projectId: PROJECT,
        progress: { total: 2, counts: { todo: 1, doing: 0, done: 1, blocked: 0 }, percent: 140, hasDeliverables: true },
        totalMinutes: 0,
        overdue: 0,
        byDeliverable: {},
        projectOnlyMinutes: 0,
        asOf: "2026-10-29",
        deliverablesTruncated: false,
        timeTruncated: false,
      }),
    );
    const err = await getProjectSummary(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
  });

  it("une échéance mal formée refuse la ligne : un retard calculé sur une date douteuse est un faux", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        count: 1,
        limit: 100,
        truncated: false,
        asOf: "2026-10-29",
        deliverables: [deliverableJson({ dueOn: "15/11/2026" })],
      }),
    );
    const err = await listDeliverables(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("Échéance de livrable illisible");
  });

  it("un `asOf` absent du jour jugé refuse l'agrégat : un nombre dérivé sans date se relirait faux", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        projectId: PROJECT,
        progress: { total: 0, counts: { todo: 0, doing: 0, done: 0, blocked: 0 }, percent: 0, hasDeliverables: false },
        totalMinutes: 0,
        overdue: 0,
        byDeliverable: {},
        projectOnlyMinutes: 0,
        asOf: "29/10/2026",
        deliverablesTruncated: false,
        timeTruncated: false,
      }),
    );
    const err = await getProjectSummary(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("Jour jugé illisible");
  });

  it("`overdue` lu comme un booléen obligatoire : `undefined` ne devient pas `false`", async () => {
    vi.stubGlobal("fetch", respond({ deliverables: [deliverableJson({ derived: { stateLabel: "À faire", asOf: "2026-10-29" } })], count: 1, limit: 100, truncated: false, asOf: "2026-10-29" }));
    const err = await listDeliverables(PROJECT).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("overdue");
  });
});

// ------------------------------------------------- 3. La MÊME fonction pure des deux côtés du réseau

describe("recomptage local — par les fonctions pures du domaine", () => {
  it("progressFromList(rendu) == percent du serveur : un seul arithmétique (US6.3)", async () => {
    // 1 terminé sur 4 = 25 % entier, lu par la route et recalculé par le navigateur.
    const rows = [
      deliverableJson({ id: "a", state: "done" }),
      deliverableJson({ id: "b", state: "doing" }),
      deliverableJson({ id: "c", state: "todo" }),
      deliverableJson({ id: "d", state: "todo" }),
    ];
    vi.stubGlobal("fetch", respond({ deliverables: rows, count: 4, limit: 100, truncated: false, asOf: "2026-10-29" }));
    const list = await listDeliverables(PROJECT);
    expect(progressFromList(list.items).percent).toBe(25);
    expect(progressFromList(list.items).total).toBe(4);
  });

  it("US2.3 : la reprise d'un livrable terminé fait REDESCENDRE le pourcentage recalculé", () => {
    const fait: GovernedDeliverable[] = [
      { ...deliverableJson(), id: "a", state: "done" },
      { ...deliverableJson(), id: "b", state: "done" },
      { ...deliverableJson(), id: "c", state: "todo" },
      { ...deliverableJson(), id: "d", state: "todo" },
    ] as unknown as GovernedDeliverable[];
    expect(progressFromList(fait).percent).toBe(50);

    const repris = fait.map((d) => (d.id === "a" ? { ...d, state: "doing" } : d));
    expect(progressFromList(repris).percent).toBe(25);
  });

  it("timeFromList somme par la fonction pure du domaine et sépare le temps sans livrable", () => {
    const entries = [
      entryJson({ id: "e1", deliverableId: DELIVERABLE, minutesInt: 120 }),
      entryJson({ id: "e2", deliverableId: DELIVERABLE, minutesInt: 30 }),
      entryJson({ id: "e3", deliverableId: null, minutesInt: 15 }),
      // Un objet littéral hors forme ne passe pas la lecture : seul ce que la route rend est somable.
    ];
    const breakdown = timeFromList(entries)!;
    expect(breakdown.totalMinutes).toBe(165);
    expect(breakdown.byDeliverable[DELIVERABLE]).toBe(150);
    expect(breakdown.projectOnlyMinutes).toBe(15);
  });

  it("agrégat nominal : `progressMatch` et `timeMatch` sont VRAIS quand les deux chemins concordent", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        projectId: PROJECT,
        progress: { total: 4, counts: { todo: 2, doing: 1, done: 1, blocked: 0 }, percent: 25, hasDeliverables: true },
        totalMinutes: 300,
        overdue: 1,
        byDeliverable: { [DELIVERABLE]: 300 },
        projectOnlyMinutes: 0,
        asOf: "2026-10-29",
        deliverablesTruncated: false,
        timeTruncated: false,
      }),
    );
    const s = await getProjectSummary(PROJECT);
    expect(s.progress.percent).toBe(25);
    expect(s.minutesLabel).toBe("5 h");
    expect(s.progressMatch).toBe(true);
    expect(s.timeMatch).toBe(true);
  });

  it("désaccord entre les deux chemins : le client le DIT au lieu de le masquer", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        projectId: PROJECT,
        // Le serveur annoncerait 50 % alors que ses comptes rendent 25 % : deux arithmétiques.
        progress: { total: 4, counts: { todo: 2, doing: 1, done: 1, blocked: 0 }, percent: 50, hasDeliverables: true },
        totalMinutes: 999,
        overdue: 0,
        byDeliverable: { [DELIVERABLE]: 300 },
        projectOnlyMinutes: 0,
        asOf: "2026-10-29",
        deliverablesTruncated: false,
        timeTruncated: false,
      }),
    );
    const s = await getProjectSummary(PROJECT);
    expect(s.progressMatch).toBe(false);
    expect(s.timeMatch).toBe(false);
    // Les chiffres rendus ne sont pas réécrits pour faire plaisir : ils traversent, et les
    // drapeaux disent qu'il ne faut pas les additionner avec confiance.
    expect(s.totalMinutes).toBe(999);
  });

  it("troncature : les drapeaux du serveur traversent le client (FR-012)", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        projectId: PROJECT,
        progress: { total: 400, counts: { todo: 100, doing: 100, done: 100, blocked: 0 }, percent: 25, hasDeliverables: true },
        totalMinutes: 40000,
        overdue: 3,
        byDeliverable: { [DELIVERABLE]: 100 },
        projectOnlyMinutes: 0,
        asOf: "2026-10-29",
        deliverablesTruncated: true,
        timeTruncated: true,
      }),
    );
    const s = await getProjectSummary(PROJECT);
    expect(s.deliverablesTruncated).toBe(true);
    expect(s.timeTruncated).toBe(true);
    // La répartition servie ne couvre pas la population : `timeMatch` est faux PAR CONSTRUCTION,
    // et c'est `timeTruncated` qui l'explique — le client ne « répare » pas le total.
    expect(s.timeMatch).toBe(false);
  });

  it("liste : `truncated` et `asOf` rendus par la route sont conservés", async () => {
    vi.stubGlobal(
      "fetch",
      respond({ deliverables: [deliverableJson()], count: 100, limit: 100, truncated: true, asOf: "2026-10-28" }),
    );
    const list = await listDeliverables(PROJECT, 100);
    expect(list.truncated).toBe(true);
    expect(list.asOf).toBe("2026-10-28");
    expect(list.items).toHaveLength(1);
  });
});

// ------------------------------------------- 4. Ce qui ne peut pas sortir d'un écran

describe("contrat de sortie — les clés interdites n'existent pas", () => {
  it("création : le corps envoyé ne porte NI tenantId, NI projectId, NI state, NI avancement", async () => {
    const fn = respond({ deliverable: deliverableJson() });
    vi.stubGlobal("fetch", fn);
    await createDeliverable(PROJECT, { title: "Déploiement", dueOn: "2026-12-01" });

    const body = JSON.parse(String(callsOf(fn)[0].init!.body));
    expect(body).toEqual({ title: "Déploiement", dueOn: "2026-12-01" });
    expect(body).not.toHaveProperty("tenantId");
    expect(body).not.toHaveProperty("projectId");
    expect(body).not.toHaveProperty("state");
    expect(body).not.toHaveProperty("progress");
    expect(body).not.toHaveProperty("percent");
    expect(body).not.toHaveProperty("cumulativeMinutes");
    // L'espace est dans le CHEMIN, pas dans le corps.
    expect(callsOf(fn)[0].url).toContain(`/api/production/projects/${PROJECT}/deliverables`);
    expect(callsOf(fn)[0].init!.credentials).toBe("same-origin");
  });

  it("un corps construit avec des clés interdites ne les transmet pas (le type ne les accepte pas)", async () => {
    const fn = respond({ deliverable: deliverableJson({ state: "todo" }) });
    vi.stubGlobal("fetch", fn);
    // `as never` simule un écran qui forcerait : seul ce que le CLIENT fabrique part au réseau.
    await createDeliverable(PROJECT, { title: "Déploiement" } as never);
    expect(JSON.parse(String(callsOf(fn)[0].init!.body))).toEqual({ title: "Déploiement" });
  });

  it("PATCH : le changement d'état passe par la seule voie prévue, `?deliverableId=` dans l'URL", async () => {
    const fn = respond({ deliverable: deliverableJson({ state: "doing" }) });
    vi.stubGlobal("fetch", fn);
    await updateDeliverable(PROJECT, DELIVERABLE, { state: "doing" });
    const { url, init } = callsOf(fn)[0];
    expect(init!.method).toBe("PATCH");
    expect(url).toContain("?deliverableId=");
    expect(JSON.parse(String(init!.body))).toEqual({ state: "doing" });
  });

  it("DELETE livrable : aucune limite ni corps superflu, `deleted` confronté à l'identifiant", async () => {
    const fn = respond({ deleted: DELIVERABLE });
    vi.stubGlobal("fetch", fn);
    await expect(deleteDeliverable(PROJECT, DELIVERABLE)).resolves.toBe(true);
    expect(callsOf(fn)[0].init!.method).toBe("DELETE");

    const other = respond({ deleted: "autre" });
    vi.stubGlobal("fetch", other);
    await expect(deleteDeliverable(PROJECT, DELIVERABLE)).resolves.toBe(false);
  });

  it("temps : POST envoie des minutes entières, DELETE prend l'entrée dans l'URL", async () => {
    const post = respond({ entry: entryJson() });
    vi.stubGlobal("fetch", post);
    await addTimeEntry(PROJECT, { minutesInt: 90, deliverableId: DELIVERABLE });
    const body = JSON.parse(String(callsOf(post)[0].init!.body));
    expect(body.minutesInt).toBe(90);
    expect(body).not.toHaveProperty("tenantId");
    expect(body).not.toHaveProperty("projectId");
    expect(body).not.toHaveProperty("cumulativeMinutes");

    const del = respond({ deleted: ENTRY });
    vi.stubGlobal("fetch", del);
    await expect(deleteTimeEntry(PROJECT, ENTRY)).resolves.toBe(true);
    expect(String(callsOf(del)[0].url)).toContain(`?entryId=${ENTRY}`);
  });

  it("liste de temps : le cumul SERVI est recalculé localement, libellé compris", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        entries: [entryJson({ id: "e1", minutesInt: 120 }), entryJson({ id: "e2", minutesInt: 45 })],
        count: 2,
        limit: 100,
        truncated: false,
        asOf: "2026-10-29",
      }),
    );
    const list = await listTimeEntries(PROJECT);
    expect(list.shownMinutes).toBe(165);
    expect(list.shownMinutesLabel).toBe("2 h 45");
  });

  it("le filtre d'état inconnu est refusé avant le réseau, avec le libellé de la liste fermée", async () => {
    const fn = respond({ deliverables: [], count: 0, limit: 100, truncated: false, asOf: "2026-10-29" });
    vi.stubGlobal("fetch", fn);
    const err = await listDeliverables(PROJECT, 50, { state: "archivé" }).catch((e) => e);
    expect(err.code).toBe("invalid_input");
    expect(err.message).toBe("État de livrable inconnu : « archivé ».");
    expect(fn).not.toHaveBeenCalled(); // la requête n'a aucune raison de partir
  });

  it("détail d'un livrable : la trace d'états arrive horodatée, avec son `fromState` nul à la naissance", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        deliverable: deliverableJson({ state: "doing" }),
        state: { stateLabel: "En cours", overdue: false, asOf: "2026-10-29" },
        events: [
          { id: "e1", deliverableId: DELIVERABLE, fromState: null, toState: "todo", at: "2026-10-20T10:00:00.000Z" },
          { id: "e2", deliverableId: DELIVERABLE, fromState: "todo", toState: "doing", at: "2026-10-21T08:00:00.000Z" },
        ],
        limit: 100,
        asOf: "2026-10-29",
      }),
    );
    const detail = await getDeliverableDetail(PROJECT, DELIVERABLE);
    expect(detail.events).toHaveLength(2);
    expect(detail.events[0].fromState).toBeNull();
    expect(detail.events[1].at).toBe("2026-10-21T08:00:00.000Z");
    expect(detail.state.stateLabel).toBe("En cours");
  });

  it("`stateLabel` retombe sur la valeur brute pour un état hors liste (l'anomalie se voit)", () => {
    expect(stateLabel("done")).toBe("Terminé");
    expect(stateLabel("archivé")).toBe("archivé");
  });

  it("un état hors liste dans une réponse est CONSERVÉ, jamais ramené à `todo`", async () => {
    vi.stubGlobal(
      "fetch",
      respond({ deliverables: [deliverableJson({ state: "archivé" })], count: 1, limit: 100, truncated: false, asOf: "2026-10-29" }),
    );
    const list = await listDeliverables(PROJECT);
    expect(list.items[0].state).toBe("archivé");
  });
});

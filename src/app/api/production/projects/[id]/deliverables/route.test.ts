/**
 * Feature 019 — contrat HTTP de la route RÉELLE `/api/production/projects/[id]/deliverables`.
 *
 * Ce que ces tests figent, dans l'ordre où la route l'applique :
 *   - sans session → 401 ; entorse d'origine sur une écriture → 403 **avant** toute résolution ;
 *   - portée `production:read`/`production:write` manquante → 403, dépôt jamais appelé ;
 *   - l'espace du segment d'URL est VÉRIFIÉ dans le tenant avant de lire : un espace d'un autre
 *     tenant répond `404`, jamais une liste vide qui confirmerait son existence (FR-010) ;
 *   - FR-004 : un client qui enverrait `state`, `progress`, `percent` ou `tenantId` ne voit
 *     **aucune** de ces clés atteindre le dépôt ;
 *   - un refus du dépôt (transition interdite, garde qui n'a rien écrit, livrable portant du
 *     temps) est rendu **409 avec le motif du dépôt tel quel**, et jamais comme un succès.
 *
 * `resolveAuth` est mocké (on injecte l'`AuthContext`) mais `requireScope` et
 * `deriveDeliverableState` restent RÉELS — le retard dérivé est une fonction pure du domaine.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  createDeliverable,
  deleteDeliverable,
  getDeliverable,
  listDeliverableEvents,
  listDeliverables,
  updateDeliverable,
  type DeliverableRow,
} from "@/lib/production/repository";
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
// `deriveDeliverableState` reste RÉELLE : c'est la fonction pure qui dérive libellé et retard.
vi.mock("@/lib/production/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    listDeliverables: vi.fn(),
    getDeliverable: vi.fn(),
    listDeliverableEvents: vi.fn(),
    createDeliverable: vi.fn(),
    updateDeliverable: vi.fn(),
    deleteDeliverable: vi.fn(),
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listDeliverables);
const getMock = vi.mocked(getDeliverable);
const eventsMock = vi.mocked(listDeliverableEvents);
const createMock = vi.mocked(createDeliverable);
const updateMock = vi.mocked(updateDeliverable);
const deleteMock = vi.mocked(deleteDeliverable);
const projectMock = vi.mocked(projectInTenant);

const TENANT = "tA";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT = "99999999-9999-4999-8999-999999999999";
const DELIVERABLE = "22222222-2222-4222-8222-222222222222";
const ARTIFACT = "33333333-3333-4333-8333-333333333333";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function deliverable(overrides: Partial<DeliverableRow> = {}): DeliverableRow {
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
    ...overrides,
  };
}

/** Next 16 : `params` arrive en Promise — la route l'attend, le test la résout. */
function ctx(id: string = PROJECT) {
  return { params: Promise.resolve({ id }) };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/production/projects/${PROJECT}/deliverables${search}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  getMock.mockReset();
  eventsMock.mockReset();
  createMock.mockReset();
  updateMock.mockReset();
  deleteMock.mockReset();
  projectMock.mockReset();
  projectMock.mockResolvedValue(true); // espace du tenant, sauf test contraire
});

// --------------------------------------------------------------------------- GET

describe("GET /api/production/projects/[id]/deliverables", () => {
  it("sans session → 401, dépôt jamais appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("production:write seul ne donne pas le droit de lire → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de la session, pagination DITE, état dérivé sur chaque ligne", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    listMock.mockResolvedValue([deliverable({ dueOn: "2000-01-01", state: "doing" })]);

    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.count).toBe(1);
    expect(json.data.limit).toBe(50);
    expect(json.data.truncated).toBe(false);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][1]).toBe(PROJECT);

    // FR-007/FR-012 : le retard n'est pas une colonne, il se dérive sur le jour jugé et se date.
    const derived = json.data.deliverables[0].derived;
    expect(derived.overdue).toBe(true);
    expect(derived.stateLabel).toBe("En cours");
    expect(typeof derived.asOf).toBe("string");
  });

  it("un espace hors du tenant répond 404 AVANT toute lecture (ni liste vide, ni 500)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    projectMock.mockResolvedValue(false);

    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(404);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("un identifiant d'espace non UUID est refusé à la porte (400)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET"), ctx("pas-un-uuid"));
    expect(res.status).toBe(400);
    expect(projectMock).not.toHaveBeenCalled();
  });

  it("un état inconnu dans le filtre → 400, jamais une liste vide", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET", "?state=archivé"), ctx());
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("le filtre d'état licite est transmis au dépôt, le `tenantId` client ignoré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET", "?state=doing&tenantId=t-etranger"), ctx());
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][3]).toEqual({ state: "doing" });
  });

  it("limite hors borne → 400 (la borne est celle de PaginationSchema)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET", "?limit=5000"), ctx());
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("détail `?deliverableId=` : le livrable est lu AVEC son historique d'états horodaté", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    getMock.mockResolvedValue(deliverable({ state: "doing" }));
    eventsMock.mockResolvedValue([
      { id: "e1", deliverableId: DELIVERABLE, fromState: "todo", toState: "doing", at: "2026-10-21T08:00:00.000Z" },
    ]);

    const res = await GET(req("GET", `?deliverableId=${DELIVERABLE}`), ctx());
    expect(res.status).toBe(200);
    const json = await res.json();
    // US1.3 : la trace existe, elle est horodatée, et elle vient du dépôt — pas d'un champ figé.
    expect(json.data.events).toHaveLength(1);
    expect(json.data.events[0].at).toBe("2026-10-21T08:00:00.000Z");
  });

  it("un livrable d'un AUTRE espace du même tenant est introuvable par ce chemin (404)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    getMock.mockResolvedValue(deliverable({ projectId: OTHER_PROJECT }));

    const res = await GET(req("GET", `?deliverableId=${DELIVERABLE}`), ctx());
    expect(res.status).toBe(404);
    expect(eventsMock).not.toHaveBeenCalled();
  });
});

// --------------------------------------------------------------------------- POST

describe("POST /api/production/projects/[id]/deliverables", () => {
  const VALID = { title: "Maquette du portail", dueOn: "2026-11-15" };

  it("origine cross-site → 403 AVANT toute résolution de session (US5.3)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(req("POST", "", VALID, { "sec-fetch-site": "cross-site" }), ctx());
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("sans portée d'écriture → 403, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await POST(req("POST", "", VALID), ctx());
    expect(res.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("FR-004/FR-001 : état, tenant, projet et avancement n'atteignent PAS le dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    createMock.mockResolvedValue({ ok: true, deliverable: deliverable() });

    const res = await POST(
      req("POST", "", {
        ...VALID,
        state: "done", // naître `done` n'est pas proposé : le cycle se parcourt
        tenantId: "t-etranger",
        projectId: OTHER_PROJECT, // le segment d'URL fait autorité
        progress: 100,
        percent: 100,
        cumulativeMinutes: 5_000,
      }),
      ctx(),
    );
    expect(res.status).toBe(200);

    const [tenant, project, draft, author] = createMock.mock.calls[0];
    expect(tenant).toBe(TENANT); // vient de la session, jamais du corps
    expect(project).toBe(PROJECT); // vient du segment d'URL, jamais du corps
    expect(author).toBe("pA");
    expect(draft.state).toBe("todo");
    expect(draft).not.toHaveProperty("tenantId");
    expect(draft).not.toHaveProperty("projectId");
    expect(draft).not.toHaveProperty("progress");
    expect(draft).not.toHaveProperty("percent");
    expect(draft).not.toHaveProperty("cumulativeMinutes");
  });

  it("corps non JSON → 400 ; titre absent → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));

    const badJson = await POST(
      new NextRequest(`http://localhost/api/production/projects/${PROJECT}/deliverables`, {
        method: "POST",
        headers: { host: "localhost", "content-type": "application/json" },
        body: "{oops",
      }),
      ctx(),
    );
    expect(badJson.status).toBe(400);

    const noTitle = await POST(req("POST", "", { dueOn: "2026-11-15" }), ctx());
    expect(noTitle.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("échéance inventée → 400, la base n'est pas interrogée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(req("POST", "", { title: "a", dueOn: "2026-02-30" }), ctx());
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("le dépôt qui répond « introuvable » est rendu 404, pas 200", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    createMock.mockResolvedValue({ ok: false, error: KernelError.notFound("Espace introuvable.") });

    const res = await POST(req("POST", "", VALID), ctx());
    expect(res.status).toBe(404);
  });
});

// --------------------------------------------------------------------------- PATCH

describe("PATCH /api/production/projects/[id]/deliverables", () => {
  it("`deliverableId` manquant → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await PATCH(req("PATCH", "", { state: "doing" }), ctx());
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("demande vide (aucun champ à modifier) → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await PATCH(req("PATCH", `?deliverableId=${DELIVERABLE}`, {}), ctx());
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("transition interdite → 409 avec le MOTIF DU DÉPÔT TEL QUEL (US6.2)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const reason =
      "Transition interdite : « À faire » → « Terminé ». Les états joignables sont : En cours, Bloqué.";
    updateMock.mockResolvedValue({ ok: false, reason: "illegal_transition", message: reason });

    const res = await PATCH(req("PATCH", `?deliverableId=${DELIVERABLE}`, { state: "done" }), ctx());
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toBe(reason); // pas reformulé, pas masqué
    expect(updateMock.mock.calls[0][1]).toBe(PROJECT); // le projet du segment d'URL est transmis
  });

  it("garde d'état qui n'a rien écrit → 409, jamais un succès silencieux", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    updateMock.mockResolvedValue({
      ok: false,
      reason: "illegal_transition",
      message: "Aucune écriture appliquée : le livrable a changé d'état pendant la modification (état actuel : « Bloqué »).",
    });

    const res = await PATCH(req("PATCH", `?deliverableId=${DELIVERABLE}`, { state: "doing" }), ctx());
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toContain("Bloqué");
  });

  it("livrable d'un autre espace → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    updateMock.mockResolvedValue({ ok: false, reason: "not_found" });

    const res = await PATCH(req("PATCH", `?deliverableId=${DELIVERABLE}`, { title: "Renommé" }), ctx());
    expect(res.status).toBe(404);
  });

  it("nominal : le dépôt a écrit, la route rend le livrable relu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    updateMock.mockResolvedValue({ ok: true, deliverable: deliverable({ state: "doing" }) });

    const res = await PATCH(req("PATCH", `?deliverableId=${DELIVERABLE}`, { state: "doing" }), ctx());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.deliverable.state).toBe("doing");
  });
});

// --------------------------------------------------------------------------- DELETE

describe("DELETE /api/production/projects/[id]/deliverables", () => {
  it("un livrable portant du temps est refusé 409 AVEC SES CHIFFRES", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "has_time", minutes: 140, entryCount: 3 });

    const res = await DELETE(req("DELETE", `?deliverableId=${DELIVERABLE}`), ctx());
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.message).toContain("140 minutes");
    expect(json.error.message).toContain("3 entrées");
  });

  it("nominal : suppression rendue, et `ARTIFACT` non requis", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    deleteMock.mockResolvedValue({ deleted: true });

    const res = await DELETE(req("DELETE", `?deliverableId=${DELIVERABLE}`), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).data.deleted).toBe(DELIVERABLE);
    expect(deleteMock.mock.calls[0][1]).toBe(PROJECT);
  });

  it("livrable inexistant → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "not_found" });

    const res = await DELETE(req("DELETE", `?deliverableId=${ARTIFACT}`), ctx());
    expect(res.status).toBe(404);
  });
});

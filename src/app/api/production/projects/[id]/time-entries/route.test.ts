/**
 * Feature 019 — contrat HTTP de la route RÉELLE `/api/production/projects/[id]/time-entries`.
 *
 * 401 → 403 (origin) → 403 (scope) → 400 (body) → 404 → 200, dans l'ordre d'application.
 * `resolveAuth` est mocké ; `requireScope`, `breakDownTime` et `minutesLabel` restent RÉELS.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  addTimeEntry,
  deleteTimeEntry,
  listTimeEntries,
  type TimeEntryRow,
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
vi.mock("@/lib/production/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    listTimeEntries: vi.fn(),
    addTimeEntry: vi.fn(),
    deleteTimeEntry: vi.fn(),
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listTimeEntries);
const addMock = vi.mocked(addTimeEntry);
const delMock = vi.mocked(deleteTimeEntry);
const projectMock = vi.mocked(projectInTenant);

const TENANT = "tA";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const ENTRY_ID = "44444444-4444-4444-8444-444444444444";
const DELIVERABLE = "22222222-2222-4222-8222-222222222222";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function entry(overrides: Partial<TimeEntryRow> = {}): TimeEntryRow {
  return {
    id: ENTRY_ID,
    projectId: PROJECT,
    deliverableId: DELIVERABLE,
    minutesInt: 90,
    loggedOn: "2026-10-20",
    note: "Intégration portails",
    createdAt: "2026-10-20T12:00:00.000Z",
    ...overrides,
  };
}

function ctx(id: string = PROJECT) {
  return { params: Promise.resolve({ id }) };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/production/projects/${PROJECT}/time-entries${search}`, {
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
  addMock.mockReset();
  delMock.mockReset();
  projectMock.mockReset();
  projectMock.mockResolvedValue(true);
});

// --------------------------------------------------------------------------- GET

describe("GET /api/production/projects/[id]/time-entries", () => {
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

  it("nominal : tenant de la session, pagination dite, minutesLabel présent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    listMock.mockResolvedValue([entry()]);

    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.count).toBe(1);
    expect(json.data.limit).toBe(50);
    expect(json.data.truncated).toBe(false);
    expect(json.data.shownMinutes).toBe(90);
    expect(typeof json.data.shownMinutesLabel).toBe("string");
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][1]).toBe(PROJECT);
  });

  it("espace hors du tenant → 404 AVANT toute lecture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    projectMock.mockResolvedValue(false);
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(404);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("UUID invalide dans le segment → 400, base jamais interrogée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET"), ctx("pas-un-uuid"));
    expect(res.status).toBe(400);
    expect(projectMock).not.toHaveBeenCalled();
  });

  it("?deliverableId= invalide → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET", "?deliverableId=pas-un-uuid"), ctx());
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("?limit=5000 → 400 hors borne PaginationSchema", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await GET(req("GET", "?limit=5000"), ctx());
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("entrées vides : count=0, shownMinutes=0, jamais NaN", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET"), ctx());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.count).toBe(0);
    expect(json.data.shownMinutes).toBe(0);
    expect(json.data.shownMinutesLabel).toBe("0 min");
  });

  it("tenantId client ignoré : le tenant vient de la session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    listMock.mockResolvedValue([]);
    const res = await GET(req("GET", "?tenantId=t-etranger"), ctx());
    expect(res.status).toBe(200);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
  });
});

// --------------------------------------------------------------------------- POST

describe("POST /api/production/projects/[id]/time-entries", () => {
  const VALID = { minutesInt: 120, loggedOn: "2026-10-20" };

  it("origine cross-site → 403 AVANT toute résolution de session", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(req("POST", "", VALID, { "sec-fetch-site": "cross-site" }), ctx());
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(addMock).not.toHaveBeenCalled();
  });

  it("sans portée d'écriture → 403, dépôt jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await POST(req("POST", "", VALID), ctx());
    expect(res.status).toBe(403);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant/auteur de la session, projet du segment d'URL", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    addMock.mockResolvedValue({ ok: true, entry: entry() });

    const res = await POST(req("POST", "", VALID), ctx());
    expect(res.status).toBe(200);
    const [tenant, project, input, author] = addMock.mock.calls[0];
    expect(tenant).toBe(TENANT);
    expect(project).toBe(PROJECT);
    expect(input.minutesInt).toBe(120);
    expect(author).toBe("pA");
  });

  it("durée flottante (1.5) → 400 refusé par TimeEntryCreateInputSchema", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(req("POST", "", { minutesInt: 1.5, loggedOn: "2026-10-20" }), ctx());
    expect(res.status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("minutes = 0 → 400 hors borne [1..1440]", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(req("POST", "", { minutesInt: 0, loggedOn: "2026-10-20" }), ctx());
    expect(res.status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("minutes = 1441 → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(req("POST", "", { minutesInt: 1441, loggedOn: "2026-10-20" }), ctx());
    expect(res.status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("corps non JSON → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await POST(
      new NextRequest(`http://localhost/api/production/projects/${PROJECT}/time-entries`, {
        method: "POST",
        headers: { host: "localhost", "content-type": "application/json" },
        body: "{oops",
      }),
      ctx(),
    );
    expect(res.status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("dépôt « introuvable » → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    addMock.mockResolvedValue({ ok: false, reason: "not_found" });
    const res = await POST(req("POST", "", VALID), ctx());
    expect(res.status).toBe(404);
  });

  it("dépôt durée non entière → 400 avec le motif du dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    addMock.mockResolvedValue({ ok: false, reason: "invalid_minutes", message: "Minutes hors borne." });
    const res = await POST(req("POST", "", VALID), ctx());
    expect(res.status).toBe(400);
  });
});

// --------------------------------------------------------------------------- DELETE

describe("DELETE /api/production/projects/[id]/time-entries", () => {
  it("origine cross-site → 403 AVANT toute résolution", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await DELETE(req("DELETE", `?entryId=${ENTRY_ID}`, undefined, { "sec-fetch-site": "cross-site" }), ctx());
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(delMock).not.toHaveBeenCalled();
  });

  it("entryId manquant → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await DELETE(req("DELETE", ""), ctx());
    expect(res.status).toBe(400);
    expect(delMock).not.toHaveBeenCalled();
  });

  it("entryId non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    const res = await DELETE(req("DELETE", "?entryId=pas-un-uuid"), ctx());
    expect(res.status).toBe(400);
    expect(delMock).not.toHaveBeenCalled();
  });

  it("nominal : dépôt appelé avec projectId (garde d'espace), 200", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    delMock.mockResolvedValue(true);
    const res = await DELETE(req("DELETE", `?entryId=${ENTRY_ID}`), ctx());
    expect(res.status).toBe(200);
    const [tenant, project, id] = delMock.mock.calls[0];
    expect(tenant).toBe(TENANT);
    expect(project).toBe(PROJECT);
    expect(id).toBe(ENTRY_ID);
  });

  it("dépôt qui ne supprime rien → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionWrite]));
    delMock.mockResolvedValue(false);
    const res = await DELETE(req("DELETE", `?entryId=${ENTRY_ID}`), ctx());
    expect(res.status).toBe(404);
  });

  it("sans portée d'écriture → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.productionRead]));
    const res = await DELETE(req("DELETE", `?entryId=${ENTRY_ID}`), ctx());
    expect(res.status).toBe(403);
    expect(delMock).not.toHaveBeenCalled();
  });
});

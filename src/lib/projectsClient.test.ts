/**
 * Feature 014 — décodage de l'enveloppe côté navigateur (`src/lib/projectsClient.ts`).
 *
 * Deux propriétés sont figées ici, parce qu'elles évitent un bug silencieux :
 *   - une ligne de projet illisible fait échouer l'ENSEMBLE (jamais une liste tronquée,
 *     qui ferait croire à un espace vide et créerait un doublon de projet par défaut) ;
 *   - un refus du runtime LÈVE avec son code machine : le client ne transforme jamais
 *     un 401/403 en « pas de projet ».
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  ProjectClientError,
  deleteWorkspaceProject,
  ensureWorkspaceProject,
  listWorkspaceProjects,
  parseProjectList,
  parseProjectWrite,
} from "./projectsClient";

const RAW = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "workspace-kelyos",
  name: "Workspace KelyOS",
  description: null,
  status: "active",
  createdAt: "2026-10-28T10:00:00.000Z",
  updatedAt: "2026-10-28T10:00:00.000Z",
};

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "corr" });

function stubFetch(init: { status?: number; body?: unknown; throws?: boolean; rawText?: string }) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (init.throws) throw new TypeError("fetch failed");
    const body = init.rawText ?? JSON.stringify(init.body ?? null);
    return new Response(body, { status: init.status ?? 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseProjectList", () => {
  it("projette les projets de l'enveloppe", () => {
    const projects = parseProjectList(envelope({ count: 1, projects: [RAW] }));
    expect(projects).toHaveLength(1);
    expect(projects[0]).toEqual(RAW);
  });

  it("enveloppe absente, `ok:false` ou liste manquante → refus (jamais une liste vide inventée)", () => {
    expect(() => parseProjectList(null)).toThrow(ProjectClientError);
    expect(() => parseProjectList({ ok: false })).toThrow(ProjectClientError);
    expect(() => parseProjectList(envelope({ count: 0 }))).toThrow(ProjectClientError);
    expect(() => parseProjectList(envelope({ projects: "oops" }))).toThrow(ProjectClientError);
  });

  it("UNE ligne illisible fait échouer l'ensemble (aucune troncature silencieuse)", () => {
    expect(() => parseProjectList(envelope({ projects: [RAW, { slug: "sans-id" }] }))).toThrow(ProjectClientError);
  });

  it("champs facultatifs absents → valeurs neutres, jamais `undefined`", () => {
    const [p] = parseProjectList(envelope({ projects: [{ id: "p1" }] }));
    expect(p).toMatchObject({ id: "p1", slug: "", name: "", description: null, status: "active" });
  });
});

describe("parseProjectWrite", () => {
  it("lit `{ project, created }`", () => {
    expect(parseProjectWrite(envelope({ project: RAW, created: true }))).toEqual({ project: RAW, created: true });
  });

  it("`created` absent → false (on ne prétend pas avoir créé)", () => {
    expect(parseProjectWrite(envelope({ project: RAW })).created).toBe(false);
  });

  it("projet manquant → refus", () => {
    expect(() => parseProjectWrite(envelope({ created: true }))).toThrow(ProjectClientError);
  });
});

describe("wrappers réseau", () => {
  it("GET : interroge la route gouvernée et renvoie les projets", async () => {
    const fetchMock = stubFetch({ body: envelope({ count: 1, projects: [RAW] }) });
    const projects = await listWorkspaceProjects();
    expect(projects[0].id).toBe(RAW.id);
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/projects?limit=50");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.credentials).toBe("same-origin");
    // Aucun bearer ne doit jamais être posé par le client.
    expect(JSON.stringify(init.headers ?? {})).not.toMatch(/authorization|bearer/i);
  });

  it("POST : n'envoie QUE le nom et la description (ni slug, ni tenant)", async () => {
    const fetchMock = stubFetch({ body: envelope({ project: RAW, created: false }) });
    await ensureWorkspaceProject({ name: "Workspace KelyOS" });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({ name: "Workspace KelyOS" });
  });

  it("401 → ProjectClientError `unauthorized` (jamais un faux « aucun projet »)", async () => {
    stubFetch({ status: 401, body: { ok: false, error: { code: "unauthorized", message: "Session requise." } } });
    await expect(listWorkspaceProjects()).rejects.toMatchObject({ code: "unauthorized", status: 401 });
  });

  it("403 → `forbidden` avec le message serveur tel quel", async () => {
    stubFetch({ status: 403, body: { ok: false, error: { code: "forbidden", message: "Portée requise." } } });
    await expect(ensureWorkspaceProject({ name: "X" })).rejects.toMatchObject({
      code: "forbidden",
      message: "Portée requise.",
    });
  });

  it("réseau coupé → `network`", async () => {
    stubFetch({ throws: true });
    await expect(listWorkspaceProjects()).rejects.toMatchObject({ code: "network" });
  });

  it("corps non-JSON (page d'erreur) → `invalid_response`, même en 200", async () => {
    stubFetch({ status: 200, rawText: "<html>proxy</html>" });
    await expect(listWorkspaceProjects()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("DELETE : vrai seulement si l'identifiant rendu est celui demandé", async () => {
    stubFetch({ body: envelope({ deleted: RAW.id }) });
    await expect(deleteWorkspaceProject(RAW.id)).resolves.toBe(true);

    stubFetch({ body: envelope({ deleted: "autre" }) });
    await expect(deleteWorkspaceProject(RAW.id)).resolves.toBe(false);
  });
});

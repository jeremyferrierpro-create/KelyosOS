/**
 * Feature 015 — client gouverné des missions/artefacts (module navigateur).
 *
 * Ce que ces tests figent :
 *   - la requête est SAME-ORIGIN avec le cookie de session, sans en-tête d'autorisation ;
 *   - un refus LÈVE un code typé (jamais un `null` qui ressemblerait à « base vide ») ;
 *   - une réponse non-JSON ou une ligne malformée fait échouer tout le lot ;
 *   - le corps envoyé est exactement le payload attendu (pas de tenantId, pas de slug).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  PersistenceClientError,
  createRemoteMission,
  deleteRemoteArtifact,
  fromRemoteArtifact,
  fromRemoteMission,
  listRemoteArtifacts,
  listRemoteMissions,
  saveRemoteArtifact,
} from "./persistenceClient";

const MISSION = {
  id: "m1",
  projectId: "p1",
  title: "Audit des flux",
  goal: "Cartographier",
  plan: { subtasks: [{ id: "s1", agentId: "atlas", description: "Étape 1", status: "done", output: "ok" }] },
  status: "completed",
  currentAgent: null,
  startedAt: null,
  completedAt: null,
  createdAt: "2026-10-29T08:00:00.000Z",
};

const ARTIFACT = {
  id: "a1",
  projectId: "p1",
  missionId: "m1",
  title: "Rapport",
  type: "doc",
  filePath: "rapport.md",
  content: "# Rapport",
  version: 1,
  metadata: { authorAgent: "atlas" },
  createdAt: "2026-10-29T08:30:00.000Z",
};

type FetchArgs = [string, RequestInit | undefined];

function stubFetch(payload: unknown, init: ResponseInit = { status: 200 }) {
  const mock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(payload), init));
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lecture", () => {
  it("GET missions : URL, same-origin, aucun en-tête d'autorisation", async () => {
    const mock = stubFetch({ ok: true, data: { count: 1, missions: [MISSION] } });
    const missions = await listRemoteMissions();
    expect(missions).toHaveLength(1);
    expect(missions[0].id).toBe("m1");

    const [url, init] = mock.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/missions?limit=50");
    expect(init?.method).toBe("GET");
    expect(init?.credentials).toBe("same-origin");
    const headers = JSON.stringify(init?.headers ?? {});
    expect(headers).not.toMatch(/authorization|bearer/i);
  });

  it("GET missions avec filtre d'espace : projet transmis en query", async () => {
    const mock = stubFetch({ ok: true, data: { count: 0, missions: [] } });
    await listRemoteMissions(10, "p1");
    expect((mock.mock.calls[0] as FetchArgs)[0]).toBe("/api/missions?limit=10&projectId=p1");
  });

  it("GET artefacts : mission prioritaire sur espace", async () => {
    const mock = stubFetch({ ok: true, data: { count: 1, artifacts: [ARTIFACT] } });
    const artifacts = await listRemoteArtifacts({ missionId: "m1", projectId: "p1" });
    expect(artifacts[0].content).toBe("# Rapport");
    expect((mock.mock.calls[0] as FetchArgs)[0]).toBe("/api/artifacts?limit=100&missionId=m1");
  });

  it("401 → code unauthorized, message du serveur conservé", async () => {
    stubFetch(
      { ok: false, error: { code: "unauthorized", message: "Jeton d'accès requis." }, correlationId: "c1" },
      { status: 401 },
    );
    await expect(listRemoteMissions()).rejects.toMatchObject({
      name: "PersistenceClientError",
      code: "unauthorized",
      status: 401,
      correlationId: "c1",
      message: "Jeton d'accès requis.",
    });
  });

  it("403 sans corps structuré → code forbidden déduit du statut", async () => {
    stubFetch({ ok: false }, { status: 403 });
    const err = await listRemoteArtifacts().catch((e) => e);
    expect(err).toBeInstanceOf(PersistenceClientError);
    expect(err.code).toBe("forbidden");
  });

  it("réponse non-JSON → invalid_response (jamais « aucune mission »)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>502</html>", { status: 200 })),
    );
    await expect(listRemoteMissions()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("réseau coupé → code network", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await expect(listRemoteMissions()).rejects.toMatchObject({ code: "network", status: 0 });
  });

  it("une ligne malformée fait échouer TOUT le lot", async () => {
    stubFetch({
      ok: true,
      data: { count: 2, missions: [MISSION, { ...MISSION, id: "m2", title: 42 }] },
    });
    await expect(listRemoteMissions()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("enveloppe sans `missions` → invalid_response", async () => {
    stubFetch({ ok: true, data: { count: 0 } });
    await expect(listRemoteMissions()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("écriture", () => {
  it("POST mission : corps exact, réponse dépliée", async () => {
    const mock = stubFetch({ ok: true, data: { mission: MISSION } });
    const mission = await createRemoteMission({
      projectId: "p1",
      title: "Audit des flux",
      goal: "Cartographier",
      status: "completed",
    });
    expect(mission.id).toBe("m1");
    const [url, init] = mock.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/missions");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      projectId: "p1",
      title: "Audit des flux",
      goal: "Cartographier",
      status: "completed",
    });
  });

  it("POST artefact : contenu transmis intégralement (pas de troncature)", async () => {
    const mock = stubFetch({ ok: true, data: { artifact: ARTIFACT } });
    const long = "# T\n\n" + "ligne\n".repeat(500);
    const saved = await saveRemoteArtifact({
      missionId: "m1",
      title: "Rapport",
      type: "doc",
      content: long,
    });
    expect(saved.id).toBe("a1");
    expect(JSON.parse(String((mock.mock.calls[0] as FetchArgs)[1]?.body)).content).toBe(long);
  });

  it("DELETE artefact : vrai seulement si l'identifiant rendu correspond", async () => {
    stubFetch({ ok: true, data: { deleted: "a1", s3Purged: false } });
    await expect(deleteRemoteArtifact("a1")).resolves.toBe(true);

    stubFetch({ ok: true, data: { deleted: "autre" } });
    await expect(deleteRemoteArtifact("a1")).resolves.toBe(false);
  });
});

describe("mapping vers les modèles client", () => {
  it("mission : statut serveur traduit, sous-tâches conservées", () => {
    const m = fromRemoteMission(MISSION);
    expect(m.status).toBe("done");
    expect(m.remoteId).toBe("m1");
    expect(m.subtasks[0]).toMatchObject({ agentId: "atlas", status: "done", output: "ok" });
    expect(m.createdAt).toBe(Date.parse(MISSION.createdAt));
  });

  it("artefact : kind déduit du type, auteur repris de metadata", () => {
    const f = fromRemoteArtifact(ARTIFACT);
    expect(f.kind).toBe("md");
    expect(f.createdBy).toBe("atlas");
    expect(f.missionId).toBe("m1");
    expect(f.projectId).toBe("p1");
  });

  it("artefact de type code → kind code ; auteur inconnu → atlas", () => {
    const f = fromRemoteArtifact({ ...ARTIFACT, type: "code", metadata: { authorAgent: "inconnu" } });
    expect(f.kind).toBe("code");
    expect(f.createdBy).toBe("atlas");
  });
});

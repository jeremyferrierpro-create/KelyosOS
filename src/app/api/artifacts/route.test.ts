/**
 * Feature 015 — contrat HTTP de la route RÉELLE `/api/artifacts`.
 *
 * Un artefact est la production d'une mission : il est régi par `mission:read` /
 * `mission:write`, comme la mission qui le porte.
 *
 * Ce que ces tests figent : session obligatoire, garde d'origine avant résolution,
 * portée, tenant de session (jamais du corps), vérification des liens `missionId` /
 * `projectId` DANS le tenant, identité client non écrasable, 404 indistinct.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  artifactInTenant,
  deleteArtifact,
  listArtifacts,
  missionInTenant,
  saveArtifact,
} from "@/lib/persistence/artifact-repository";
import { projectInTenant } from "@/lib/persistence/mission-repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/storage/s3", () => ({
  isS3Configured: () => false,
  putObject: vi.fn(),
  deleteObject: vi.fn(),
}));
vi.mock("@/lib/persistence/artifact-repository", () => ({
  listArtifacts: vi.fn(),
  saveArtifact: vi.fn(),
  deleteArtifact: vi.fn(),
  missionInTenant: vi.fn(),
  artifactInTenant: vi.fn(),
}));
vi.mock("@/lib/persistence/mission-repository", () => ({ projectInTenant: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listArtifacts);
const saveMock = vi.mocked(saveArtifact);
const deleteMock = vi.mocked(deleteArtifact);
const missionMock = vi.mocked(missionInTenant);
const artifactMock = vi.mocked(artifactInTenant);
const projectMock = vi.mocked(projectInTenant);

const TENANT = "tA";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const MISSION_ID = "55555555-5555-4555-8555-555555555555";
const ARTIFACT_ID = "66666666-6666-4666-8666-666666666666";
const ARTIFACT = {
  id: ARTIFACT_ID,
  projectId: PROJECT_ID,
  missionId: MISSION_ID,
  title: "Rapport",
  type: "doc",
  filePath: "rapport.md",
  content: "# Rapport\n\nContenu complet.",
  version: 1,
  metadata: null,
  createdAt: "2026-10-29T08:30:00.000Z",
};

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: {
      id: "s1",
      principalId: "pA",
      tenantId: TENANT,
      tokenHash: "h",
      createdAt: now,
      expiresAt: null,
      revokedAt: null,
    },
  };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/artifacts${search}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const PAYLOAD = {
  title: "Rapport",
  type: "doc" as const,
  content: "# Rapport\n\nContenu complet.",
  filePath: "rapport.md",
};

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  saveMock.mockReset();
  deleteMock.mockReset();
  missionMock.mockReset();
  artifactMock.mockReset();
  projectMock.mockReset();
});

describe("GET /api/artifacts", () => {
  it("sans session → 401", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("sans portée mission:read → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de la session et bornes par défaut", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    listMock.mockResolvedValue([ARTIFACT]);
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.count).toBe(1);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
    expect(listMock.mock.calls[0][1]).toEqual({
      limit: 50,
      missionId: undefined,
      kernelProjectId: undefined,
    });
  });

  it("identifiants de filtre non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    expect((await GET(req("GET", "?missionId=x"))).status).toBe(400);
    expect((await GET(req("GET", "?projectId=y"))).status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/artifacts", () => {
  it("sans portée mission:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(req("POST", "", PAYLOAD));
    expect(res.status).toBe(403);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("entorse d'origine → 403 AVANT toute résolution d'identité", async () => {
    await POST(req("POST", "", PAYLOAD, { "sec-fetch-site": "cross-site" }));
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant de session, lien nul, metadata transmise telle quelle", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue(ARTIFACT);
    const res = await POST(req("POST", "", { ...PAYLOAD, tenantId: "t-etranger" }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.artifact.id).toBe(ARTIFACT_ID);
    expect(saveMock.mock.calls[0][0]).toBe(TENANT);
    expect(saveMock.mock.calls[0][2]).toBeNull();
    expect(saveMock.mock.calls[0][3]).toBeNull();
    const input = saveMock.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(input.tenantId).toBeUndefined();
  });

  it("mission d'un autre tenant → 404, rien enregistré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    missionMock.mockResolvedValue(false);
    const res = await POST(req("POST", "", { ...PAYLOAD, missionId: MISSION_ID }));
    expect(res.status).toBe(404);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("espace d'un autre tenant → 404, rien enregistré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    projectMock.mockResolvedValue(false);
    const res = await POST(req("POST", "", { ...PAYLOAD, projectId: PROJECT_ID }));
    expect(res.status).toBe(404);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("identité déjà prise dans le tenant → 409", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    artifactMock.mockResolvedValue(true);
    const res = await POST(req("POST", "", { ...PAYLOAD, id: ARTIFACT_ID }));
    expect(res.status).toBe(409);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("contenu vide → 400 (bug P0 des artefacts tronqués)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    const res = await POST(req("POST", "", { ...PAYLOAD, content: "" }));
    expect(res.status).toBe(400);
    expect(saveMock).not.toHaveBeenCalled();
  });
});

/**
 * Feature 030 (C-109 / P073) **T017** — additifs pour l'atelier : les deux nouveaux types d'artefact
 * (`diagram`, `schema_model`) traversent la **même** voie, avec les **mêmes** gardes. Rien n'est dédié,
 * rien n'est affaibli — c'est ce que « additif » veut dire (`specs/030`, FR-008/FR-009).
 *
 * Ce que la voie **ne fait pas**, écrit parce que la case du plan dit « version incrémentée » : `saveArtifact`
 * insère, il n'upsert pas (`src/lib/persistence/artifact-repository.ts:103`), et une identité déjà prise
 * répond **409** (`route.ts:119`). L'incrément est donc un **choix de l'appelant** porté par le corps, que la
 * route transmet sans le recalculer ; le test ci-dessous fige ce comportement mesuré au lieu d'en inventer un.
 */
describe("POST /api/artifacts — atelier (030 T017)", () => {
  const SOURCE_DIAGRAMME = 'flowchart TD\n  devis([devis]) -->|"signé"| chantier\n  note -- "cahier des charges, accents ✓" --> annexes';

  it("sauvetage d'un `diagram` : 200, et le contenu arrive intact au dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue({ ...ARTIFACT, type: "diagram", content: SOURCE_DIAGRAMME });
    const res = await POST(req("POST", "", { title: "Flux devis", type: "diagram", content: SOURCE_DIAGRAMME }));
    expect(res.status).toBe(200);
    const input = saveMock.mock.calls[0]![1] as unknown as { type: string; content: string };
    expect(input.type).toBe("diagram");
    expect(input.content).toBe(SOURCE_DIAGRAMME);
    expect((await res.json()).data.artifact.type).toBe("diagram");
  });

  it("sauvetage d'un `schema_model` : le contenu est libre, la voie ne juge pas la grammaire", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue({ ...ARTIFACT, type: "schema_model" });
    const json = { nom: "devis", entites: [], relations: [] };
    const res = await POST(req("POST", "", { title: "Modèle devis", type: "schema_model", content: JSON.stringify(json) }));
    expect(res.status).toBe(200);
    expect((saveMock.mock.calls[0]![1] as unknown as { content: string }).content).toBe(JSON.stringify(json));
  });

  it("le tenant reste celui de la session, y compris pour un diagramme qui s'en prétend un autre", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue(ARTIFACT);
    await POST(req("POST", "", { title: "Flux", type: "diagram", content: "flowchart TD\n  a --> b", tenantId: "t-etranger" }));
    expect(saveMock.mock.calls[0]![0]).toBe(TENANT);
    expect((saveMock.mock.calls[0]![1] as unknown as Record<string, unknown>).tenantId).toBeUndefined();
  });

  it("contenu vide refusé pour un diagramme : le bug P0 des artefacts tronqués ne revient pas par la nouvelle valeur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    const res = await POST(req("POST", "", { title: "Flux", type: "diagram", content: "" }));
    expect(res.status).toBe(400);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("la version est transmise telle quelle : absente elle vaut 1, et un 2 rendu par le dépôt ressort tel quel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue({ ...ARTIFACT, version: 2, type: "diagram" });
    const res = await POST(req("POST", "", { title: "Flux", type: "diagram", content: "flowchart TD\n  a --> b" }));
    expect((saveMock.mock.calls[0]![1] as unknown as { version: number }).version).toBe(1);
    const json = await res.json();
    expect(json.data.artifact.version).toBe(2);
  });

  it("une identité déjà prise dans le tenant répond 409, diagramme ou non", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    artifactMock.mockResolvedValue(true);
    const res = await POST(req("POST", "", { id: ARTIFACT_ID, title: "Flux", type: "diagram", content: "flowchart TD\n  a --> b" }));
    expect(res.status).toBe(409);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("sans portée mission:write, un diagramme n'est pas enregistré davantage qu'un document", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(req("POST", "", { title: "Flux", type: "diagram", content: "flowchart TD\n  a --> b" }));
    expect(res.status).toBe(403);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("GET borné au tenant rend les artefacts d'atelier avec ceux du reste", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    listMock.mockResolvedValue([{ ...ARTIFACT, type: "diagram" }, { ...ARTIFACT, id: "77777777-7777-4777-8777-777777777777", type: "schema_model" }]);
    const res = await GET(req("GET"));
    const json = await res.json();
    expect(json.data.count).toBe(2);
    expect(json.data.artifacts.map((a: { type: string }) => a.type)).toEqual(["diagram", "schema_model"]);
    expect(listMock.mock.calls[0]![0]).toBe(TENANT);
  });
});

describe("DELETE /api/artifacts", () => {
  it("identifiant absent ou non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    expect((await DELETE(req("DELETE"))).status).toBe(400);
    expect((await DELETE(req("DELETE", "?id=pas-un-uuid"))).status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("artefact d'un autre tenant ou inexistant → 404 indistinct", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    deleteMock.mockResolvedValue(null);
    const res = await DELETE(req("DELETE", `?id=${ARTIFACT_ID}`));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
  });

  it("nominal : suppression bornée au tenant, sans purge S3 si non configuré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    deleteMock.mockResolvedValue({ id: ARTIFACT_ID });
    const res = await DELETE(req("DELETE", `?id=${ARTIFACT_ID}`));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.deleted).toBe(ARTIFACT_ID);
    expect(json.data.s3Purged).toBe(false);
    expect(deleteMock.mock.calls[0]).toEqual([TENANT, ARTIFACT_ID]);
  });

  it("sans portée mission:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await DELETE(req("DELETE", `?id=${ARTIFACT_ID}`));
    expect(res.status).toBe(403);
    expect(deleteMock).not.toHaveBeenCalled();
  });
});

/**
 * `specs/032` **T017** — l'ouverture `maquette` (8 → 9 valeurs) est **additive** : les huit anciennes valeurs
 * passent toujours, `maquette` est sauvée et relue avec sa `version`, et l'isolation tenant ne bouge pas.
 * Aucun test existant n'est retiré : ce bloc n'ajoute que des cas.
 */
describe("POST /api/artifacts — maquettes (032 T017)", () => {
  const CONTENU_MAQUETTE = JSON.stringify({
    id: "p1",
    name: "Maquette de test",
    definitions: [{ id: "d1", kind: "hero", label: "Accroche", text: "Bonjour.", columns: 1, spacing: 6 }],
    instances: [{ id: "i1", definitionId: "d1", overrides: {} }],
    overrides: {},
  });

  it.each(["spec", "code", "design", "test", "doc", "dwwm_deliverable", "diagram", "schema_model"] as const)(
    "régression : l'ancienne valeur « %s » est toujours acceptée par la voie",
    async (type) => {
      resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
      saveMock.mockResolvedValue({ ...ARTIFACT, type });
      const res = await POST(req("POST", "", { title: "Ancien", type, content: "contenu" }));
      expect(res.status).toBe(200);
      expect((saveMock.mock.calls[0]![1] as unknown as { type: string }).type).toBe(type);
    },
  );

  it("`maquette` est sauvée : 200, le contenu structuré arrive intact au dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue({ ...ARTIFACT, type: "maquette", content: CONTENU_MAQUETTE });
    const res = await POST(req("POST", "", { title: "Maquette", type: "maquette", content: CONTENU_MAQUETTE }));
    expect(res.status).toBe(200);
    const input = saveMock.mock.calls[0]![1] as unknown as { type: string; content: string };
    expect(input.type).toBe("maquette");
    expect(input.content).toBe(CONTENU_MAQUETTE);
    expect((await res.json()).data.artifact.type).toBe("maquette");
  });

  it("`maquette` est relue avec sa version rendue par le dépôt (versionnement intact)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue({ ...ARTIFACT, type: "maquette", version: 3 });
    const res = await POST(req("POST", "", { title: "Maquette", type: "maquette", content: CONTENU_MAQUETTE }));
    expect((saveMock.mock.calls[0]![1] as unknown as { version: number }).version).toBe(1);
    expect((await res.json()).data.artifact.version).toBe(3);
  });

  it("le tenant reste celui de la session : un `tenantId` glissé dans le corps est ignoré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    saveMock.mockResolvedValue(ARTIFACT);
    await POST(req("POST", "", { title: "Maquette", type: "maquette", content: CONTENU_MAQUETTE, tenantId: "t-etranger" }));
    expect(saveMock.mock.calls[0]![0]).toBe(TENANT);
    expect((saveMock.mock.calls[0]![1] as unknown as Record<string, unknown>).tenantId).toBeUndefined();
  });

  it("un contenu vide reste refusé pour une maquette : le bug P0 ne revient pas par la 9ᵉ valeur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    const res = await POST(req("POST", "", { title: "Maquette", type: "maquette", content: "" }));
    expect(res.status).toBe(400);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("sans portée mission:write, une maquette n'est pas enregistrée davantage qu'un document", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await POST(req("POST", "", { title: "Maquette", type: "maquette", content: CONTENU_MAQUETTE }));
    expect(res.status).toBe(403);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("GET borné au tenant rend les maquettes avec les autres artefacts", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    listMock.mockResolvedValue([
      { ...ARTIFACT, type: "maquette" },
      { ...ARTIFACT, id: "88888888-8888-4888-8888-888888888888", type: "diagram" },
    ]);
    const res = await GET(req("GET"));
    const json = await res.json();
    expect(json.data.artifacts.map((a: { type: string }) => a.type)).toEqual(["maquette", "diagram"]);
    expect(listMock.mock.calls[0]![0]).toBe(TENANT);
  });

  it("une valeur hors liste reste refusée : l'ouverture n'a pas ouvert n'importe quoi", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionWrite]));
    const res = await POST(req("POST", "", { title: "X", type: "mockup", content: "c" }));
    expect(res.status).toBe(400);
    expect(saveMock).not.toHaveBeenCalled();
  });
});

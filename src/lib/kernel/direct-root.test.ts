/**
 * 039 · D-FK-12 — tests de la garde de confinement du CHEMIN DIRECT (`direct-root.ts`).
 *
 * Éprouve la RÈGLE au point de production, sans disque ni base : `resolveRootForMission`
 * (collègue branché sur le fs/base, éprouvé pour lui-même dans `workspace/service.test.ts`)
 * est mocké, `getMission` aussi. Ce qui est testé ICI est la décision du chemin direct :
 *  - le discriminant de capacité FR-007 (file.write/code.execute/test.run OUI ; lectures dépôt NON) ;
 *  - un refus de résolution de racine lève un `unprocessable` Nommé AVANT dispatch (la mission
 *    reste `queued`, 0 octet) — jamais un repli sur `process.cwd()`, jamais un échec masqué ;
 *  - la racine résolue + l'ancre projet sont transmises au moteur (liaison d'approbation SC-005).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MissionRecord, MissionState } from "./mission";
import type { AuthContext } from "./types";

const resolveRootForMissionMock = vi.fn();
vi.mock("@/lib/workspace/service", () => ({
  resolveRootForMission: (...a: unknown[]) => resolveRootForMissionMock(...a),
}));

const getMissionMock = vi.fn();
vi.mock("./operator", () => ({
  getMission: (...a: unknown[]) => getMissionMock(...a),
}));

import { KernelError } from "./errors";
import { requiresProjectRoot, resolveConfinedRootOrRefuse } from "./direct-root";

function mission(overrides: Partial<MissionRecord> = {}): MissionRecord {
  return {
    id: "m-1",
    tenantId: "tenant-A",
    principalId: "p-1",
    correlationId: "c-1",
    contractVersion: 1,
    request: "démo",
    state: "queued" as MissionState,
    idempotencyKey: null,
    projectId: null,
    result: null,
    error: null,
    createdAt: "2026-10-31T10:00:00.000Z",
    startedAt: null,
    updatedAt: "2026-10-31T10:00:00.000Z",
    finishedAt: null,
    ...overrides,
  };
}

const auth = { tenant: { id: "tenant-A" }, principal: { id: "p-1" }, session: { id: "s-1" } } as unknown as AuthContext;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requiresProjectRoot — le discriminant FR-007 (et non readOnly)", () => {
  it("les trois capacités FR-007 exigent une racine confinée", () => {
    for (const t of ["file.write", "code.execute", "test.run"]) {
      expect(requiresProjectRoot(t), t).toBe(true);
    }
  });

  it("les lectures dépôt ne sont pas des capacités", () => {
    for (const t of ["system.info", "project.analyze", "unknown.tool"]) {
      expect(requiresProjectRoot(t), t).toBe(false);
    }
  });
});

describe("resolveConfinedRootOrRefuse — refus nommé AVANT dispatch", () => {
  it("racine indisponible → KernelError `unprocessable` portant le refus, mission jamais dispatchée", async () => {
    getMissionMock.mockResolvedValue(mission({ projectId: null }));
    resolveRootForMissionMock.mockResolvedValue({ ok: false, refusal: "project_root_missing" });

    const err = await resolveConfinedRootOrRefuse({} as never, auth, "m-1").catch((e) => e);
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).code).toBe("unprocessable");
    expect((err as KernelError).details?.refusal).toBe("project_root_missing");
    // La racine est lue depuis l'ancre du tenant/mission, jamais devinée.
    expect(resolveRootForMissionMock).toHaveBeenCalledWith("tenant-A", null);
  });

  it("résolution ok → transmet la racine résolue ET l'ancre projet (SC-005)", async () => {
    getMissionMock.mockResolvedValue(mission({ projectId: "proj-1" }));
    resolveRootForMissionMock.mockResolvedValue({ ok: true, root: "/atelier/proj-1", relative: "proj-1" });

    const out = await resolveConfinedRootOrRefuse({} as never, auth, "m-1");
    expect(out).toEqual({ root: "/atelier/proj-1", projectId: "proj-1" });
  });

  it("lit la mission scopée tenant avant de résoudre (aucune racine sans mission lisible)", async () => {
    getMissionMock.mockResolvedValue(mission({ projectId: "proj-9" }));
    resolveRootForMissionMock.mockResolvedValue({ ok: true, root: "/a/p9", relative: "p9" });

    await resolveConfinedRootOrRefuse({} as never, auth, "m-1");
    // getMission reçoit le store, l'auth et l'id de mission — la garde d'appartenance est là.
    expect(getMissionMock).toHaveBeenCalledWith(expect.anything(), auth, "m-1");
    expect(resolveRootForMissionMock).toHaveBeenCalledWith("tenant-A", "proj-9");
  });
});
